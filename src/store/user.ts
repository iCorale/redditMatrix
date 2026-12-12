import { get, writable, type Updater } from 'svelte/store'
import { Storage } from '@capacitor/storage'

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

/** First picture last seen in each subreddit, keyed by lower-case name. */
export const covers = nativeStorageStore<Record<string, string>>('covers', {}, raw =>
  raw && typeof raw === 'object' && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter(([, value]) => typeof value === 'string' && value.startsWith('https://')))
    : {}
)

void Storage.remove({ key: 'avatars' }).catch(() => {})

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

function channels(hex: string) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

function luminance(hex: string) {
  const [r, g, b] = channels(hex).map(value => {
    const c = value / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

export function solidText(hex: string) {
  const l = luminance(hex)
  return (l + 0.05) / 0.05 >= 1.05 / (l + 0.05) ? '#000000' : '#ffffff'
}

// Keep the chosen hue and stored value. Leave some contrast headroom for
// the tinted surfaces under links, selection outlines and focus rings.
function readableAccent(picked: string, background: string) {
  const base = luminance(background)
  const target = base < 0.5 ? 255 : 0
  const rgb = channels(picked)
  for (let step = 0; step < 100; step++) {
    const color = '#' + rgb.map(c => Math.round(c + (target - c) * step / 100)
      .toString(16).padStart(2, '0')).join('')
    const l = luminance(color)
    if ((Math.max(l, base) + 0.05) / (Math.min(l, base) + 0.05) >= 6) return color
  }
  return solidText(background)
}

function applyTheme(value: Theme) {
  if (value.scheme === 'system') delete root.dataset.scheme
  else root.dataset.scheme = value.scheme
  if (value.accent && value.accent !== 'rose') root.dataset.accent = value.accent
  else delete root.dataset.accent
  const background = getComputedStyle(root).getPropertyValue('--background-color').trim()
  if (value.customAccent) {
    const accent = readableAccent(value.customAccent, background)
    const ink = solidText(accent)
    root.style.setProperty('--accent-color', accent)
    root.style.setProperty('--accent-2', `color-mix(in srgb, ${accent} 85%, var(--foreground-color))`)
    root.style.setProperty('--on-solid-accent', ink)
    root.style.setProperty('--on-accent', ink)
  } else {
    root.style.removeProperty('--accent-color')
    root.style.removeProperty('--accent-2')
    root.style.removeProperty('--on-accent')
    root.style.removeProperty('--on-solid-accent')
  }
  const meta = document.querySelector('meta[name="theme-color"]')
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
