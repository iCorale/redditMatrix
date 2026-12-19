// Built against the pinned libjpeg-turbo in build.sh. Its normal progressive
// path holds coefficients for every block until the last scan. Instead, keep
// one entropy decoder per scan and advance all of them one MCU row at a time.
// The usual single-pass IDCT, scaling, crop and colour conversion then apply.
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "jdphuff.c"
typedef phuff_entropy_ptr Entropy;
#include "row_index.h"

#define MAX_SCANS 64

typedef struct {
  struct jpeg_decompress_struct jpeg;
  struct jpeg_source_mgr src;
  jpeg_component_info components[3];
  int restart;
} Scan;

typedef struct {
  Scan *scans[MAX_SCANS];
  unsigned count, offset[3];
  Cursor cursor;
  boolean indexed;
  JBLOCKROW row;
} Progressive;

// Skip stuffed FF bytes and restart markers, leaving the next real marker
// for libjpeg to parse. Never walk beyond the supplied in-memory file.
static void next_marker(struct jpeg_source_mgr *src) {
  const JOCTET *p = src->next_input_byte, *end = p + src->bytes_in_buffer;
  while (p < end) {
    if (*p++ != 0xff) continue;
    while (p < end && *p == 0xff) p++;
    if (p == end) break;
    if (*p && (*p < JPEG_RST0 || *p > JPEG_RST0 + 7)) {
      src->next_input_byte = p - 1;
      src->bytes_in_buffer = end - (p - 1);
      return;
    }
    p++;
  }
  abort();
}

static void save_scan(j_decompress_ptr header, Progressive *p) {
  if (p->count >= MAX_SCANS || header->comps_in_scan > header->num_components) abort();
  Scan *s = calloc(1, sizeof(Scan));
  if (!s) abort();
  p->scans[p->count++] = s;
  j_decompress_ptr j = &s->jpeg;
  *j = *header;
  s->src = *header->src;
  j->src = &s->src;
  // Later SOS and DHT markers can redefine component selectors and tables.
  j->blocks_in_MCU = 0;
  for (int i = 0; i < j->comps_in_scan; i++) {
    s->components[i] = *j->cur_comp_info[i];
    if (s->components[i].dc_tbl_no >= NUM_HUFF_TBLS ||
        s->components[i].ac_tbl_no >= NUM_HUFF_TBLS) abort();
    j->cur_comp_info[i] = &s->components[i];
    int n = j->comps_in_scan == 1 ? 1 :
      s->components[i].h_samp_factor * s->components[i].v_samp_factor;
    if (j->blocks_in_MCU + n > D_MAX_BLOCKS_IN_MCU) abort();
    while (n--) j->MCU_membership[j->blocks_in_MCU++] = i;
  }
  for (int i = 0; i < NUM_HUFF_TBLS; i++) {
    if (header->dc_huff_tbl_ptrs[i]) {
      j->dc_huff_tbl_ptrs[i] = jpeg_alloc_huff_table((j_common_ptr)header);
      *j->dc_huff_tbl_ptrs[i] = *header->dc_huff_tbl_ptrs[i];
    }
    if (header->ac_huff_tbl_ptrs[i]) {
      j->ac_huff_tbl_ptrs[i] = jpeg_alloc_huff_table((j_common_ptr)header);
      *j->ac_huff_tbl_ptrs[i] = *header->ac_huff_tbl_ptrs[i];
    }
  }
  jinit_phuff_decoder(j);
  if (header->coef_bits) j->coef_bits = header->coef_bits;
  else header->coef_bits = j->coef_bits;
  j->entropy->start_pass(j);
}

