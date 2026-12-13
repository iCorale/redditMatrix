import { crc32, deflateSync } from 'node:zlib'

function chunk(type, data) {
  const block = Buffer.alloc(data.length + 12)
  block.writeUInt32BE(data.length)
  block.write(type, 4)
  data.copy(block, 8)
  block.writeUInt32BE(crc32(block.subarray(4, -4)), block.length - 4)
  return block
}

export function png(width, height, mode, rows) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = mode
  const compressed = deflateSync(rows)
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', header),
    chunk('IDAT', compressed.subarray(0, 5)), chunk('IDAT', compressed.subarray(5)),
    chunk('IEND', Buffer.alloc(0))
  ])
}
