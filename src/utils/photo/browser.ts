import { GRID_LONG_EDGE, GRID_PIXELS } from './grid'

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
      img.removeAttribute('src')
      reject(Error(message))
    }
    const abort = () => {
      finish()
      img.removeAttribute('src')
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

export function makeOverview(image: HTMLImageElement): HTMLCanvasElement | null {
  const width = image.naturalWidth, height = image.naturalHeight
  const scale = Math.min(1, GRID_LONG_EDGE / Math.max(width, height), Math.sqrt(GRID_PIXELS / (width * height)))
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.floor(width * scale))
  canvas.height = Math.max(1, Math.floor(height * scale))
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
