import type { FeedSource, Listing } from './listing.svelte'
import type { GridPosition } from '../utils/feed/position'

type Snapshot = {
  source: FeedSource
  list: Listing
  coverRank: number
  position: GridPosition
}

const MAX_VISITS = 6
const MAX_SAVED_POSTS = 100_000

export function createVisits() {
  // Only metadata lives here. History and storage never receive the list or image bytes.
  const visits = new Map<string, Snapshot>()

  function saveVisit(entry: string, snapshot: Snapshot) {
    visits.delete(entry)
    visits.set(entry, snapshot)
    // Evict complete visits, never a prefix that would invalidate the cursor,
    // learned dimensions or an anchor. Always keep the newest visit intact.
    let count = 0
    for (const saved of visits.values()) count += saved.list.posts.length
    while (visits.size > 1 && (visits.size > MAX_VISITS || count > MAX_SAVED_POSTS)) {
      const [oldest, saved] = visits.entries().next().value!
      count -= saved.list.posts.length
      visits.delete(oldest)
    }
  }

  function readVisit(entry: string, subreddit: string, query: string, clearingSearch: boolean) {
    const matches = ({ source }: Snapshot) => source.subreddit === subreddit && source.query === query
    const visit = visits.get(entry)
    if (visit && matches(visit)) return visit
    // Clearing the query pushes a new entry rather than popping the original.
    if (!visit && clearingSearch) return [...visits.values()].reverse().find(matches)
  }

  return { saveVisit, readVisit }
}
