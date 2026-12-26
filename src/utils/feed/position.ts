import { cardsBetween, type Dimensions, type Layout, type Placement } from '../photo/window'
import type { Post } from './model'

export type GridPosition = {
  sizes: ReadonlyMap<number, Dimensions>
  expanded?: boolean
  opened?: ReadonlyMap<string, string>
  y: number
  anchor?: string
  anchorIndex?: number
  offset?: number
}

type Bounds = Pick<Placement, 'top' | 'bottom'>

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
