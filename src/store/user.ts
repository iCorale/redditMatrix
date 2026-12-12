import { get, writable, type Updater } from 'svelte/store'
import { Storage } from '@capacitor/storage'
import { fetchAvatar } from '@utils/avatar'

const root = document.documentElement

function nativeStorageStore<T>(key: string, fallback: T, restore: (raw: unknown) => T) {
  const store = writable(fallback)
  let pending: Updater<T>[] | null = []
  let writes = Promise.resolve()

  function save(next: T) {
    // Native writes may finish out of order. A denied write must not block the next one.
    const value = JSON.stringify(next)
    writes = writes.then(() => Storage.set({ key, value })).catch(() => {})
  }

  async function load() {
    let initial = fallback
    try {
      const { value } = await Storage.get({ key })
      if (value) initial = restore(JSON.parse(value))
    } catch {
      // Missing permissions or invalid JSON: keep this session in memory.
    }
    // Replay edits made while Capacitor was reading the previous session.
    const edits = pending!
    pending = null
    const current = edits.reduce((value, edit) => edit(value), initial)
    if (edits.length) save(current)
    store.set(current)
  }

  function update(edit: Updater<T>) {
    pending?.push(edit)
    store.update(value => {
      const next = edit(value)
      if (!pending && next !== value) save(next)
      return next
    })
  }

  const ready = load()
  return { ready, subscribe: store.subscribe, set: (value: T) => update(() => value), update }
}

function stringList(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  return [...new Set(raw.filter((item): item is string => typeof item === 'string' && !!item.trim()))]
}

export const subreddits = nativeStorageStore<string[]>('subreddits', [], raw =>
  [...new Set(stringList(raw).map(item => item.trim().toLowerCase()).filter(name => /^[a-z0-9_]{2,21}$/.test(name)))]
)

// Remove the legacy post URLs without changing the user's recent communities.
void Storage.remove({ key: 'covers' }).catch(() => {})

type Avatar = { image: string; updated: number }
type Avatars = Record<string, Avatar>
const requests = new Map<string, AbortController>()
export const avatars = nativeStorageStore<Avatars>('avatars', {}, raw => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  return Object.fromEntries(Object.entries(raw).filter(([key, entry]) =>
    /^[a-z0-9_]{2,21}$/.test(key) && Number.isFinite(entry?.updated) &&
    typeof entry.image === 'string' && (!entry.image || /^data:image\/(webp|png);base64,/.test(entry.image))
  ))
})

function setAvatar(key: string, next?: Avatar) {
  avatars.update(all => {
    const copy = { ...all }
    delete copy[key]
    if (!next) return copy
    copy[key] = next
    // Bound the snapshots so a long history cannot exhaust web storage.
    let remaining = 1_500_000
    for (const [name, item] of Object.entries(copy).sort((a, b) => b[1].updated - a[1].updated)) {
      remaining -= item.image.length + 80
      if (remaining < 0) delete copy[name]
    }
    return copy
  })
}

async function refreshAvatar(key: string) {
  await avatars.ready
  if (requests.has(key) || !get(subreddits).includes(key)) return
  const controller = new AbortController()
  requests.set(key, controller)
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    const image = await fetchAvatar(key, controller.signal)
    if (image !== null && !controller.signal.aborted) setAvatar(key, { image, updated: Date.now() })
  } catch {
    // A failed refresh leaves an offline avatar intact and can retry on the next visit.
  } finally {
    clearTimeout(timeout)
    if (requests.get(key) === controller) requests.delete(key)
  }
}

export function rememberSubreddit(name: string) {
  const key = name.trim().toLowerCase()
  if (!/^[a-z0-9_]{2,21}$/.test(key)) return
  subreddits.update(items => items[0] === key ? items : [key, ...items.filter(item => item !== key)])
  void refreshAvatar(key)
}

export function forgetSubreddit(name: string) {
  const key = name.trim().toLowerCase()
  requests.get(key)?.abort()
  requests.delete(key)
  setAvatar(key)
  subreddits.update((items) => items.filter((item) => item !== key))
}

export function restoreSubreddit(name: string, index: number, avatar?: Avatar) {
  const key = name.trim().toLowerCase()
  if (get(subreddits).includes(key)) return
  if (avatar) setAvatar(key, avatar)
  subreddits.update((items) => {
    const rest = items.filter((item) => item !== key)
    rest.splice(Math.min(Math.max(0, index), rest.length), 0, key)
    return rest
  })
}

export const searches = nativeStorageStore<string[]>('searches', [], stringList)

export type Scheme = 'system' | 'dark' | 'light'
export const ACCENTS = ['rose', 'violet', 'sky', 'lime', 'amber'] as const
export type Accent = (typeof ACCENTS)[number]

export type Theme = {
  scheme: Scheme
  accent: Accent
  /** A hex colour picked by hand. Empty uses the preset. */
  customAccent: string
}

// The old `theme` key stored the colours read at first launch. Applying those
// would pin the page to whichever scheme the system had back then.
const defaultTheme: Theme = { scheme: 'system', accent: 'rose', customAccent: '' }
export const theme = nativeStorageStore<Theme>('theme.v2', defaultTheme, raw => {
  if (!raw || typeof raw !== 'object') return defaultTheme
  const { scheme, accent, customAccent } = raw as Partial<Theme>
  return {
    scheme: scheme === 'light' || scheme === 'dark' ? scheme : 'system',
    accent: accent && ACCENTS.includes(accent) ? accent : 'rose',
    customAccent: typeof customAccent === 'string' && /^#[\da-f]{6}$/i.test(customAccent) ? customAccent : ''
  }
})

const systemLight =
  typeof window !== 'undefined' ? window.matchMedia('(prefers-color-scheme: light)') : null

function isBright(hex: string) {
  const match = /^#?([0-9a-f]{6})$/i.exec(hex)
  if (!match) return false
  const n = parseInt(match[1], 16)
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255]
  return 0.299 * r + 0.587 * g + 0.114 * b > 165
}

// Compare black and white against a solid accent using relative luminance.
function solidText(hex: string) {
  const channels = hex.replace('#', '').match(/../g)
  if (channels?.length !== 3) return '#ffffff'
  const [r, g, b] = channels.map(pair => {
    const c = parseInt(pair, 16) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const l = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff'
}

function applyTheme(value: Theme) {
  if (value.scheme === 'system') delete root.dataset.scheme
  else root.dataset.scheme = value.scheme
  if (value.accent && value.accent !== 'rose') root.dataset.accent = value.accent
  else delete root.dataset.accent
  if (value.customAccent) {
    root.style.setProperty('--accent-color', value.customAccent)
    root.style.setProperty('--on-solid-accent', solidText(value.customAccent))
    root.style.setProperty(
      '--accent-2',
      `color-mix(in oklab, ${value.customAccent} 72%, #ffb36b)`
    )
    root.style.setProperty('--on-accent', isBright(value.customAccent) ? '#111114' : '#ffffff')
  } else {
    root.style.removeProperty('--accent-color')
    root.style.removeProperty('--accent-2')
    root.style.removeProperty('--on-accent')
    root.style.removeProperty('--on-solid-accent')
  }
  const meta = document.querySelector('meta[name="theme-color"]')
  const background = getComputedStyle(root).getPropertyValue('--background-color').trim()
  if (meta && background) meta.setAttribute('content', background)
}

let currentTheme: Theme | null = null
theme.subscribe((value) => {
  currentTheme = value
  applyTheme(value)
})
systemLight?.addEventListener('change', () => {
  if (currentTheme) applyTheme(currentTheme)
})
