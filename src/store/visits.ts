import type { FeedSource, Listing } from './listing'
import type { GridPosition } from '../utils/feed/position'

type Snapshot = {
  source: FeedSource
  list: Listing
  coverRank: number
  position: GridPosition
}

export function createVisits() {
  // Only metadata lives here. History and storage never receive the list or image bytes.
  const visits = new Map<string, Snapshot>()

  function saveVisit(entry: string, snapshot: Snapshot) {
    visits.delete(entry)
    visits.set(entry, snapshot)
    if (visits.size > 6) visits.delete(visits.keys().next().value!)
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
