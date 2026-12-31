import { fitsOnCard, GRID_PIXELS, overviewSize, PHOTO_PRIORITY } from './grid'

export type Dimensions = { width?: number; height?: number }
export type ColumnMode = 'auto' | 'single' | 'double'
export type Placement = { index: number; column: number; row: number; top: number; bottom: number }
export type Layout = {
  columns: Placement[][]
  byIndex: Placement[]
  height: number
  width: number
  container: number
}

export const GAP = 3
// Even a very wide panorama needs room for the gallery badge and retry button.
export const MIN_CARD_HEIGHT = 48
const AUTO_WIDTH = 720

export function isCompact(layout: Layout) {
  return layout.columns.length === 2 && layout.container <= AUTO_WIDTH
}

// Derive positions from aspect ratios, without requiring an element for every
// post. The same coordinates drive scroll restoration, jumping and the DOM.
export function buildLayout(
  posts: readonly Dimensions[], container: number, learned: ReadonlyMap<number, Dimensions>, mode: ColumnMode = 'auto'
): Layout {
  const count = mode === 'single' ? 1 : mode === 'double' ? 2 : Math.max(1, Math.ceil(container / AUTO_WIDTH))
  const width = (container - GAP * (count - 1)) / count
  const columns: Placement[][] = Array.from({ length: count }, () => [])
  const layout: Layout = { columns, byIndex: [], height: 0, width, container }
  reflowLayout(layout, posts, learned)
  return layout
}

// A grid owns its layout until the source or column width changes. Appending
// a page starts at the old tail. A learned size can only affect its suffix.
export function reflowLayout(
  layout: Layout, posts: readonly Dimensions[], learned: ReadonlyMap<number, Dimensions>,
  changedFrom = layout.byIndex.length
) {
  const { columns, byIndex, width } = layout
  const start = Math.min(changedFrom, byIndex.length, posts.length)
  byIndex.length = start
  const heights = columns.map(column => {
    while (column.length && column[column.length - 1].index >= start) column.pop()
    return column.length ? column[column.length - 1].bottom + GAP : 0
  })
  for (let index = start; index < posts.length; index++) {
    const size = learned.get(index) ?? posts[index]
    const ratio = size.width && size.height ? size.height / size.width : 1
    let column = 0
    for (let c = 1; c < columns.length; c++) if (heights[c] < heights[column]) column = c
    const top = heights[column]
    const bottom = top + Math.max(MIN_CARD_HEIGHT, width * ratio)
    const placement = { index, column, row: columns[column].length, top, bottom }
    columns[column].push(placement)
    byIndex.push(placement)
    heights[column] = bottom + GAP
  }
  layout.height = Math.max(...heights)
}

// Keep the current and destination windows separate on long jumps. Grouping
// by column preserves the existing Tab order across a window update.
export function mountedCards(layout: Layout, top: number, vh: number, focus: number | null, pinned?: number) {
  const cards = new Set(cardsBetween(layout, top - 2 * vh, top + (isCompact(layout) ? 3 : 7) * vh))
  if (focus !== null) {
    for (const card of cardsBetween(layout, focus - vh, focus + 2 * vh)) cards.add(card)
  }
  const current = pinned === undefined ? undefined : layout.byIndex[pinned]
  if (current) {
    // Keep the two native Tab stops even when crossing a column boundary
    // means going from the bottom of the grid all the way back to the top.
    const { column, row } = current
    const before = layout.columns[column][row - 1] ?? layout.columns[column - 1]?.at(-1)
    const after = layout.columns[column][row + 1] ?? layout.columns[column + 1]?.[0]
    cards.add(current)
    if (before) cards.add(before)
    if (after) cards.add(after)
  }
  return [...cards].sort((a, b) => a.column - b.column || a.index - b.index)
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
