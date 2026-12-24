import { webValue } from './webValue.svelte'

export type Scheme = 'system' | 'dark' | 'light'
export const ACCENTS = ['rose', 'violet', 'sky', 'lime', 'amber'] as const
export type Accent = (typeof ACCENTS)[number]

export const DEFAULT_GLASS = 25

export type Theme = {
  glass?: number
  scheme: Scheme
  accent: Accent
  /** A hex colour picked by hand. Empty uses the preset. */
  customAccent: string
}

// The old `theme` key stored the colours read at first launch. Applying those
// would pin the page to whichever scheme the system had back then.
const defaultTheme: Theme = { scheme: 'system', accent: 'rose', customAccent: '' }
const saved = webValue<Theme>('theme.v2', defaultTheme, raw => {
  if (!raw || typeof raw !== 'object') return defaultTheme
  const { scheme, accent, customAccent, glass } = raw as Partial<Theme>
  return {
    ...(typeof glass === 'number' && Number.isInteger(glass) && glass >= 0 && glass <= 100 ? { glass } : {}),
    scheme: scheme === 'light' || scheme === 'dark' ? scheme : 'system',
    accent: accent && ACCENTS.includes(accent) ? accent : 'rose',
    customAccent: typeof customAccent === 'string' && /^#[\da-f]{6}$/i.test(customAccent) ? customAccent : ''
  }
})

export const theme = {
  get current(): Readonly<Theme> { return saved.current },
  setGlass(glass: number) {
    saved.update(value => ({ ...value, glass }))
  },
  setScheme(scheme: Scheme) {
    saved.update(value => ({ ...value, scheme }))
  },
  setAccent(accent: Accent) {
    saved.update(value => ({ ...value, accent, customAccent: '' }))
  },
  setCustom(customAccent: string) {
    saved.update(value => ({ ...value, customAccent }))
  },
  reset() { saved.set(defaultTheme) }
}

function channels(hex: string) {
  // Production CSS can shorten the theme's background to #rgb.
  const digits = hex.slice(1)
  const n = parseInt(digits.length === 3 ? digits.replace(/./g, '$&$&') : digits, 16)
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

export function syncTheme() {
  const value = theme.current
  const root = document.documentElement
  if (value.scheme === 'system') delete root.dataset.scheme
  else root.dataset.scheme = value.scheme
  if (value.accent && value.accent !== 'rose') root.dataset.accent = value.accent
  else delete root.dataset.accent
  const background = getComputedStyle(root).getPropertyValue('--background-color').trim()
  // The script can run before the stylesheets arrive. WebKit then reports no
  // colours until every one of them is in, so wait for the whole page.
  if (!background) window.addEventListener('load', syncTheme, { once: true })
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

// The listener lives for the whole time we follow the OS. Read the latest
// accent when the event arrives, without tracking it during registration.
export function watchSystemTheme() {
  const systemLight = window.matchMedia('(prefers-color-scheme: light)')
  systemLight.addEventListener('change', syncTheme)
  return () => systemLight.removeEventListener('change', syncTheme)
}
