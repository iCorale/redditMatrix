#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <jpeglib.h>

// Each invocation owns a disposable Worker. Fatal codec errors unwind to its
// caller as a Wasm trap, including errors before output allocation.
static void fail(j_common_ptr cinfo) { (void)cinfo; abort(); }

unsigned char *decode_region(const unsigned char *file, unsigned long length,
    unsigned width, unsigned height, unsigned denominator, unsigned x, unsigned y,
    unsigned w, unsigned h, unsigned step) {
  struct jpeg_decompress_struct jpeg;
  struct jpeg_error_mgr error;
  jpeg.err = jpeg_std_error(&error);
  error.error_exit = fail;
  jpeg_create_decompress(&jpeg);
  jpeg_mem_src(&jpeg, file, length);
  jpeg_read_header(&jpeg, TRUE);
  // A multi-scan decoder may allocate a coefficient array for the whole image.
  if (jpeg_has_multiple_scans(&jpeg) || jpeg.data_precision != 8 ||
      jpeg.image_width != width || jpeg.image_height != height ||
      jpeg.num_components > 3 || !step || step > 64 ||
      !(denominator == 1 || denominator == 2 || denominator == 4 || denominator == 8))
    abort();

  jpeg.scale_num = 1;
  jpeg.scale_denom = denominator;
  jpeg.out_color_space = JCS_EXT_RGBA;
  jpeg_calc_output_dimensions(&jpeg);
  if (!w || !h || x >= jpeg.output_width || y >= jpeg.output_height ||
      w > jpeg.output_width - x || h > jpeg.output_height - y)
    abort();
  unsigned out_w = (w + step - 1) / step, out_h = (h + step - 1) / step;
  if (out_w > 4194304u / out_h) abort();

  jpeg_start_decompress(&jpeg);
  JDIMENSION aligned_x = x, row_width = w;
  jpeg_crop_scanline(&jpeg, &aligned_x, &row_width);
  unsigned char *row = malloc(row_width * 4);
  unsigned char *out = malloc(out_w * out_h * 4);
  if (!row || !out || jpeg_skip_scanlines(&jpeg, y) != y) abort();
  for (unsigned dy = 0; dy < h; dy += step) {
    if (jpeg_read_scanlines(&jpeg, &row, 1) != 1) abort();
    unsigned char *dest = out + (dy / step) * out_w * 4;
    unsigned char *start = row + (x - aligned_x) * 4;
    if (step == 1) memcpy(dest, start, w * 4);
    else {
      for (unsigned dx = 0; dx < w; dx += step)
        memcpy(dest + (dx / step) * 4, start + dx * 4, 4);
      if (dy + step < h && jpeg_skip_scanlines(&jpeg, step - 1) != step - 1)
        abort();
    }
  }
  free(row);
  jpeg_destroy_decompress(&jpeg);
  return out;
}
