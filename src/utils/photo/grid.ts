// Bounds apply to overview output. The source and the lightbox detail remain independent.
export const GRID_LONG_EDGE = 2048
export const GRID_PIXELS = 3_000_000

// Fractions break ties within a band without a new subscription on every scroll pixel.
export const PHOTO_PRIORITY = { predicted: 1, visible: 2, landing: 3, lightbox: 4 } as const

export function fitsOnCard(width: number, height: number) {
  return width * height <= GRID_PIXELS && Math.max(width, height) <= GRID_LONG_EDGE
}

// Work in physical pixels. Keep the source ratio even for panoramas and very tall cards.
export function overviewSize(width: number, height: number, targetWidth = Infinity) {
  const scale = Math.min(1, targetWidth / width, GRID_LONG_EDGE / Math.max(width, height),
    Math.sqrt(GRID_PIXELS / (width * height)))
  return {
    width: Math.max(1, Math.floor(width * scale)),
    height: Math.max(1, Math.floor(height * scale))
  }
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
