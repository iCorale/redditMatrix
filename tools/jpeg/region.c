#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "jdhuff.c"
typedef huff_entropy_ptr Entropy;
#include "row_index.h"

void start_progressive(j_decompress_ptr j, const unsigned char *file);

typedef struct {
  Cursor cursor;
  boolean (*decode)(j_decompress_ptr, JBLOCKROW *);
} Sequential;

// libjpeg passes NULL for each MCU in a skipped row. Fast-forward whole
// indexed rows and restore the decoder once, at the start of the next row.
static boolean indexed_mcu(j_decompress_ptr j, JBLOCKROW *blocks) {
  Sequential *s = j->client_data;
  Cursor *c = &s->cursor;
  if (!blocks && c->y < index_rows.ready) {
    c->resume = TRUE;
  } else {
    if (c->resume) {
      j->marker->next_restart_num = resume_scan(j, c->y - 1, 0);
      c->resume = FALSE;
    }
    if (!s->decode(j, blocks)) abort();
  }
  if (++c->x == j->MCUs_per_row) {
    c->x = 0;
    if (c->y == index_rows.ready) {
      remember_scan(j, c->y, 0, j->marker->next_restart_num);
      index_rows.ready++;
    }
    c->y++;
  }
  return TRUE;
}

void finish_progressive(j_decompress_ptr j);

// Each photo owns a disposable Worker. Fatal codec errors unwind to its
// caller as a Wasm trap, including errors before output allocation.
static void fail(j_common_ptr cinfo) { (void)cinfo; abort(); }

typedef struct { unsigned lo, hi, weight; } Sample;

// Match source and destination pixel centres, including fractional pans.
static Sample sample(double pos, unsigned size) {
  if (pos <= 0) return (Sample){0, 0, 0};
  if (pos >= size - 1) return (Sample){size - 1, size - 1, 0};
  unsigned lo = (unsigned)pos, weight = (unsigned)((pos - lo) * 256 + 0.5);
  return (Sample){lo, lo + (weight != 0), weight};
}

