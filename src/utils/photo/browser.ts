import { overviewSize } from './grid'
import { dropSource } from '../actions'

// Browsers can display a cross-origin image even when its server does not
// permit reading its bytes. This path only draws pixels, never reads them back.
export type BrowserPhoto = {
  kind: 'browser'
  src: string
  original: string
  overview: HTMLCanvasElement
  width: number
  height: number
}

export type PhotoSurface = HTMLImageElement | HTMLCanvasElement

export function intrinsicWidth(image?: PhotoSurface) {
  return image instanceof HTMLImageElement ? image.naturalWidth : image?.width ?? 0
}

export function intrinsicHeight(image?: PhotoSurface) {
  return image instanceof HTMLImageElement ? image.naturalHeight : image?.height ?? 0
}

export function checkAbort(signal: AbortSignal) {
  if (signal.aborted) throw signal.reason ?? new DOMException('Aborted', 'AbortError')
}

export function loadBrowserImage(src: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    checkAbort(signal)
    const img = new Image()
    const finish = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', abort)
      img.onload = img.onerror = null
    }
    const fail = (message: string) => {
      finish()
      dropSource(img)
      reject(Error(message))
    }
    const abort = () => {
      finish()
      dropSource(img)
      reject(signal.reason)
    }
    const timer = setTimeout(() => fail('原图加载超时'), 40_000)
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.onload = () => { finish(); resolve(img) }
    img.onerror = () => fail('原图加载失败')
    signal.addEventListener('abort', abort, { once: true })
    img.src = src
  })
}

export function makeOverview(image: HTMLImageElement | ImageBitmap, targetWidth?: number): HTMLCanvasElement | null {
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height
  const size = overviewSize(width, height, targetWidth)
  const canvas = document.createElement('canvas')
  canvas.width = size.width
  canvas.height = size.height
  try {
    const ctx = canvas.getContext('2d')
    if (ctx) {
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
      return canvas
    }
  } catch { /* Safari can refuse another canvas under memory pressure. */ }
  canvas.width = canvas.height = 0
  return null
}

// Let the browser resize progressive files asynchronously when possible.
// Browser decodes are serialized by the caller, including the fallback.
export async function resizedJpeg(file: Blob, width: number, height: number, targetWidth: number | undefined, signal: AbortSignal) {
  if (typeof createImageBitmap !== 'function') return null
  const size = overviewSize(width, height, targetWidth)
  let bitmap: ImageBitmap | undefined
  try {
    bitmap = await createImageBitmap(file, {
      resizeWidth: size.width, resizeHeight: size.height, resizeQuality: 'medium'
    })
    checkAbort(signal)
    return makeOverview(bitmap, targetWidth)
  } catch {
    checkAbort(signal)
    return null
  } finally {
    bitmap?.close()
  }
}

// The cache owns the canvas. A second simultaneous card for the same URL needs a copy.
export function mountOverview(host: HTMLElement, source: HTMLCanvasElement) {
  const copy = source.parentNode ? document.createElement('canvas') : null
  const canvas = copy ?? source
  host.appendChild(canvas)
  const duplicate = copy && drawOverview(copy, source)
  if (!copy) {
    queueMicrotask(() => {
      if (canvas.parentNode === host && host.isConnected) host.dispatchEvent(new Event('load'))
    })
  } else {
    for (const event of ['load', 'error']) {
      copy.addEventListener(event, () => host.dispatchEvent(new Event(event)), { once: true })
    }
  }
  return { destroy() { canvas.remove(); duplicate?.destroy() } }
}

export function drawOverview(canvas: HTMLCanvasElement, source: HTMLCanvasElement) {
  function draw(frame: HTMLCanvasElement) {
    canvas.width = frame.width
    canvas.height = frame.height
    let event = 'load'
    try {
      const ctx = canvas.getContext('2d')
      if (ctx) ctx.drawImage(frame, 0, 0)
      else event = 'error'
    } catch { event = 'error' }
    queueMicrotask(() => {
      if (canvas.isConnected) canvas.dispatchEvent(new Event(event))
    })
  }
  draw(source)
  return { update: draw, destroy() { canvas.width = canvas.height = 0 } }
}

// Retain a tiny, non-readable surface for recent cards. It works even for
// cross-origin images that cannot be exported, and never initiates a fetch.
const recent = new Map<string, HTMLCanvasElement>()

export function rememberSurface(url: string, image: PhotoSurface) {
  if (!url || recent.has(url) || !intrinsicWidth(image)) return
  const sample = document.createElement('canvas')
  sample.width = sample.height = 16
  try {
    const ctx = sample.getContext('2d')
    if (!ctx) return
    ctx.drawImage(image, 0, 0, 16, 16)
    recent.set(url, sample)
    if (recent.size > 48) {
      const oldest = recent.keys().next().value!
      recent.get(oldest)!.width = 0
      recent.delete(oldest)
    }
  } catch { sample.width = 0 }
}

export function showRecent(host: HTMLElement, url: string) {
  const sample = recent.get(url)
  if (!sample || sample.parentNode) return
  recent.delete(url)
  recent.set(url, sample)
  host.appendChild(sample)
  return { destroy() { sample.remove() } }
}

export function clearRecent() {
  for (const sample of recent.values()) sample.width = sample.height = 0
  recent.clear()
}
