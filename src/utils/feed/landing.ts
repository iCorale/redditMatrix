import { tick } from 'svelte'
import { cardsBetween, type Layout } from '../photo/window'
import { glide } from './scroll'

export function frame() {
  return new Promise<void>(resolve => void requestAnimationFrame(() => resolve()))
}

function cardReady(index: number) {
  return !!document.getElementById('card-' + index)?.querySelector('.shown, .image-error')
}

// The grid and the viewer both allow a short wait for the landing window.
// A missing image must never block navigation indefinitely.
export async function waitForScreen(layout: Layout | null, top: number, ms: number, current: () => boolean) {
  if (!layout) return
  const cards = [...cardsBetween(layout, top, top + innerHeight)]
  const deadline = performance.now() + ms
  while (current() && performance.now() < deadline && cards.some(card => !cardReady(card.index))) {
    await frame()
  }
}

export async function moveGrid(
  grid: HTMLElement, distance: number | 'end', signal: AbortSignal,
  layout: () => Layout | null, prepare: (target: number) => void
) {
  const root = document.documentElement
  const prevAnchor = root.style.overflowAnchor
  const destination = () => Math.max(0, distance === 'end'
    ? root.scrollHeight - innerHeight
    : window.scrollY + distance)
  const current = () => !signal.aborted && grid.isConnected
  if (!current()) return false
  const cleanup = () => {
    grid.style.willChange = ''
    root.style.overflowAnchor = prevAnchor
  }
  root.style.overflowAnchor = 'none'
  grid.style.willChange = 'transform'
  signal.addEventListener('abort', cleanup, { once: true })
  try {
    const initial = destination()
    prepare(initial)
    await tick()
    await frame()
    if (!current()) return false
    const target = destination()
    if (target !== initial) {
      prepare(target)
      await tick()
      if (!current()) return false
    }
    const measured = layout()
    const start = window.scrollY
    const top = -grid.getBoundingClientRect().top
    const landing = top + target - start
    const path = measured && cardsBetween(measured, Math.min(top, landing), Math.max(top, landing) + innerHeight)
    // Animate only when every intermediate card is already mounted and painted.
    if (path && [...path].every(card => cardReady(card.index))) {
      await glide(grid, target, signal)
    } else {
      await waitForScreen(measured, landing, 200, current)
      if (!current() || window.scrollY !== start) return false
      window.scrollTo(0, target)
    }
    return current()
  } finally {
    signal.removeEventListener('abort', cleanup)
    if (!signal.aborted) cleanup()
  }
}
