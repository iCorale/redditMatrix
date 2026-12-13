import { tick } from 'svelte'
import { cardsBetween, type Layout } from '../photo/window'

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

// Jump directly between two virtual windows. Never enumerate the path or
// promote the entire masonry grid to a compositor layer.
export async function moveGrid(
  grid: HTMLElement, edge: 'start' | 'end', signal: AbortSignal,
  layout: () => Layout | null, prepare: (target: number) => void
) {
  const current = () => !signal.aborted && grid.isConnected && !document.hidden
  await tick()
  if (!current()) return false
  const start = window.scrollY
  const target = edge === 'start' ? 0 : Math.max(0, document.documentElement.scrollHeight - innerHeight)
  const landing = target - start - grid.getBoundingClientRect().top
  prepare(target)
  await tick()
  await waitForScreen(layout(), landing, 180, current)
  if (!current() || window.scrollY !== start) return false
  window.scrollTo({ top: target, behavior: 'instant' })
  return true
}
