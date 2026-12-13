import { get } from 'svelte/store'
import { storedValue } from './persistence'
import { Storage } from '@capacitor/storage'

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((item): item is string => typeof item === 'string' && !!item.trim()))]
}

export const subreddits = storedValue<string[]>(Storage, 'subreddits', [], raw =>
  [...new Set(stringList(raw).map(item => item.trim().toLowerCase()).filter(name => /^[a-z0-9_]{2,21}$/.test(name)))]
)

/** First picture last seen in each subreddit, keyed by lower-case name. */
export const covers = storedValue<Record<string, string>>(Storage, 'covers', {}, raw =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === 'string' && value.startsWith('https://')))
    : {}
)

export function removeLegacyAvatars() {
  void Storage.remove({ key: 'avatars' }).catch(() => {})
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
  if (get(subreddits).includes(key)) return
  subreddits.update((items) => {
    const rest = items.filter((item) => item !== key)
    rest.splice(Math.min(Math.max(0, index), rest.length), 0, key)
    return rest
  })
}

export const searches = storedValue<string[]>(Storage, 'searches', [], stringList)
