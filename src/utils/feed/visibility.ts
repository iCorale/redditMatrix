import type { Post } from '@utils/feed/model'
import { cardsBetween, estimatePixels, isCompact, planWindow, type Candidate, type Layout, type Placement } from '../photo/window'
import { PHOTO_PRIORITY } from '../photo/grid'
import { ACTIVE_PIXELS, photoPixels } from '../photo/photos'

const SHOW_ABOVE = 1
const SHOW_BELOW = 3
const PRIME_BELOW = 5

export function planPictures(
  measured: Layout, posts: Post[], top: number, vh: number, focus: number | null,
  restoring: boolean, motion: number, targetWidth: number
) {
  const above = restoring ? 0 : motion < 0 ? SHOW_BELOW : SHOW_ABOVE
  const below = restoring ? 0 : motion < 0 ? SHOW_ABOVE : SHOW_BELOW
  // Two columns on a phone can fit four times as many originals per screen.
  // Keep a full screen ready on either side, then lead a fling by half a screen.
  const ahead = isCompact(measured) ? (motion ? 1.5 : 1) : PRIME_BELOW
  const start = top - vh * (motion < 0 ? ahead : above)
  const end = top + vh * (1 + (restoring || motion < 0 ? below : ahead))
  const candidates: Candidate[] = []
  function consider({ index: i, top: y, bottom }: Placement) {
    const post = posts[i]
    if (!post) return
    const distance = Math.max(0, y - top - vh, top - bottom)
    const visible = y < top + vh && bottom > top
    const landing = focus !== null && y < focus + vh && bottom > focus
    const predicted = motion !== 0 && y < top + motion + vh && bottom > top + motion
    const near = bottom > top - above * vh && y < top + (1 + below) * vh
    let priority = 0
    if (landing) priority = PHOTO_PRIORITY.landing
    else if (visible) priority = PHOTO_PRIORITY.visible
    else if (predicted) priority = PHOTO_PRIORITY.predicted
    else if (near) priority = 0.9 - Math.floor(distance / vh) * 0.1
    const url = post.embedUrl ? '' : post.fullUrl ?? post.url
    const pixels = photoPixels(url) ?? estimatePixels(post.width ?? 0, post.height ?? 0, targetWidth)
    candidates.push({ index: i, url, pixels, distance, priority })
  }
  for (const card of cardsBetween(measured, start, end)) consider(card)
  if (focus !== null) {
    for (const card of cardsBetween(measured, focus, focus + vh)) {
      if (card.bottom <= start || card.top >= end) consider(card)
    }
  }
  return planWindow(candidates, ACTIVE_PIXELS)
}
