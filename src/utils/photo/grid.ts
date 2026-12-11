// A column is at most 720 CSS pixels. Two device pixels across that width
// stays sharp on the card, at a few megabytes instead of the original bitmap.
export const GRID_LONG_EDGE = 2048
export const GRID_PIXELS = 3_000_000

export function fitsOnCard(width: number, height: number) {
  return width * height <= GRID_PIXELS && Math.max(width, height) <= GRID_LONG_EDGE
}

// Smallest libjpeg sampling step whose output still fits the card.
export function overviewDenominator(width: number, height: number) {
  for (const denom of [1, 2, 4, 8]) {
    const w = Math.ceil(width / denom)
    const h = Math.ceil(height / denom)
    if (w * h <= GRID_PIXELS && Math.max(w, h) <= GRID_LONG_EDGE) return denom
  }
  return 8
}
