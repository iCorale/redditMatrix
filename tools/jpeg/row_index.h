// This header is included after the pinned libjpeg-turbo entropy decoder
// in each translation unit. Keep only its scalar state and a position in
// the immutable input, never a pointer into a previous decoder's pools.
typedef struct {
  bitread_perm_state bits;
  savable_state saved;
  unsigned restarts, marker, restart_number;
  size_t remaining;
  const JOCTET *next;
} Checkpoint;

typedef struct {
  unsigned x, y, resumed_rows, available;
  boolean resume;
} Cursor;

// One Wasm instance belongs to exactly one compressed Blob. Sequential and
// progressive scans have different savable_state types and separate indexes.
static struct {
  Checkpoint *data;
  unsigned rows, scans, ready;
  const unsigned char *file;
} index_rows;

static boolean prepare_index(const unsigned char *file, unsigned rows, unsigned scans) {
  if (!file || !rows || !scans || rows > 2097152 / sizeof(Checkpoint) / scans)
    return FALSE;
  if (file != index_rows.file || rows != index_rows.rows || scans != index_rows.scans) {
    free(index_rows.data);
    index_rows.data = calloc(rows * scans, sizeof(Checkpoint));
    index_rows.file = file;
    index_rows.rows = rows;
    index_rows.scans = scans;
    index_rows.ready = 0;
  }
  return index_rows.data != NULL;
}

static void remember_scan(j_decompress_ptr j, unsigned row, unsigned scan, int restart) {
  Entropy entropy = (Entropy)j->entropy;
  if (row >= index_rows.rows || scan >= index_rows.scans || entropy->pub.insufficient_data)
    abort();
  Checkpoint *cp = index_rows.data + row * index_rows.scans + scan;
  cp->bits = entropy->bitstate;
  cp->saved = entropy->saved;
  cp->restarts = entropy->restarts_to_go;
  cp->marker = j->unread_marker;
  cp->restart_number = restart;
  cp->remaining = j->src->bytes_in_buffer;
  cp->next = j->src->next_input_byte;
}

static int resume_scan(j_decompress_ptr j, unsigned row, unsigned scan) {
  Entropy entropy = (Entropy)j->entropy;
  if (row >= index_rows.ready || scan >= index_rows.scans) abort();
  const Checkpoint *cp = index_rows.data + row * index_rows.scans + scan;
  entropy->bitstate = cp->bits;
  entropy->saved = cp->saved;
  entropy->restarts_to_go = cp->restarts;
  j->unread_marker = cp->marker;
  j->src->bytes_in_buffer = cp->remaining;
  j->src->next_input_byte = cp->next;
  return cp->restart_number;
}
