import { webValue } from './webValue.svelte'
import { webStorage } from '@utils/preferences'

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((item): item is string => typeof item === 'string' && !!item.trim()))]
}

const subreddits = webValue<string[]>('subreddits', [], raw =>
  [...new Set(stringList(raw).map(item => item.trim().toLowerCase()).filter(name => /^[a-z0-9_]{2,21}$/.test(name)))]
)

/** First picture last seen in each subreddit, keyed by lower-case name. */
const covers = webValue<Record<string, string>>('covers', {}, raw =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === 'string' && value.startsWith('https://')))
    : {}
)

const searches = webValue<string[]>('searches', [], stringList)

export const recent = {
  get subreddits(): readonly string[] { return subreddits.current },
  get covers(): Readonly<Record<string, string>> { return covers.current },
  get searches(): readonly string[] { return searches.current }
}

export function removeLegacyAvatars() {
  webStorage.remove('avatars')
}

export function rememberCover(name: string, url: string) {
  const key = name.trim().toLowerCase()
  if (!/^[a-z0-9_]{2,21}$/.test(key) || !url.startsWith('https://')) return
  covers.update(all => (all[key] === url ? all : { ...all, [key]: url }))
}

export function rememberSubreddit(name: string) {
  const key = name.trim().toLowerCase()
  if (!/^[a-z0-9_]{2,21}$/.test(key)) return
  subreddits.update(items => items[0] === key ? items : [key, ...items.filter(item => item !== key)])
}

export function forgetSubreddit(name: string) {
  const key = name.trim().toLowerCase()
  subreddits.update((items) => items.filter((item) => item !== key))
}

export function restoreSubreddit(name: string, index: number) {
  const key = name.trim().toLowerCase()
  subreddits.update(items => {
    if (items.includes(key)) return items
    const rest = [...items]
    rest.splice(Math.min(Math.max(0, index), rest.length), 0, key)
    return rest
  })
}

export function rememberSearch(text: string) {
  const key = text.trim().toLowerCase()
  if (key) searches.update(items => items.includes(key) ? items : [...items, key].sort())
}

export function forgetSearch(key: string) {
  searches.update(items => items.filter(item => item !== key))
}

export function clearSearches() {
  const previous = [...searches.current]
  if (previous.length) {
    // A failed edit can replay against a newer history from another tab.
    // Only remove the terms present when the user chose Clear.
    const removed = new Set(previous)
    searches.update(items => items.filter(item => !removed.has(item)))
  }
  return previous
}

export function restoreSearches(items: readonly string[]) {
  // The undo is still available after submitting a new query. Merge into
  // the latest history, including edits from another tab.
  searches.update(current => current.length ? [...new Set([...current, ...items])].sort() : [...items])
}
