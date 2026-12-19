import { checkAbort } from './browser'
import type { PngRequest } from './png'
import { exposed, patchBytes, type JpegRegion, type ViewportRegion } from './viewport'
import wasmUrl from './jpeg.wasm?url'

export type Jpeg = { file: Blob; rawWidth: number; rawHeight: number; orientation: number; targetWidth?: number }
export type JpegSource = Jpeg & { module: WebAssembly.Module }
// Only the initial request carries the source. Measured patches include
// the main thread's timeOrigin + now() at the start of dispatch.
export type DecodeRequest = ((JpegSource & { region?: JpegRegion }) | { region: JpegRegion }) & { measure?: number }
type Patch = ImageBitmap | ArrayBuffer
type Seek = { start: number; resumed: number }
/** Worker milliseconds: Wasm setup and file copy, the codec itself, and output encoding. */
export type WorkTimes = {
  load: number; decode: number; encode: number
  /** Whether the native crop can use row checkpoints, even on a first miss. */
  indexed?: boolean
  // prepare and skip are included in decode. resumed is the restored scanline, -1 when disabled.
  jpeg?: Seek & { reused: boolean; pixels: boolean; outbound: number; prepare: number; skip: number; second?: Seek }
}

export type RegionTimes = {
  cached?: boolean; read?: number; worker?: number; work?: WorkTimes; draw?: number; overlap?: number
}

let compiled: Promise<WebAssembly.Module> | undefined

function decoderModule() {
  return compiled ??= fetch(wasmUrl, { signal: AbortSignal.timeout(25_000) }).then(async response => {
    if (!response.ok) throw Error('无法加载图片解码器')
    return WebAssembly.compile(await response.arrayBuffer())
  }).catch(error => {
    compiled = undefined
    throw error
  })
}

export async function decodeJpeg(jpeg: Jpeg, signal: AbortSignal, measure?: (times: WorkTimes) => void): Promise<Blob> {
  const module = await decoderModule()
  checkAbort(signal)
  const worker = new Worker(new URL('./jpeg.worker.ts', import.meta.url), { type: 'module' })
  return decode(worker, { ...jpeg, module }, signal, undefined, measure) as Promise<Blob>
}

// One active detail view, one immutable compressed source. Keep the Wasm
// heap and row index across completed pans, never across files or aborts.
export function createJpegViewport() {
  let worker: Worker | undefined
  let file: Blob | undefined
  let indexed = false
  function release() {
    worker?.terminate()
    worker = undefined
    file = undefined
    indexed = false
  }

  function strips(source: Blob, previous: ViewportRegion, region: ViewportRegion) {
    if (source !== file) return
    // Without checkpoints two strips would scan from the beginning twice.
    if (!indexed && previous.x !== region.x && previous.y !== region.y) return
    return exposed(previous, region)
  }

  async function draw(jpeg: Jpeg, signal: AbortSignal, region: JpegRegion, trace?: RegionTimes) {
    checkAbort(signal)
    if (file !== jpeg.file) release()
    let request: DecodeRequest = { region }
    if (trace) request.measure = performance.timeOrigin + performance.now()
    if (!worker) {
      const module = await decoderModule()
      checkAbort(signal)
      worker = new Worker(new URL('./jpeg.worker.ts', import.meta.url), { type: 'module' })
      file = jpeg.file
      const { rawWidth, rawHeight, orientation } = jpeg
      request = { ...request, file, module, rawWidth, rawHeight, orientation }
    }
    return decode(worker, request, signal, release, times => {
      if (times.indexed !== undefined) indexed = times.indexed
      if (trace) trace.work = times
    }) as Promise<Patch>
  }
  return { draw, release, exposed: strips }
}

export function decodePng(png: PngRequest, signal: AbortSignal): Promise<Blob>
export function decodePng(png: PngRequest, signal: AbortSignal, region: ViewportRegion): Promise<ImageBitmap>
export async function decodePng(png: PngRequest, signal: AbortSignal, region?: ViewportRegion): Promise<Blob | Patch> {
  checkAbort(signal)
  const worker = new Worker(new URL('./png.worker.ts', import.meta.url), { type: 'module' })
  return decode(worker, { ...png, region }, signal)
}

function decode(worker: Worker, request: DecodeRequest | PngRequest, signal: AbortSignal,
  discard?: () => void, measure?: (times: WorkTimes) => void): Promise<Blob | Patch> {
  return new Promise((resolve, reject) => {
    const stop = (success = false) => {
      worker.onerror = worker.onmessageerror = worker.onmessage = null
      if (!discard) worker.terminate()
      else if (!success) discard()
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
    }
    const abort = () => { stop(); reject(signal.reason) }
    const fail = () => { stop(); reject(Error('这张图片暂时无法分块显示')) }
    const timer = setTimeout(fail, 25_000)
    signal.addEventListener('abort', abort, { once: true })
    worker.onerror = fail
    worker.onmessageerror = fail
    worker.onmessage = ({ data }) => {
      // The JPEG worker adds its own timings. The PNG worker posts the image alone.
      const image = data instanceof Blob || data instanceof ImageBitmap ? data : data?.image
      if (request.region) {
        if (image instanceof ArrayBuffer && discard) {
          if (image.byteLength !== patchBytes(request.region)) return fail()
        } else if (!(image instanceof ImageBitmap)) return fail()
      } else if (!(image instanceof Blob)) return fail()
      stop(true)
      if (data?.times) measure?.(data.times)
      resolve(image)
    }
    try { worker.postMessage(request) }
    catch { fail() }
  })
}
