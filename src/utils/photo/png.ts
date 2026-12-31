import { overviewSize } from './grid'
import { MAX_PATCH_PIXELS, originalPixels, type ViewportRegion } from './viewport'

export type PngRequest = {
  file: Blob
  rawWidth: number
  rawHeight: number
  targetWidth?: number
  region?: ViewportRegion
}

// Keep compressed bytes and two scanlines. Feeding deflate small pieces also
// bounds the decompressed queue for very compressible images.
function scanlines(bytes: Uint8Array<ArrayBuffer>, width: number, height: number) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const channels = [1, 0, 3, 0, 2, 0, 4][bytes[25]]
  if (view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a ||
      view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452 ||
      view.getUint32(16) !== width || view.getUint32(20) !== height ||
      !channels || bytes[24] !== 8 || bytes[26] || bytes[27] || bytes[28] ||
      width > 65535 || height > 65535) throw Error('Unsupported PNG header')

  let pos = 33, end = 33
  const stream = new ReadableStream<Uint8Array<ArrayBuffer>>({
    pull(controller) {
      while (pos === end) {
        const length = view.getUint32(pos)
        const type = String.fromCharCode(...bytes.subarray(pos + 4, pos + 8))
        const next = pos + 12 + length
        if (next > bytes.length) throw Error('Incomplete PNG chunk')
        if (type === 'IEND') return controller.close()
        // Leave colour management, orientation, animation and keyed alpha
        // to the browser rather than returning an inaccurate detail patch.
        if (['iCCP', 'eXIf', 'acTL', 'tRNS', 'cICP'].includes(type)) throw Error('Unsupported PNG feature')
        if (type === 'IDAT' && length) {
          pos += 8
          end = pos + length
          break
        }
        pos = end = next
      }
      const next = Math.min(end, pos + 4096)
      controller.enqueue(bytes.subarray(pos, next))
      pos = next
      if (pos === end) pos = end = end + 4 // CRC
    }
  })
  return { channels, reader: stream.pipeThrough(new DecompressionStream('deflate')).getReader() }
}

function restore(row: Uint8Array, above: Uint8Array, channels: number) {
  const filter = row[0]
  if (!filter) return
  if (filter > 4) throw Error('Invalid PNG filter')
  for (let i = 1; i < row.length; i++) {
    const a = i > channels ? row[i - channels] : 0
    const b = above[i]
    if (filter === 1) row[i] += a
    else if (filter === 2) row[i] += b
    else if (filter === 3) row[i] += (a + b) >> 1
    else {
      const c = i > channels ? above[i - channels] : 0
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c)
      row[i] += pa <= pb && pa <= pc ? a : pb <= pc ? b : c
    }
  }
}

// Average into a single output row at a time. At 1:1 each bin contains
// exactly one original pixel, independent of the cached overview size.
export async function pngPixels({ file, rawWidth: w, rawHeight: h, targetWidth, region }: PngRequest) {
  const size = overviewSize(w, h, targetWidth)
  const width = region?.outputWidth ?? size.width, height = region?.outputHeight ?? size.height
  if (width * height > MAX_PATCH_PIXELS) throw Error('PNG patch too large')
  const d = region?.denominator ?? 1
  const scaleX = w / Math.ceil(w / d), scaleY = h / Math.ceil(h / d)
  // CSS rounding can put a crop less than a pixel beyond an edge.
  const x = Math.max(0, Math.min(w - width, (region?.x ?? 0) * scaleX))
  const y = Math.max(0, Math.min(h - height, (region?.y ?? 0) * scaleY))
  const dx = Math.max(1, Math.min(w - x, region ? region.width * scaleX : w) / width)
  const dy = Math.max(1, Math.min(h - y, region ? region.height * scaleY : h) / height)
  const { channels, reader } = scanlines(new Uint8Array(await file.arrayBuffer()), w, h)
  const colour = channels >= 3, opaque = channels % 2 === 1
  const pixels = new Uint8ClampedArray(width * height * 4)
  const sums = region && originalPixels(region) ? null : new Float64Array(width * 4)
  let row = new Uint8Array(w * channels + 1), above = new Uint8Array(row.length)
  let used = 0, line = 0, out = 0
  const first = Math.round(y)
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      for (let pos = 0; pos < value.length;) {
        const count = Math.min(row.length - used, value.length - pos)
        row.set(value.subarray(pos, pos + count), used)
        used += count
        pos += count
        if (used < row.length) continue
        if (line >= h) throw Error('Unexpected PNG data')
        used = 0
        restore(row, above, channels)
        const visible = line >= first && out < height
        if (visible && !sums) {
          // At 1:1 only expand the channels. Transparent pixels keep the
          // same zero RGB as the alpha-weighted path below.
          let dst = out++ * width * 4
          for (let i = 1 + x * channels, end = i + width * channels; i < end; i += channels, dst += 4) {
            const alpha = opaque ? 255 : row[i + channels - 1]
            if (!alpha) continue
            pixels[dst] = row[i]
            pixels[dst + 1] = colour ? row[i + 1] : row[i]
            pixels[dst + 2] = colour ? row[i + 2] : row[i]
            pixels[dst + 3] = alpha
          }
        } else if (visible && sums) {
          const bottom = Math.round(y + (out + 1) * dy)
          const lastRow = line + 1 >= bottom
          for (let j = 0; j < width; j++) {
            const left = Math.round(x + j * dx), right = Math.round(x + (j + 1) * dx)
            const k = j * 4
            // Only unfinished rows need a write to the partial sums. Keep
            // grayscale as one channel until the final RGBA conversion.
            let red = sums[k], green = sums[k + 1], blue = sums[k + 2], alpha = sums[k + 3]
            const end = 1 + right * channels
            for (let i = 1 + left * channels; i < end; i += channels) {
              const a = opaque ? 255 : row[i + channels - 1]
              red += row[i] * a
              if (colour) {
                green += row[i + 1] * a
                blue += row[i + 2] * a
              }
              alpha += a
            }
            if (lastRow) {
              const dst = out * width * 4 + k
              pixels[dst] = red / (alpha || 1)
              pixels[dst + 1] = colour ? green / (alpha || 1) : pixels[dst]
              pixels[dst + 2] = colour ? blue / (alpha || 1) : pixels[dst]
              pixels[dst + 3] = alpha / ((right - left) * (bottom - Math.round(y + out * dy)))
            } else {
              sums[k] = red
              sums[k + 1] = green
              sums[k + 2] = blue
              sums[k + 3] = alpha
            }
          }
          if (lastRow) {
            sums.fill(0)
            out++
          }
        }
        line++
        const prev = above
        above = row
        row = prev
        if (region && out === height) return { width, height, pixels }
      }
    }
    if (line !== h || used || out !== height) throw Error('Incomplete PNG')
    return { width, height, pixels }
  } finally {
    await reader.cancel().catch(() => {})
  }
}
