import { tick } from 'svelte'
import { reducedMotion } from '../motion'
import { frame as nextFrame } from './landing'
import { inViewport } from './position'
import { smoothScrollTo } from './scroll'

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
  if (!before || !inViewport(before) || document.activeElement !== element) return
  const after = element.getBoundingClientRect()
  if (!inViewport(after)) {
    element.scrollIntoView({ block: 'center', behavior: 'instant' })
  }
}

// Neighbours can finish loading long after a viewer closes. Keep the card's
// centre stable across those layout passes, until the reader takes over.
export function createReturnAnchor() {
  let card: HTMLElement | undefined
  let centerFraction = 0.5
  let alignedY: number | undefined

  function align() {
    if (!card?.isConnected) return
    const rect = card.getBoundingClientRect()
    const delta = rect.top + rect.height / 2 - centerFraction * innerHeight
    if (Math.abs(delta) > 0.5) window.scrollBy({ top: delta, behavior: 'instant' })
    alignedY = window.scrollY
  }

  function hold(el: HTMLElement, target = innerHeight / 2) {
    card = el
    centerFraction = target / (innerHeight || 1)
    align()
  }

  return {
    hold, align,
    ownsScroll: () => !!card?.isConnected && window.scrollY === alignedY,
    release: () => { card = undefined }
  }
}

export async function scrollToCard(idx: number, current: () => boolean, arrived: (el: HTMLElement) => void) {
  for (let frame = 0; frame <= 10; frame++) {
    await nextFrame()
    if (!current()) return
    const el = document.getElementById(`card-${idx}`)
    const rect = el?.getBoundingClientRect()
    if (!el || !rect?.height) continue
    const delta = rect.top + (rect.height - innerHeight) / 2
    if (reducedMotion() || Math.abs(delta) > innerHeight * 2) {
      el.scrollIntoView({ block: 'center', behavior: 'instant' })
    } else await smoothScrollTo(window.scrollY + delta, current)
    if (current()) arrived(el)
    return
  }
}