static void read_row(j_decompress_ptr out, Progressive *p) {
  unsigned stride = out->blocks_in_MCU;
  memset(p->row, 0, out->MCUs_per_row * stride * sizeof(JBLOCK));
  for (unsigned i = 0; i < p->count; i++) {
    Scan *s = p->scans[i];
    j_decompress_ptr j = &s->jpeg;
    // At 1/8 size a 1x1 IDCT contributes only its DC value.
    // Chroma may use a larger IDCT even at the same output scale.
    if (j->Ss && out->comp_info[j->cur_comp_info[0]->component_index].DCT_scaled_size == 1)
      continue;
    j->marker->next_restart_num = s->restart;
    JBLOCKROW blocks[D_MAX_BLOCKS_IN_MCU];
    if (j->comps_in_scan == 1) {
      // Single-component scans use raster order and omit padding blocks.
      jpeg_component_info *c = j->cur_comp_info[0];
      unsigned h = c->h_samp_factor, v = c->v_samp_factor;
      for (unsigned y = 0; y < v && p->cursor.y * v + y < c->height_in_blocks; y++) {
        for (unsigned x = 0; x < c->width_in_blocks; x++) {
          blocks[0] = p->row + (x / h) * stride + p->offset[c->component_index] + y * h + x % h;
          if (!j->entropy->decode_mcu(j, blocks)) abort();
        }
      }
    } else {
      for (unsigned x = 0; x < out->MCUs_per_row; x++) {
        unsigned b = 0;
        for (int k = 0; k < j->comps_in_scan; k++) {
          jpeg_component_info *c = j->cur_comp_info[k];
          for (int n = 0; n < c->h_samp_factor * c->v_samp_factor; n++)
            blocks[b++] = p->row + x * stride + p->offset[c->component_index] + n;
        }
        if (!j->entropy->decode_mcu(j, blocks)) abort();
      }
    }
    s->restart = j->marker->next_restart_num;
    if (j->entropy->insufficient_data) abort();
  }
}

static boolean output_mcu(j_decompress_ptr out, JBLOCKROW *blocks) {
  Progressive *p = out->client_data;
  Cursor *c = &p->cursor;
  if (!c->x) {
    if (p->indexed && !blocks && c->y < index_rows.ready) {
      c->resume = TRUE;
    } else {
      if (c->resume) {
        for (unsigned i = 0; i < p->count; i++)
          p->scans[i]->restart = resume_scan(&p->scans[i]->jpeg, c->y - 1, i);
        c->resumed_rows = c->y;
        c->resume = FALSE;
      }
      read_row(out, p);
      if (p->indexed && c->y == index_rows.ready) {
        for (unsigned i = 0; i < p->count; i++)
          remember_scan(&p->scans[i]->jpeg, c->y, i, p->scans[i]->restart);
        index_rows.ready++;
      }
    }
  }
  if (blocks)
    for (int i = 0; i < out->blocks_in_MCU; i++)
      memcpy(blocks[i], p->row[c->x * out->blocks_in_MCU + i], sizeof(JBLOCK));
  if (++c->x == out->MCUs_per_row) {
    c->x = 0;
    c->y++;
  }
  return TRUE;
}

Cursor *start_progressive(j_decompress_ptr j, const unsigned char *file) {
  if (!j->progressive_mode || j->arith_code || j->num_components > 3 ||
      (j->num_components == 1 && (j->max_h_samp_factor != 1 || j->max_v_samp_factor != 1)))
    abort();
  Progressive *p = calloc(1, sizeof(Progressive));
  if (!p) abort();
  j->client_data = p;
  int marker;
  do {
    save_scan(j, p);
    next_marker(j->src);
    marker = j->marker->read_markers(j);
  } while (marker == JPEG_REACHED_SOS);
  if (marker != JPEG_REACHED_EOI) abort();

  // Present one interleaved scan to the output pipeline. No scan bytes are
  // consumed by jpeg_start_decompress before we install output_mcu.
  j->progressive_mode = j->inputctl->has_multiple_scans = FALSE;
  j->input_scan_number = 1;
  j->Ss = j->Ah = j->Al = 0;
  j->Se = DCTSIZE2 - 1;
  j->comps_in_scan = j->num_components;
  unsigned stride = 0;
  for (int i = 0; i < j->num_components; i++) {
    jpeg_component_info *c = j->cur_comp_info[i] = &j->comp_info[i];
    c->dc_tbl_no = c->ac_tbl_no = 0;
    p->offset[i] = stride;
    stride += c->h_samp_factor * c->v_samp_factor;
  }
  jpeg_start_decompress(j);
  if (stride != (unsigned)j->blocks_in_MCU) abort();
  p->row = calloc(j->MCUs_per_row * stride, sizeof(JBLOCK));
  if (!p->row) abort();
  p->indexed = prepare_index(file, j->MCU_rows_in_scan, p->count);
  p->cursor.available = index_rows.ready;
  j->entropy->decode_mcu = output_mcu;
  return p->indexed ? &p->cursor : NULL;
}

void finish_progressive(j_decompress_ptr j) {
  Progressive *p = j->client_data;
  for (unsigned i = 0; i < p->count; i++) free(p->scans[i]);
  free(p->row);
  free(p);
}
