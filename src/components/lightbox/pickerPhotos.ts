import { dropSource } from '@utils/actions'
import { intrinsicHeight, intrinsicWidth, loadBrowserImage } from '@utils/photo/browser'
import { PHOTO_PRIORITY } from '@utils/photo/grid'
import { watchPhoto, type Photo } from '@utils/photo/photos'

// Keep only a small drawing after each visible item is ready. Releasing
// the shared subscription allows the full-size file to return to the LRU.
async function paint(canvas: HTMLCanvasElement, photo: Photo, signal: AbortSignal) {
  if (photo.kind === 'error') return
  const image = photo.kind === 'browser' ? photo.overview : await loadBrowserImage(photo.src, signal)
  try {
    if (signal.aborted) return
    const width = intrinsicWidth(image), height = intrinsicHeight(image)
    const scale = Math.min(1, 240 / Math.max(width, height))
    canvas.width = Math.max(1, Math.round(width * scale))
    canvas.height = Math.max(1, Math.round(height * scale))
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
    canvas.classList.add('ready')
  } finally {
    if (image instanceof HTMLImageElement) dropSource(image)
  }
}

export function createPickerPhotos() {
  const sources = new Map<HTMLCanvasElement, string>()
  const waiting = new Set<HTMLCanvasElement>()
  const running = new Map<HTMLCanvasElement, () => void>()

  function cancel(node: HTMLCanvasElement) {
    waiting.delete(node)
    running.get(node)?.()
    running.delete(node)
  }

  function pump() {
    for (const node of waiting) {
      if (running.size >= 2 || document.hidden) return
      waiting.delete(node)
      const url = sources.get(node)
      if (!url) continue
      const controller = new AbortController()
      const { signal } = controller
      const release = watchPhoto(url, PHOTO_PRIORITY.predicted).subscribe(photo => {
        if (!photo) return
        // A failed thumbnail is still selectable by number. It must not
        // invalidate a viewer that shares the same original image.
        void paint(node, photo, signal).catch(() => {}).finally(() => {
          if (signal.aborted) return
          cancel(node)
          pump()
        })
      })
      running.set(node, () => { controller.abort(); release() })
    }
  }

  const observer = new IntersectionObserver(records => {
    for (const record of records) {
      const node = record.target as HTMLCanvasElement
      if (!sources.has(node)) continue
      if (record.isIntersecting) {
        if (!node.width && !running.has(node)) waiting.add(node)
      } else {
        cancel(node)
        clear(node)
      }
    }
    pump()
  })

  function clear(node: HTMLCanvasElement) {
    node.classList.remove('ready')
    node.width = node.height = 0
  }

  function visibility() {
    if (document.hidden) {
      for (const node of running.keys()) {
        cancel(node)
        waiting.add(node)
      }
    } else pump()
  }

  function draw(node: HTMLCanvasElement, url: string) {
    sources.set(node, url)
    observer.observe(node)
    return { destroy() {
      observer.unobserve(node)
      sources.delete(node)
      cancel(node)
      clear(node)
    } }
  }

  return { draw, visibility }
}
