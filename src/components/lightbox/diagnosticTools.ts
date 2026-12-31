import { peekRedgifsMedia, redgifsLookupTimes, redgifsSlug, sharpCover } from '@utils/api'
import type { Post } from '@utils/feed/model'
import { intrinsicHeight, intrinsicWidth, type PhotoSurface } from '@utils/photo/browser'
import { photoTrace } from '@utils/photo/photos'
import { videoSource } from '@utils/videoSource'
import { lookupHandover, lookupOutcome, photoOutcome } from '@utils/viewer/diagnostics'
import type { Handover } from './measurement.svelte'

// One optional import alongside the viewer. Reports load separately.
export { default as Panel } from './Diagnostics.svelte'
export { createViewerDiagnostics } from './measurement.svelte'

// A short drag may expose only a letterbox bar. The preview can be
// reusable without a single image pixel having crossed the screen edge.
export function visiblePreview(node?: PhotoSurface) {
  if (!node) return false
  const r = node.getBoundingClientRect()
  const w = intrinsicWidth(node), h = intrinsicHeight(node)
  if (!w || !h || !r.width || !r.height) return false
  const scale = Math.min(r.width / w, r.height / h)
  const x = (r.width - w * scale) / 2, y = (r.height - h * scale) / 2
  return r.left + x < innerWidth && r.right - x > 0 && r.top + y < innerHeight && r.bottom - y > 0
}

// Snapshot availability synchronously at release. Reading it in a later
// effect would count any download completed during the DOM swap as warm.
export function handover(item: Post, start: number, state: Pick<Handover, 'prepared' | 'visible' | 'ahead' | 'ready'>): Handover {
  const source = item.fullUrl ?? item.url
  if (!item.embedUrl) {
    return {
      ...state, kind: 'image', photo: photoTrace(source),
      readStages(retryAt) {
        const stages = photoTrace(source)
        if (retryAt !== undefined && (stages?.requested === undefined || stages.requested < retryAt)) return {}
        return photoOutcome(stages)
      }
    }
  }
  if (videoSource(item.embedUrl)) return { ...state, kind: 'direct', cover: !!source }
  const slug = redgifsSlug(item.embedUrl)
  const known = peekRedgifsMedia(slug)
  return {
    ...state, kind: slug ? 'redgifs' : 'embed',
    cover: !!(sharpCover(source) || known?.poster), known: !!known?.video,
    ...known?.video ? {} : lookupHandover(redgifsLookupTimes(slug), start),
    readStages(retryAt) {
      const times = redgifsLookupTimes(slug)
      if (times?.finished === undefined || times.finished < (retryAt ?? start)) return {}
      return lookupOutcome(times)
    }
  }
}
