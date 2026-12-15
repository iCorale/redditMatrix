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

export function restoredTop(saved: GridPosition, layout: Layout | null, posts: Post[], origin: number) {
  if (!layout || !saved.anchor || saved.offset == null) return saved.y
  // Most restores reuse the exact post order. Verify the ID before trusting
  // the saved index, and only scan if the anchor moved.
  const index = saved.anchorIndex != null && posts[saved.anchorIndex]?.id === saved.anchor
    ? saved.anchorIndex : posts.findIndex(post => post.id === saved.anchor)
  const card = layout.byIndex[index]
  return card ? origin + card.top - saved.offset : saved.y
}
