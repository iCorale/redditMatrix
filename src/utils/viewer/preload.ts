import type { PostIndex } from './posts'
import type { Post } from '../feed/model'
import { dropSource } from '../actions'
import { createGalleryWindow, warmPhoto } from '../photo/photos'
import { clipSource } from './clipSource'
import { overviewSize } from '../photo/grid'

export type ClipFrame = { id: string; canvas: HTMLCanvasElement }
export type ClipPoster = { id: string; url: string }

// On departure prefer a live frame to the incoming one. On a reverse drag
// prefer that saved frame to a warmed opening frame. Only then use the poster.
export function clipPreview(id: string, preferred?: ClipFrame, fallback?: ClipFrame, poster?: ClipPoster) {
  const frame = preferred?.id === id ? preferred : fallback?.id === id ? fallback : undefined
  if (frame) return { frame }
  if (poster?.id === id && poster.url) return { poster: { id, url: poster.url } }
}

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

export function galleryPreloader() {
  const { update, setIdle, measure } = createGalleryWindow()
  let previous: { urls: string[]; back?: string; ready: boolean; rapid: boolean; posts: string[]; intent?: string } | undefined
  function clear() {
    if (previous) update([])
    previous = undefined
  }
  function sync(catalog: PostIndex, current: number, direction: 1 | -1, ready: boolean,
    extra: Post[], intent: 'posts' | 'images' | undefined, rapid = false) {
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
    const posts = intent === 'images' ? [] : extra.map(item => item.fullUrl ?? item.url)
    const back = behind?.fullUrl ?? behind?.url
    // Appends and unrelated player updates must not restart the lead timer.
    if (previous && previous.back === back && previous.ready === ready && previous.posts.length === posts.length &&
      posts.every((url, i) => previous?.posts[i] === url) &&
      previous.intent === intent && previous.rapid === rapid && previous.urls.length === urls.length &&
      urls.every((url, i) => previous?.urls[i] === url)) return
    previous = { urls, back, ready, posts, intent, rapid }
    update(urls, back, { ready, posts, intent, rapid })
  }
  return { sync, clear, setIdle, measure }
}

// Only known neighbours, never pagination. Keep each axis independent so
// a stalled gallery file cannot delay the next post.
export function prepareNeighbor(item: Post | undefined, preview?: {
  measure: (bytes: number, ms: number) => void
  ready: (id?: string) => void
}) {
  if (!item) return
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
    if (!clipSource(item)) poster.onload = ready
    poster.src = url
  }
  return () => {
    controller.abort()
    if (poster) dropSource(poster)
    preview?.ready()
  }
}
