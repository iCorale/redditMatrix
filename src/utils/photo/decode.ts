import { checkAbort } from './browser'
import wasmUrl from './jpeg.wasm?url'

export type Jpeg = { file: Blob; rawWidth: number; rawHeight: number; orientation: number; targetWidth?: number }
export type Region = { x: number; y: number; width: number; height: number; denominator: number }
export type DecodeRequest = Jpeg & { region?: Region; module: WebAssembly.Module }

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

// A worker owns its Wasm heap. Terminating it also interrupts a synchronous
// scanline decode when the card leaves the screen or a newer viewport wins.
export function decodeJpeg(jpeg: Jpeg, signal: AbortSignal): Promise<Blob>
export function decodeJpeg(jpeg: Jpeg, signal: AbortSignal, region: Region): Promise<ImageBitmap>
export async function decodeJpeg(jpeg: Jpeg, signal: AbortSignal, region?: Region): Promise<Blob | ImageBitmap> {
  const module = await decoderModule()
  checkAbort(signal)
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./jpeg.worker.ts', import.meta.url), { type: 'module' })
    const stop = () => {
      worker.terminate()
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
      if (region ? !(data instanceof ImageBitmap) : !(data instanceof Blob)) return fail()
      stop()
      resolve(data)
    }
    try { worker.postMessage({ ...jpeg, region, module } satisfies DecodeRequest) }
    catch { fail() }
  })
}
