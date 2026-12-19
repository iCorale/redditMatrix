import type { PostIndex } from './posts'
import type { Post } from '../feed/model'
import { dropSource } from '../actions'
import { createGalleryWindow, warmPhoto } from '../photo/photos'
import { videoSource } from '../videoSource'
import { overviewSize } from '../photo/grid'

export type ClipFrame = { id: string; canvas: HTMLCanvasElement }

// Only copy a display-sized frame. Cross-origin frames can be drawn but
// never read back. Leave the poster available if the surface is unavailable.
export function clipFrame(id: string, video?: HTMLVideoElement): ClipFrame | undefined {
  if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return
  const canvas = document.createElement('canvas')
  const size = overviewSize(video.videoWidth, video.videoHeight, innerWidth * devicePixelRatio)
  canvas.width = size.width
  canvas.height = size.height
  try {
    const context = canvas.getContext('2d')
    if (!context) return
    context.drawImage(video, 0, 0, canvas.width, canvas.height)
    return { id, canvas }
  } catch {
    canvas.width = canvas.height = 0
  }
}

export function networkConnection() {
  return (navigator as Navigator & { connection?: EventTarget & { saveData?: boolean } }).connection
}

export function savingData() {
  return networkConnection()?.saveData
}

export function galleryPreloader() {
  const { update, setIdle, measure } = createGalleryWindow()
  let previous: { urls: string[]; back?: string; ready: boolean; second?: string; intent?: string } | undefined
  function clear() {
    if (previous) update([])
    previous = undefined
  }
  function sync(catalog: PostIndex, current: number, direction: 1 | -1, ready: boolean,
    extra: Post | undefined, intent: 'posts' | 'images' | undefined) {
    if (savingData()) return clear()
    const urls: string[] = []
    let index = current
    for (let step = 0; step < 8; step++) {
      const next = catalog.image(index, direction)
      if (next === null) break
      const item = catalog.media[next]
      urls.push(item.fullUrl ?? item.url)
      index = next
    }
    const other = catalog.image(current, direction === 1 ? -1 : 1)
    const behind = other === null ? undefined : catalog.media[other]
    const second = intent !== 'images' && extra && !extra.embedUrl ? extra.fullUrl ?? extra.url : undefined
    const back = behind?.fullUrl ?? behind?.url
    // Appends and unrelated player updates must not restart the lead timer.
    if (previous && previous.back === back && previous.ready === ready && previous.second === second &&
      previous.intent === intent && previous.urls.length === urls.length &&
      urls.every((url, i) => previous?.urls[i] === url)) return
    previous = { urls, back, ready, second, intent }
    update(urls, back, { ready, extra: second, intent })
  }
  return { sync, clear, setIdle, measure }
}

// Only known neighbours, never pagination. Keep each axis independent so
// a stalled gallery file cannot delay the next post.
export function prepareNeighbor(item: Post | undefined, preview?: {
  measure: (bytes: number, ms: number) => void
  ready: (id?: string) => void
}) {
  if (!item || savingData()) return
  const controller = new AbortController()
  let poster: HTMLImageElement | undefined
  const url = item.fullUrl ?? item.url
  const ready = () => {
    if (!controller.signal.aborted) preview?.ready(item.id)
  }
  if (!item.embedUrl) {
    void warmPhoto(url, controller.signal, undefined, preview?.measure)?.then(success => { if (success) ready() })
  } else if (url) {
    poster = new Image()
    poster.referrerPolicy = 'no-referrer'
    poster.fetchPriority = 'low'
    if (!videoSource(item.embedUrl)) poster.onload = ready
    poster.src = url
  }
  return () => {
    controller.abort()
    if (poster) dropSource(poster)
    preview?.ready()
  }
}
