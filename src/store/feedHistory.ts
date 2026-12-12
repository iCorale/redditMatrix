import type { Post, SortType, TopRange } from '@utils/api'

export type FeedSource = {
  subreddit: string
  query: string
  sort: SortType
  range?: TopRange
}

export type GridPosition = {
  shown: number
  y: number
  anchor?: string
  offset?: number
}

type Snapshot = {
  source: FeedSource
  posts: Post[]
  cursor: string
  coverRank: number
  done: boolean
  failed: boolean
  repeated: boolean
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