// A crop may cover many more source pixels than fit on screen. Scale
// scanlines as they arrive, without restarting the entropy decoder per strip.
static unsigned char *render(const unsigned char *file, unsigned long length,
    unsigned width, unsigned height, unsigned denominator, double x, double y,
    double w, double h, unsigned out_w, unsigned out_h, unsigned step) {
  struct jpeg_decompress_struct jpeg;
  struct jpeg_error_mgr error;
  jpeg.err = jpeg_std_error(&error);
  error.error_exit = fail;
  jpeg_create_decompress(&jpeg);
  jpeg_mem_src(&jpeg, file, length);
  jpeg_read_header(&jpeg, TRUE);
  boolean multi = jpeg_has_multiple_scans(&jpeg);
  if (jpeg.data_precision != 8 || jpeg.image_width != width ||
      jpeg.image_height != height || jpeg.num_components > 3 ||
      !(denominator == 1 || denominator == 2 || denominator == 4 || denominator == 8))
    abort();

  jpeg.scale_num = 1;
  jpeg.scale_denom = denominator;
  jpeg.out_color_space = JCS_EXT_RGBA;
  jpeg_calc_output_dimensions(&jpeg);
  if (!(w > 0 && h > 0 && x >= -1e-6 && y >= -1e-6 &&
        x + w <= jpeg.output_width + 1e-6 && y + h <= jpeg.output_height + 1e-6) ||
      !out_w || !out_h || out_w > jpeg.output_width || out_h > jpeg.output_height ||
      out_w > 4194304u / out_h) abort();

  const double dx = step ? step : w / out_w, dy = step ? step : h / out_h;
  const double x0 = step ? x : x + dx * 0.5 - 0.5;
  const double y0 = step ? y : y + dy * 0.5 - 0.5;
  const unsigned rows = jpeg.output_height;
  const Sample first = sample(x0, jpeg.output_width);
  const Sample last = sample(x0 + (out_w - 1) * dx, jpeg.output_width);
  JDIMENSION left = first.lo, row_width = last.hi - first.lo + 1;
  // The 1/8 decoder can omit AC scans. Never seed a finer level from it.
  const unsigned char *key = step || denominator == 8 ? NULL : file;
  Sequential sequential = {0};
  if (multi) start_progressive(&jpeg, key);
  else {
    jpeg_start_decompress(&jpeg);
    if (!jpeg.arith_code && !jpeg.master->lossless &&
        !(jpeg.num_components == 1 && jpeg.max_v_samp_factor != 1) &&
        prepare_index(key, jpeg.MCU_rows_in_scan, 1)) {
      sequential.decode = jpeg.entropy->decode_mcu;
      jpeg.client_data = &sequential;
      jpeg.entropy->decode_mcu = indexed_mcu;
    }
  }
  jpeg_crop_scanline(&jpeg, &left, &row_width);

  unsigned char *row[2] = { malloc(row_width * 4), malloc(row_width * 4) };
  unsigned char *out = malloc(out_w * out_h * 4);
  Sample *columns = malloc(out_w * sizeof(Sample));
  if (!row[0] || !row[1] || !out || !columns) abort();
  for (unsigned i = 0; i < out_w; i++)
    columns[i] = sample(x0 - left + i * dx, row_width);

  unsigned start = sample(y0, rows).lo;
  if (jpeg_skip_scanlines(&jpeg, start) != start) abort();
  for (unsigned j = 0; j < out_h; j++) {
    Sample sy = sample(y0 + j * dy, rows);
    if (sy.lo > jpeg.output_scanline) {
      unsigned skip = sy.lo - jpeg.output_scanline;
      if (jpeg_skip_scanlines(&jpeg, skip) != skip) abort();
    }
    while (jpeg.output_scanline <= sy.hi) {
      JSAMPROW *next = &row[jpeg.output_scanline % 2];
      if (jpeg_read_scanlines(&jpeg, next, 1) != 1) abort();
    }
    const unsigned char *a = row[sy.lo % 2], *b = row[sy.hi % 2];
    unsigned char *dest = out + j * out_w * 4;
    if (dx == 1 && !columns[0].weight && !sy.weight &&
        out_w <= row_width - columns[0].lo) {
      memcpy(dest, a + columns[0].lo * 4, out_w * 4);
      continue;
    }
    for (unsigned i = 0; i < out_w; i++) {
      Sample sx = columns[i];
      for (unsigned c = 0; c < 3; c++) {
        unsigned l = sx.lo * 4 + c, r = sx.hi * 4 + c;
        unsigned top = a[l] * (256 - sx.weight) + a[r] * sx.weight;
        unsigned bottom = b[l] * (256 - sx.weight) + b[r] * sx.weight;
        dest[c] = (top * (256 - sy.weight) + bottom * sy.weight + 32768) >> 16;
      }
      dest[3] = 255;
      dest += 4;
    }
  }
  free(columns);
  free(row[0]);
  free(row[1]);
  if (multi) finish_progressive(&jpeg);
  jpeg_destroy_decompress(&jpeg);
  return out;
}

// Integer sampling for overview images. Keep the first pixel of each step.
unsigned char *decode_region(const unsigned char *file, unsigned long length,
    unsigned width, unsigned height, unsigned denominator, unsigned x, unsigned y,
    unsigned w, unsigned h, unsigned step) {
  if (!step || step > 64 || !w || !h || w > width || h > height) abort();
  unsigned ow = (w + step - 1) / step, oh = (h + step - 1) / step;
  return render(file, length, width, height, denominator, x, y, w, h, ow, oh, step);
}

unsigned char *decode_patch(const unsigned char *file, unsigned long length,
    unsigned width, unsigned height, unsigned denominator, double x, double y,
    double w, double h, unsigned out_w, unsigned out_h) {
  return render(file, length, width, height, denominator, x, y, w, h, out_w, out_h, 0);
}
