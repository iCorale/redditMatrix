import type { DecodeRequest } from './decode'
import { GRID_LONG_EDGE, GRID_PIXELS, overviewDenominator, overviewSize } from './grid'

type Codec = {
  memory: WebAssembly.Memory
  _initialize(): void
  malloc(length: number): number
  free(ptr: number): void
  decode_region(...args: number[]): number
  decode_patch(...args: number[]): number
}

// EXIF transforms from stored pixel coordinates to displayed coordinates.
function transform(orientation: number, width: number, height: number) {
  const transforms: [number, number, number, number, number, number][] = [
    [1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, width, 0],
    [-1, 0, 0, -1, width, height], [1, 0, 0, -1, 0, height],
    [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, height, 0],
    [0, -1, -1, 0, height, width], [0, -1, 1, 0, 0, width]
  ]
  return transforms[orientation - 1] ?? transforms[0]
}

async function load({ file, module }: DecodeRequest) {
  let codec: Codec
  const instance = await WebAssembly.instantiate(module, {
    env: { emscripten_notify_memory_growth() {} },
    wasi_snapshot_preview1: {
      proc_exit() { throw Error('JPEG decode failed') },
      environ_sizes_get(count: number, bytes: number) {
        const memory = new DataView(codec.memory.buffer)
        memory.setUint32(count, 0, true)
        memory.setUint32(bytes, 0, true)
        return 0
      },
      environ_get: () => 0, fd_close: () => 8, fd_seek: () => 8, fd_write: () => 8
    }
  })
  codec = instance.exports as unknown as Codec
  codec._initialize()
  const src = codec.malloc(file.size)
  if (!src) throw Error('JPEG exceeds memory budget')
  for (let pos = 0; pos < file.size; pos += 1024 * 1024) {
    const chunk = await file.slice(pos, pos + 1024 * 1024).arrayBuffer()
    new Uint8Array(codec.memory.buffer, src + pos, chunk.byteLength).set(new Uint8Array(chunk))
  }

  return { codec, src }
}

let loaded: { codec: Codec; src: number } | undefined

async function render(request: DecodeRequest) {
  const { file, rawWidth, rawHeight, orientation, region, targetWidth } = request
  const { codec, src } = loaded ??= await load(request)
  const denominator = region?.denominator ?? overviewDenominator(rawWidth, rawHeight)
  const w = Math.ceil(rawWidth / denominator), h = Math.ceil(rawHeight / denominator)
  let x = 0, y = 0, width = w, height = h, step = 1
  if (region) {
    const [a, b, c, d, e, f] = transform(orientation, w, h)
    const x1 = region.x - e, y1 = region.y - f
    const x2 = x1 + region.width, y2 = y1 + region.height
    x = Math.min(a * x1 + b * y1, a * x2 + b * y2)
    y = Math.min(c * x1 + d * y1, c * x2 + d * y2)
    width = orientation >= 5 ? region.height : region.width
    height = orientation >= 5 ? region.width : region.height
  } else {
    while (Math.ceil(w / step) * Math.ceil(h / step) > GRID_PIXELS ||
           Math.max(w, h) / step > GRID_LONG_EDGE) step *= 2
  }

  // A rotated crop also swaps the requested output axes. The decoder
  // resamples directly into this bounded surface, even for a very wide crop.
  const outW = region ? (orientation >= 5 ? region.outputHeight : region.outputWidth) : Math.ceil(width / step)
  const outH = region ? (orientation >= 5 ? region.outputWidth : region.outputHeight) : Math.ceil(height / step)
  const ptr = region
    ? codec.decode_patch(src, file.size, rawWidth, rawHeight, denominator, x, y, width, height, outW, outH)
    : codec.decode_region(src, file.size, rawWidth, rawHeight, denominator, x, y, width, height, step)
  const raw = new OffscreenCanvas(outW, outH)
  const pixels = new Uint8ClampedArray(codec.memory.buffer as ArrayBuffer, ptr, outW * outH * 4)
  raw.getContext('2d')!.putImageData(new ImageData(pixels, outW, outH), 0, 0)
  codec.free(ptr)
  let output = raw
  const orientedW = orientation >= 5 ? outH : outW, orientedH = orientation >= 5 ? outW : outH
  const size = region ? { width: orientedW, height: orientedH } : overviewSize(orientedW, orientedH, targetWidth)
  if (orientation !== 1 || size.width !== outW || size.height !== outH) {
    output = new OffscreenCanvas(size.width, size.height)
    const ctx = output.getContext('2d')!
    ctx.scale(size.width / orientedW, size.height / orientedH)
    ctx.transform(...transform(orientation, outW, outH))
    ctx.drawImage(raw, 0, 0)
  }
  return region ? output.transferToImageBitmap() : output.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
}

self.onmessage = async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    const result = await render(data)
    self.postMessage(result, { transfer: result instanceof Blob ? [] : [result] })
  }
  catch { self.postMessage(null) }
}
