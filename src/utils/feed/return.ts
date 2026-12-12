import { tick } from 'svelte'
import { reducedMotion } from '../motion'
import { smoothScrollTo } from './scroll'

function flashCard(el: HTMLElement) {
  if (!el.isConnected || document.querySelector('[aria-modal="true"]')) return
  // Keep the ring attached to the card if the user immediately scrolls.
  const ring = document.createElement('div')
  const reduced = reducedMotion()
  ring.style.cssText = [
    'position:absolute',
    'inset:0',
    'pointer-events:none',
    'z-index:1',
    'border-radius:var(--radius-s)',
    reduced ? 'box-shadow:inset 0 0 0 3px var(--accent-color)' : 'animation:cardRingFlash 0.9s ease-out forwards'
  ].join(';')
  el.appendChild(ring)
  setTimeout(() => ring.remove(), reduced ? 600 : 900)
}

export function focusCard(idx: number) {
  document.querySelector<HTMLElement>(`#card-${idx} .img`)?.focus({ preventScroll: true })
}

// Moving keyed nodes between columns can blur the focused element. Only bring
// it back into view if the resize itself moved it off screen.
export async function preserveCardFocus(element: HTMLElement, resized: boolean) {
  const before = resized ? element.getBoundingClientRect() : null
  await tick()
  if (!element.isConnected || element.closest('[inert]')) return
  if (document.activeElement === document.body) element.focus({ preventScroll: true })
  if (!before || before.bottom <= 0 || before.top >= innerHeight || document.activeElement !== element) return
  const after = element.getBoundingClientRect()
  if (after.bottom <= 0 || after.top >= innerHeight) {
    element.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
}

// Neighbours can finish loading long after a viewer closes. Keep the card's
// centre stable across those layout passes, until the reader takes over.
export function createReturnAnchor() {
  let card: HTMLElement | undefined
  let centerFraction = 0.5

  function align() {
    if (!card?.isConnected) return
    const rect = card.getBoundingClientRect()
    const delta = rect.top + rect.height / 2 - centerFraction * innerHeight
    if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: 'instant' })
  }

  function hold(el: HTMLElement, target = innerHeight / 2) {
    card = el
    centerFraction = target / (innerHeight || 1)
    align()
  }

  return { hold, align, release: () => { card = undefined } }
}

export async function scrollToCard(idx: number, current: () => boolean, arrived: (el: HTMLElement) => void) {
  for (let frame = 0; frame <= 10; frame++) {
    await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
    if (!current()) return
    const el = document.getElementById(`card-${idx}`)
    const rect = el?.getBoundingClientRect()
    if (!el || !rect?.height) continue
    const delta = rect.top + (rect.height - innerHeight) / 2
    if (reducedMotion() || Math.abs(delta) > innerHeight * 2) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
      arrived(el)
      requestAnimationFrame(() => requestAnimationFrame(() => flashCard(el)))
    } else {
      smoothScrollTo(window.scrollY + delta, 450, () => {
        if (!current()) return
        arrived(el)
        flashCard(el)
      })
    }
    return
  }
}
