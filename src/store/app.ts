import { writable } from 'svelte/store'
import {
  DEFAULT_SORT, DEFAULT_TOP_RANGE, SORTS, TOP_RANGES,
  type Post, type SortType, type TopRange
} from '@utils/api'
import { readPreference, writePreference } from '@utils/preferences'

export const posts = writable<Post[]>([])
export const loading = writable<boolean>(false)
type ModeLiterals = 'search' | 'idle' | 'selection'
export const mode = writable<ModeLiterals>('idle')
export const query = writable<string>('')
export const sort = writable<SortType>(DEFAULT_SORT)

// Older versions wrote hot and week even without a selection. Only explicit
// choices go into v2 so those same values can still be chosen and remembered.
const sortKey = (sub: string) => `redditMatrix:sort:${sub.toLowerCase()}`

export function savedSort(sub: string): SortType {
  const key = sortKey(sub)
  const legacy = readPreference(key) ?? readPreference(`redditMatrix:sort:${sub}`)
  const saved = readPreference(`${key}:v2`) ?? (legacy === 'hot' ? null : legacy)
  return SORTS.find(value => value === saved) ?? DEFAULT_SORT
}

export function chooseSort(sub: string, value: SortType) {
  writePreference(`${sortKey(sub)}:v2`, value)
  sort.set(value)
}

const RANGE_KEY = 'redditMatrix:top-range:v2'
const legacyRange = readPreference('redditMatrix:top-range')
const savedRange = readPreference(RANGE_KEY) ?? (legacyRange === 'week' ? null : legacyRange)
export const topRange = writable<TopRange>(
  TOP_RANGES.find(value => value === savedRange) ?? DEFAULT_TOP_RANGE
)

export function chooseTopRange(value: TopRange) {
  writePreference(RANGE_KEY, value)
  topRange.set(value)
}

/** Incrementing counter — changing this value forces a content refresh in [subreddit].svelte */
export const refreshSignal = writable<number>(0)
