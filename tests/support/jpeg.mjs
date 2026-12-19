// Baseline grey JPEG with one-bit codes for zero DC difference and end of
// block. Four 8x8 blocks per byte, no full-size fixture or encoder needed.
export function greyJpeg(width, height) {
  const table = [1, ...Array(16).fill(0)]
  const blocks = width / 8 * (height / 8)
  const scan = Buffer.alloc(Math.ceil(blocks / 4))
  if (blocks % 4) scan[scan.length - 1] = 255 >> (2 * (blocks % 4))
  return Buffer.concat([Buffer.from([
    255, 216, 255, 219, 0, 67, 0, ...Array(64).fill(1),
    255, 192, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0,
    255, 196, 0, 38, 0, ...table, 16, ...table,
    255, 218, 0, 8, 1, 1, 0, 0, 63, 0
  ]), scan, Buffer.from([255, 217])])
}
