import type { DecodeRequest, JpegSource, WorkTimes } from './decode'
import { overviewDenominator, overviewSize } from './grid'
import { patchBytes } from './viewport'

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

async function load({ file, module, rawWidth, rawHeight, orientation, targetWidth }: JpegSource) {
  let codec: Codec
  // One synchronous decode at a time per Worker. Read the clock only at
  // phase boundaries, never per scanline or per entropy block.
  const seek = { start: 0, before: 0, after: 0, resumed: 0 }
  const instance = await WebAssembly.instantiate(module, {
    env: {
      emscripten_notify_memory_growth() {},
      patch_phase(phase: number, value: number) {
        if (phase === 0) {
          seek.start = value
          seek.before = performance.now()
        } else if (phase === 1) seek.after = performance.now()
        else seek.resumed = value
      }
    },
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

  // The compressed bytes already live in Wasm. Keep only the metadata
  // required to interpret later crops, without retaining the Blob or message.
  return { codec, src, seek, length: file.size, rawWidth, rawHeight, orientation, targetWidth }
}

let loaded: Awaited<ReturnType<typeof load>> | undefined

async function render(request: DecodeRequest) {
  const { region, measure } = request
  const started = performance.now()
  const reused = !!loaded
  if (!loaded) {
    if (!('module' in request)) throw Error('Missing JPEG source')
    loaded = await load(request)
  }
  const { codec, src, seek, length, rawWidth, rawHeight, orientation, targetWidth } = loaded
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
  const times: WorkTimes = { load: ready - started, decode: 0, encode: 0 }
  // Full native crops establish whether later pans can afford two seeks.
  // Ask the codec even outside debug mode, without collecting a timing report.
  const probeIndex = region && !region.strips && orientation === 1 && denominator === 1
  // A diagonal pan has two independent seeks. Count both in the elapsed
  // times and record where each strip actually resumed.
  function read(left: number, top: number, w: number, h: number, ow = w, oh = h) {
    const before = performance.now()
    const ptr = codec.decode_patch(src, length, rawWidth, rawHeight, denominator, left, top, w, h, ow, oh,
      measure !== undefined || probeIndex ? 1 : 0)
    if (!ptr) throw Error('JPEG decode failed')
    times.decode += performance.now() - before
    if (probeIndex) times.indexed = seek.resumed >= 0
    if (measure !== undefined) {
      if (times.jpeg) times.jpeg.second = { start: seek.start, resumed: seek.resumed }
      const jpeg = times.jpeg ??= {
        reused, pixels: orientation === 1, outbound: performance.timeOrigin + started - measure,
        prepare: 0, skip: 0, start: seek.start, resumed: seek.resumed
      }
      jpeg.prepare += seek.before - before
      jpeg.skip += seek.after - seek.before
    }
    return new Uint8ClampedArray(codec.memory.buffer as ArrayBuffer, ptr, ow * oh * 4)
  }
  let image: ArrayBuffer | ImageBitmap | Blob
  if (region?.strips) {
    const output = new Uint8ClampedArray(patchBytes(region))
    let offset = 0
    for (const strip of region.strips) {
      const pixels = read(x + strip.x, y + strip.y, strip.width, strip.height)
      output.set(pixels, offset)
      offset += pixels.length
      codec.free(pixels.byteOffset)
    }
    image = output.buffer
  } else if (region && orientation === 1) {
    // Transferring an ImageBitmap can stall WebKit on every pan. Copy only
    // this patch out of the reusable Wasm heap, then transfer its buffer.
    const pixels = read(x, y, width, height, outW, outH)
    image = pixels.slice().buffer
    codec.free(pixels.byteOffset)
  } else {
    const pixels = read(x, y, width, height, outW, outH)
    const raw = new OffscreenCanvas(outW, outH)
    raw.getContext('2d')!.putImageData(new ImageData(pixels, outW, outH), 0, 0)
    codec.free(pixels.byteOffset)
    let output = raw
    if (orientation !== 1) {
      output = new OffscreenCanvas(size.width, size.height)
      const ctx = output.getContext('2d')!
      ctx.transform(...transform(orientation, outW, outH))
      ctx.drawImage(raw, 0, 0)
    }
    image = region ? output.transferToImageBitmap() : await output.convertToBlob({ type: 'image/jpeg', quality: 0.92 })
  }
  times.encode = performance.now() - ready - times.decode
  return { image, times }
}

self.onmessage = async ({ data }: MessageEvent<DecodeRequest>) => {
  try {
    const result = await render(data)
    const { image } = result
    self.postMessage(result, { transfer: image instanceof Blob ? [] : [image] })
  }
  catch { self.postMessage(null) }
}
