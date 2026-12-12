import type { FeedSource, Listing } from './listing'
import { cardsBetween, type Dimensions, type Layout } from '../utils/photo/window'
import type { Post } from '@utils/api'

export type GridPosition = {
  sizes: ReadonlyMap<number, Dimensions>
  y: number
  anchor?: string
  offset?: number
}

type Snapshot = {
  source: FeedSource
  list: Listing
  coverRank: number
  position: GridPosition
}

// Only metadata lives here. History and storage never receive the list or image bytes.
const visits = new Map<string, Snapshot>()
let sequence = 0

export function feedEntry(): string {
  if (history.state?.rmFeed) return history.state.rmFeed
  const id = Date.now() + '-' + ++sequence
  try {
    History.prototype.replaceState.call(history, { ...history.state, rmFeed: id }, '')
    history.scrollRestoration = 'manual'
  } catch {
    // History writes can be throttled. Navigation still works.
  }
  return id
}

export function saveVisit(entry: string, snapshot: Snapshot) {
  visits.delete(entry)
  visits.set(entry, snapshot)
  if (visits.size > 6) visits.delete(visits.keys().next().value!)
}

export function readVisit(entry: string, subreddit: string, query: string, clearingSearch: boolean) {
  const matches = ({ source }: Snapshot) => source.subreddit === subreddit && source.query === query
  const visit = visits.get(entry)
  if (visit && matches(visit)) return visit
  // Clearing the query pushes a new entry rather than popping the original.
  if (!visit && clearingSearch) return [...visits.values()].reverse().find(matches)
}

// Routify wraps pushState/replaceState. A viewer entry belongs to the current
// feed URL, so it must not cause a route change.
export function viewerHistory() {
  const url = location.href
  function current(): string | undefined {
    return history.state?.rmLightbox
  }
  function open(id: string) {
    if (current() === id) return
    const write = current() ? History.prototype.replaceState : History.prototype.pushState
    try {
      write.call(history, { ...history.state, rmLightbox: id }, '')
      history.scrollRestoration = 'manual'
    } catch {
      // A throttled history write should not prevent opening a picture.
    }
  }
  return {
    current, open,
    sameFeed: () => location.href === url,
    close() { if (current() && location.href === url) history.back() }
  }
}

export function captureGrid(
  layout: Layout | null, top: number, posts: Post[], sizes: ReadonlyMap<number, Dimensions>
): GridPosition {
  const y = window.scrollY
  const anchor = layout && y > 0
    ? [...cardsBetween(layout, top, top + innerHeight)]
        .sort((a, b) => Math.abs(a.top - top) - Math.abs(b.top - top))[0]
    : undefined
  return { y, sizes: new Map(sizes), anchor: anchor && posts[anchor.index]?.id, offset: anchor && anchor.top - top }
}

export function restoredTop(saved: GridPosition, layout: Layout | null, posts: Post[], origin: number) {
  const index = posts.findIndex(post => post.id === saved.anchor)
  const card = layout?.byIndex[index]
  return card && saved.offset != null ? origin + card.top - saved.offset : saved.y
}
