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

// The viewer gets one entry per open session, regardless of how many images are viewed.
export function viewerHistory() {
  const entry = history.state?.rmFeed
  const url = location.href
  function sameFeed() {
    return entry ? history.state?.rmFeed === entry : location.href === url
  }
  function current(): string | undefined {
    return sameFeed() ? history.state?.rmLightbox : undefined
  }
  function open(id: string) {
    if (!sameFeed() || current() === id) return
    const state = { ...history.state, rmLightbox: id }
    try {
      if (current()) history.replaceState(state, '')
      else history.pushState(state, '')
    } catch {
      // A throttled history write should not prevent opening a picture.
    }
  }
  return {
    current, open, sameFeed,
    close() { if (current()) history.back() }
  }
}

export function captureGrid(
  layout: Layout | null, top: number, posts: Post[], sizes: ReadonlyMap<number, Dimensions>
): GridPosition {
  // A multi-step Back can leave the viewer directly. Its fixed body still
  // carries the grid's offset while the window itself reports zero.
  const y = document.body.style.position === 'fixed' ? -document.body.getBoundingClientRect().top : window.scrollY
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
