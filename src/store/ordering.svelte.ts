import {
  DEFAULT_SORT, DEFAULT_TOP_RANGE, SORTS, TOP_RANGES,
  type SortType, type TopRange
} from '@utils/feed/model'
import { readPreference, writePreference } from '@utils/preferences'

// Older versions wrote hot and week even without a selection. Only explicit
// choices go into v2 so those same values can still be chosen and remembered.
const sortKey = (sub: string) => `redditMatrix:sort:${sub.toLowerCase()}`

export function savedSort(sub: string): SortType {
  const key = sortKey(sub)
  const legacy = readPreference(key) ?? readPreference(`redditMatrix:sort:${sub}`)
  const saved = readPreference(`${key}:v2`) ?? (legacy === 'hot' ? null : legacy)
  return SORTS.find(value => value === saved) ?? DEFAULT_SORT
}

const RANGE_KEY = 'redditMatrix:top-range:v2'

// Restored history can temporarily use a different order from saved preferences.
export function createOrdering() {
  let sort = $state<SortType>(DEFAULT_SORT)
  const legacy = readPreference('redditMatrix:top-range')
  const saved = readPreference(RANGE_KEY) ?? (legacy === 'week' ? null : legacy)
  let topRange = $state<TopRange>(TOP_RANGES.find(value => value === saved) ?? DEFAULT_TOP_RANGE)

  function chooseSort(sub: string, value: SortType) {
    writePreference(`${sortKey(sub)}:v2`, value)
    sort = value
  }

  function chooseTopRange(value: TopRange) {
    writePreference(RANGE_KEY, value)
    topRange = value
  }

  return {
    get sort() { return sort },
    get topRange() { return topRange },
    restore(order: SortType, range: TopRange) {
      sort = order
      topRange = range
    },
    chooseSort, chooseTopRange
  }
}
