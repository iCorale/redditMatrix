import type { DecodeRequest, WorkTimes } from './decode'
import { overviewDenominator, overviewSize } from './grid'

type Codec = {
  memory: WebAssembly.Memory
  _initialize(): void
  malloc(length: number): number
  free(ptr: number): void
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
  const started = performance.now()
  const { codec, src } = loaded ??= await load(request)
  const ready = performance.now()
  const denominator = region?.denominator ?? overviewDenominator(rawWidth, rawHeight)
  const w = Math.ceil(rawWidth / denominator), h = Math.ceil(rawHeight / denominator)
  let x = 0, y = 0, width = w, height = h
  if (region) {
    const [a, b, c, d, e, f] = transform(orientation, w, h)
    const x1 = region.x - e, y1 = region.y - f
    const x2 = x1 + region.width, y2 = y1 + region.height
    x = Math.min(a * x1 + b * y1, a * x2 + b * y2)
    y = Math.min(c * x1 + d * y1, c * x2 + d * y2)
    width = orientation >= 5 ? region.height : region.width
    height = orientation >= 5 ? region.width : region.height
  }

  // Resample from scanlines directly to physical card pixels. A 140 MP
  // photo otherwise creates a second 1250x1750 surface even on a small grid.
  const size = region ? { width: region.outputWidth, height: region.outputHeight }
    : overviewSize(orientation >= 5 ? h : w, orientation >= 5 ? w : h, targetWidth)
  const outW = orientation >= 5 ? size.height : size.width
  const outH = orientation >= 5 ? size.width : size.height
  const ptr = codec.decode_patch(src, file.size, rawWidth, rawHeight, denominator, x, y, width, height, outW, outH)
  if (!ptr) throw Error('JPEG decode failed')
  const decoded = performance.now()
  const raw = new OffscreenCanvas(outW, outH)
  const pixels = new Uint8ClampedArray(codec.memory.buffer as ArrayBuffer, ptr, outW * outH * 4)
  raw.getContext('2d')!.putImageData(new ImageData(pixels, outW, outH), 0, 0)
  codec.free(ptr)
  let output = raw
  if (orientation !== 1) {
    output = new OffscreenCanvas(size.width, size.height)
    const ctx = output.getContext('2d')!
    ctx.transform(...transform(orientation, outW, outH))
    ctx.drawImage(raw, 0, 0)
  }
  const image = region ? output.transferToImageBitmap() : await output.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
  const times: WorkTimes = { load: ready - started, decode: decoded - ready, encode: performance.now() - decoded }
  return { image, times }
}

self.onmessage = async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    const result = await render(data)
    self.postMessage(result, { transfer: result.image instanceof Blob ? [] : [result.image] })
  }
  catch { self.postMessage(null) }
}
