import { fitsOnCard, GRID_PIXELS, overviewSize, PHOTO_PRIORITY } from './grid'

export type Placement = { index: number; top: number; bottom: number }
export type Layout = { columns: Placement[][]; height: number; width: number }

// Coordinates are relative to the masonry element. Scrolling only changes the
// origin, including while the lightbox pins the body at its previous offset.
export function measureLayout(root: HTMLElement, count: number): Layout | null {
  const origin = root.getBoundingClientRect().top
  const columns: Placement[][] = []
  let height = 0, width = 0
  for (let index = 0; index < count; index++) {
    const card = root.children[index] as HTMLElement
    if (!card?.slot) return null
    const rect = card.getBoundingClientRect()
    if (rect.height <= 1) return null
    const column = columns[Number(card.slot)] ??= []
    column.push({ index, top: rect.top - origin, bottom: rect.bottom - origin })
    width = rect.width
    height = Math.max(height, rect.bottom - origin)
  }
  return { columns, height, width }
}

export function* cardsBetween(layout: Layout, start: number, end: number) {
  for (const column of layout.columns) {
    if (!column) continue
    let lo = 0, hi = column.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (column[mid].bottom <= start) lo = mid + 1
      else hi = mid
    }
    for (; lo < column.length && column[lo].top < end; lo++) yield column[lo]
  }
}

export function estimatePixels(width: number, height: number, targetWidth: number) {
  if (!width || !height) return GRID_PIXELS
  if (fitsOnCard(width, height)) return width * height
  const size = overviewSize(width, height, targetWidth)
  return size.width * size.height
}

export type Candidate = {
  index: number
  url: string
  pixels: number
  distance: number
  priority: number
}

// A landing or visible card must never be blanked to satisfy the budget.
// When space runs out, hold just the file for more distant cards.
export function planWindow(candidates: Candidate[], budget: number) {
  const active = new Map<number, number>()
  const primes = new Set<string>()
  candidates.sort((a, b) => b.priority - a.priority || a.distance - b.distance || a.index - b.index)
  for (const { index, url, priority, pixels } of candidates) {
    if (priority >= PHOTO_PRIORITY.visible || (priority > 0 && pixels <= budget)) {
      active.set(index, priority)
      budget -= pixels
    } else if (url) primes.add(url)
  }
  return { active, primes: [...primes] }
}
