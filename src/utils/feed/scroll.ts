import type { JumpDir } from '@store/feed'
import { reducedMotion } from '../motion'

export const LEAP_SCREENS = 6

export function jumpTarget(dir: JumpDir, y: number, vh: number, bottom: number | null, done: boolean) {
  if (dir === 'up') return -vh * LEAP_SCREENS
  if (bottom === null || bottom < y + vh * (LEAP_SCREENS + 1)) return done ? 'end' : 'wait'
  return vh * LEAP_SCREENS
}

function visualOffset(el: HTMLElement) {
  const raw = getComputedStyle(el).transform
  if (!raw || raw === 'none') return 0
  return new DOMMatrix(raw).m42
}

/**
 * Move the grid on the compositor, then commit that position with one scroll.
 * Per-frame scrollTo runs on the main thread and drops frames once images are heavy.
 */
export function glide(el: HTMLElement, to: number, signal: AbortSignal) {
  const from = window.scrollY
  const delta = to - from
  if (!el || Math.abs(delta) < 2 || reducedMotion()) {
    window.scrollTo(0, to)
    return Promise.resolve()
  }
  const screens = Math.abs(delta) / (window.innerHeight || 1)
  const duration = Math.min(1100, Math.max(360, screens * 180))
  const started = performance.now()
  el.style.willChange = 'transform'
  const anim = el.animate(
    [
      { transform: 'translate3d(0, 0, 0)' },
      { transform: `translate3d(0, ${-delta}px, 0)` }
    ],
    { duration, easing: 'linear', fill: 'forwards' }
  )
  return new Promise<void>((resolve) => {
    let settled = false
    const commit = (y?: number) => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', cancel)
      window.removeEventListener('touchstart', onStop)
      window.removeEventListener('wheel', onWheel)
      const clamped = y === undefined ? undefined : Math.max(0, y)
      if (clamped !== undefined) el.style.transform = `translate3d(0, ${from - clamped}px, 0)`
      anim.cancel()
      if (clamped !== undefined) window.scrollTo(0, clamped)
      el.style.transform = ''
      el.style.willChange = ''
      resolve()
    }
    const cancel = () => commit()
    signal.addEventListener('abort', cancel, { once: true })
    const onStop = () => commit(from - visualOffset(el))
    const onWheel = (e: WheelEvent) => {
      e.preventDefault()
      if (performance.now() - started < 90) return
      onStop()
    }
    anim.onfinish = () => commit(to)
    window.addEventListener('touchstart', onStop, { passive: true })
    window.addEventListener('wheel', onWheel, { passive: false })
  })
}

function easeInOutCubic(t: number) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
}

const TAKEOVER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate']

/** Stops as soon as the user scrolls, touches, or presses a key. */
export function smoothScrollTo(targetY: number, duration = 450, onComplete?: () => void) {
  const startY = window.scrollY
  const diff = targetY - startY
  const t0 = performance.now()
  let stopped = false
  const detach = () => TAKEOVER_EVENTS.forEach((type) => window.removeEventListener(type, stop))
  const stop = () => {
    stopped = true
    detach()
  }
  TAKEOVER_EVENTS.forEach((type) => window.addEventListener(type, stop, { passive: true }))
  const step = (now: number) => {
    if (stopped) return
    const progress = Math.min((now - t0) / duration, 1)
    window.scrollTo(0, startY + diff * easeInOutCubic(progress))
    if (progress < 1) requestAnimationFrame(step)
    else {
      detach()
      onComplete?.()
    }
  }
  requestAnimationFrame(step)
}

/**
 * A trackpad keeps sending momentum wheel events after the swipe that closed
 * the lightbox. Swallow them until they stop so they do not scroll the grid
 * away from the card or retry a failed page.
 */
export function holdWheelUntilQuiet() {
  let quiet: ReturnType<typeof setTimeout>
  const release = () => {
    clearTimeout(quiet)
    clearTimeout(cap)
    window.removeEventListener('wheel', swallow, true)
  }
  const swallow = (e: WheelEvent) => {
    e.preventDefault()
    e.stopPropagation()
    clearTimeout(quiet)
    quiet = setTimeout(release, 250)
  }
  quiet = setTimeout(release, 250)
  const cap = setTimeout(release, 2000)
  window.addEventListener('wheel', swallow, { capture: true, passive: false })
}
