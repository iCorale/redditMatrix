import { checkAbort } from './browser'
import type { PngRequest } from './png'
import type { ViewportRegion } from './viewport'
import wasmUrl from './jpeg.wasm?url'

export type Jpeg = { file: Blob; rawWidth: number; rawHeight: number; orientation: number; targetWidth?: number }
export type DecodeRequest = Jpeg & { region?: ViewportRegion; module: WebAssembly.Module }
/** Worker milliseconds: Wasm setup and file copy, the codec itself, and output encoding. */
export type WorkTimes = { load: number; decode: number; encode: number }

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
  function release() {
    worker?.terminate()
    worker = undefined
    file = undefined
  }

  async function draw(jpeg: Jpeg, signal: AbortSignal, region: ViewportRegion) {
    const module = await decoderModule()
    checkAbort(signal)
    if (file !== jpeg.file) release()
    file = jpeg.file
    worker ??= new Worker(new URL('./jpeg.worker.ts', import.meta.url), { type: 'module' })
    return decode(worker, { ...jpeg, region, module }, signal, release) as Promise<ImageBitmap>
  }
  return { draw, release }
}

export function decodePng(png: PngRequest, signal: AbortSignal): Promise<Blob>
export function decodePng(png: PngRequest, signal: AbortSignal, region: ViewportRegion): Promise<ImageBitmap>
export async function decodePng(png: PngRequest, signal: AbortSignal, region?: ViewportRegion): Promise<Blob | ImageBitmap> {
  checkAbort(signal)
  const worker = new Worker(new URL('./png.worker.ts', import.meta.url), { type: 'module' })
  return decode(worker, { ...png, region }, signal)
}

function decode(worker: Worker, request: DecodeRequest | PngRequest, signal: AbortSignal,
  discard?: () => void, measure?: (times: WorkTimes) => void): Promise<Blob | ImageBitmap> {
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
      if (request.region ? !(image instanceof ImageBitmap) : !(image instanceof Blob)) return fail()
      stop(true)
      if (data?.times) measure?.(data.times)
      resolve(image)
    }
    try { worker.postMessage(request) }
    catch { fail() }
  })
}
