import { cardsBetween, type Dimensions, type Layout, type Placement } from '../photo/window'
import type { Post } from './model'
import type { FootprintHistory } from '@store/footprints.svelte'

export type GridPosition = {
  sizes: ReadonlyMap<number, Dimensions>
  expanded?: boolean
  opened?: ReadonlyMap<string, string>
  recent?: readonly string[]
  footprints?: { revision: string | number; history: Promise<FootprintHistory | undefined> }
  y: number
  anchor?: string
  anchorIndex?: number
  offset?: number
}

type Bounds = Pick<Placement, 'top' | 'bottom'>

// A density change scales a card's height as well as moving it. Preserve
// the point being read even on a very tall chart, not an absolute pixel offset.
export function readingPoint(layout: Layout, posts: Post[], top: number, height: number, preferred?: string) {
  const center = top + height / 2
  let best: Placement | undefined
  let distance = Infinity
  for (const card of cardsBetween(layout, top, top + height)) {
    if (posts[card.index].id === preferred) {
      best = card
      break
    }
    const d = Math.max(0, card.top - center, center - card.bottom)
    if (d < distance) {
      best = card
      distance = d
    }
  }
  if (!best) return
  const point = (Math.max(top, best.top) + Math.min(top + height, best.bottom)) / 2
  return {
    index: best.index, id: posts[best.index].id,
    fraction: (point - best.top) / (best.bottom - best.top), screen: (point - top) / height
  }
}

export type ReadingPoint = NonNullable<ReturnType<typeof readingPoint>>

export function readingTop(point: ReadingPoint, layout: Layout, origin: number, height: number) {
  const card = layout.byIndex[point.index]
  return origin + card.top + (card.bottom - card.top) * point.fraction - height * point.screen
}

export function inViewport(card: Bounds, height = innerHeight) {
  return card.bottom > 0 && card.top < height
}

// Only the original card can keep a partially visible position. A change
// in column count may have put even that card outside the viewport.
export function returnPosition(card: Bounds, original: boolean) {
  if (original && inViewport(card)) return 'preserve'
  return card.top >= 0 && card.bottom <= innerHeight ? 'anchor' : 'center'
}

export function captureGrid(
  layout: Layout | null, top: number, posts: Post[], sizes: ReadonlyMap<number, Dimensions>
): GridPosition {
  // A multi-step Back can leave the viewer directly. Its fixed body still
  // carries the grid's offset while the window itself reports zero.
  const y = document.body.style.position === 'fixed' ? -document.body.getBoundingClientRect().top : window.scrollY
  let anchor: Placement | undefined
  if (layout && y > 0) {
    for (const card of cardsBetween(layout, top, top + innerHeight)) {
      if (!anchor || Math.abs(card.top - top) < Math.abs(anchor.top - top)) anchor = card
    }
  }
  return {
    y, sizes: new Map(sizes), anchor: anchor && posts[anchor.index]?.id,
    anchorIndex: anchor?.index, offset: anchor && anchor.top - top
  }
}

export function restoredTop(saved: GridPosition, layout: Layout | null, posts: Post[], origin: number, height?: number) {
  if (!layout || !saved.anchor || saved.offset == null) return saved.y
  // Most restores reuse the exact post order. Verify the ID before trusting
  // the saved index, and only scan if the anchor moved.
  const index = saved.anchorIndex != null && posts[saved.anchorIndex]?.id === saved.anchor
    ? saved.anchorIndex : posts.findIndex(post => post.id === saved.anchor)
  const card = layout.byIndex[index]
  if (!card) return saved.y
  const size = card.bottom - card.top
  const offset = height !== undefined && !inViewport({ top: saved.offset, bottom: saved.offset + size }, height)
    ? (height - size) / 2 : saved.offset
  return origin + card.top - offset
}
