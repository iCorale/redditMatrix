import { peekRedgifsMedia, redgifsLookupTimes, redgifsSlug, sharpCover } from '@utils/api'
import type { Post } from '@utils/feed/model'
import { photoTrace } from '@utils/photo/photos'
import { videoSource } from '@utils/videoSource'
import { lookupHandover, lookupOutcome, photoOutcome } from '@utils/viewer/diagnostics'
import type { Handover } from './measurement.svelte'

// One optional import alongside the viewer. Reports load separately.
export { default as Panel } from './Diagnostics.svelte'
export { createViewerDiagnostics } from './measurement.svelte'

// Snapshot availability synchronously at release. Reading it in a later
// effect would count any download completed during the DOM swap as warm.
export function handover(item: Post, start: number, state: Pick<Handover, 'prepared' | 'visible' | 'node' | 'ready'>): Handover {
  const source = item.fullUrl ?? item.url
  if (!item.embedUrl) return { ...state, kind: 'image', photo: photoTrace(source) }
  if (videoSource(item.embedUrl)) return { ...state, kind: 'direct', cover: !!source }
  const slug = redgifsSlug(item.embedUrl)
  const known = peekRedgifsMedia(slug)
  return {
    ...state, kind: slug ? 'redgifs' : 'embed',
    cover: !!(sharpCover(source) || known?.poster), known: !!known?.video,
    ...known?.video ? {} : lookupHandover(redgifsLookupTimes(slug), start)
  }
}

export function photoResult(source: string) {
  return photoOutcome(photoTrace(source))
}

export function lookupResult(slug: string) {
  return lookupOutcome(redgifsLookupTimes(slug))
}

// An autoplay denial can replace the element without changing the post or
// sample. The browser may already have queued the old frame for delivery.
export function observeFirstFrame(node: HTMLVideoElement, presented: () => void) {
  let active = true
  const frame = node.requestVideoFrameCallback(() => {
    if (active) presented()
  })
  return () => {
    active = false
    node.cancelVideoFrameCallback(frame)
  }
}
