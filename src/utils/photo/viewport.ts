export const MAX_PATCH_PIXELS = 4_194_304
export type Strip = { x: number; y: number; width: number; height: number }
export type ViewportRegion = {
  x: number; y: number; width: number; height: number; denominator: number
  outputWidth: number; outputHeight: number
}
export type JpegRegion = ViewportRegion & { strips?: Strip[] }

export function originalPixels(region: ViewportRegion) {
  return region.denominator === 1 && region.width === region.outputWidth && region.height === region.outputHeight &&
    Number.isInteger(region.x) && Number.isInteger(region.y)
}

export function containsCrop(previous: ViewportRegion, next: ViewportRegion) {
  return originalPixels(previous) && originalPixels(next) &&
    previous.x <= next.x && previous.y <= next.y &&
    previous.x + previous.width >= next.x + next.width &&
    previous.y + previous.height >= next.y + next.height
}

// Coordinates are relative to the new canvas. A diagonal pan exposes an L:
// the full-width top/bottom strip owns the corner, the side stops short of it.
export function exposed(previous: ViewportRegion, next: ViewportRegion) {
  const { width, height } = next
  const dx = next.x - previous.x, dy = next.y - previous.y
  const w = Math.abs(dx), h = Math.abs(dy)
  if (w >= width || h >= height || (!w && !h)) return
  for (const r of [previous, next]) {
    if (!originalPixels(r) || r.width !== width || r.height !== height) return
  }
  const strips: Strip[] = []
  if (h) strips.push({ x: 0, y: dy > 0 ? height - h : 0, width, height: h })
  if (w) strips.push({ x: dx > 0 ? width - w : 0, y: dy < 0 ? h : 0, width: w, height: height - h })
  return strips
}

export function patchBytes(region: JpegRegion) {
  return 4 * (region.strips?.reduce((n, s) => n + s.width * s.height, 0) ?? region.outputWidth * region.outputHeight)
}

// The JPEG sampling level and the screen canvas have separate budgets.
// Scale the visible crop in the decoder, with enough margin for small pans.
export function viewportRegion(width: number, height: number, rect: DOMRect, view: DOMRect, dpr: number, pad: number): ViewportRegion {
  const sourcePerPixel = width / (rect.width * dpr)
  const denominator = [8, 4, 2, 1].find(n => n <= sourcePerPixel) ?? 1
  const w = Math.ceil(width / denominator), h = Math.ceil(height / denominator)
  // Anchor the output on the screen pixel grid. Rounding the source instead
  // puts the finished canvas between display pixels and filters fine lines twice.
  const left = Math.max(rect.left, Math.floor((view.left - pad) * dpr) / dpr)
  const top = Math.max(rect.top, Math.floor((view.top - pad) * dpr) / dpr)
  const right = Math.min(rect.right, Math.ceil((view.right + pad) * dpr) / dpr)
  const bottom = Math.min(rect.bottom, Math.ceil((view.bottom + pad) * dpr) / dpr)
  const cssWidth = Math.max(0, right - left), cssHeight = Math.max(0, bottom - top)
  let x = (left - rect.left) * w / rect.width, y = (top - rect.top) * h / rect.height
  let cropWidth = cssWidth * w / rect.width, cropHeight = cssHeight * h / rect.height
  // At 1:1 CSS layout can round a third of a CSS pixel. Snap both ends
  // to the original pixel grid so a pan never interpolates a reused pixel.
  const original = Math.abs(rect.width * dpr - width) < 0.5 && Math.abs(rect.height * dpr - height) < 0.5
  if (original) {
    cropWidth = Math.round(x + cropWidth) - Math.round(x)
    cropHeight = Math.round(y + cropHeight) - Math.round(y)
    x = Math.round(x)
    y = Math.round(y)
  }
  const targetW = Math.ceil(Math.min(cropWidth, cssWidth * dpr))
  const targetH = Math.ceil(Math.min(cropHeight, cssHeight * dpr))
  if (pad && targetW * targetH > MAX_PATCH_PIXELS) return viewportRegion(width, height, rect, view, dpr, Math.floor(pad / 2))
  // Only exact original pixels justify multiple canvases. A fit or
  // intermediate zoom keeps the single bounded, resampled surface.
  if (original) return { x, y, width: cropWidth, height: cropHeight, denominator,
    outputWidth: cropWidth, outputHeight: cropHeight }
  const scale = Math.min(1, Math.sqrt(MAX_PATCH_PIXELS / (targetW * targetH || 1)))
  return { x, y, width: cropWidth, height: cropHeight, denominator,
    outputWidth: Math.max(1, Math.floor(targetW * scale)),
    outputHeight: Math.max(1, Math.floor(targetH * scale)) }
}

// At 1:1 the unpadded viewport can itself exceed the decoder's limit.
// Divide the visible pixels evenly, keeping edges on the same pixel grid
// and patch dimensions stable for overlap reuse on the next pan.
export function viewportPatches(region: ViewportRegion) {
  const { x, y, outputWidth: w, outputHeight: h } = region
  if (w * h <= MAX_PATCH_PIXELS) return [region]
  const edge = 4096
  const stepX = Math.ceil(w / Math.ceil(w / edge))
  const maxRows = Math.min(edge, Math.floor(MAX_PATCH_PIXELS / stepX))
  const stepY = Math.ceil(h / Math.ceil(h / maxRows))
  const patches: ViewportRegion[] = []
  for (let top = 0; top < h; top += stepY) {
    const height = Math.min(stepY, h - top)
    for (let left = 0; left < w; left += stepX) {
      const width = Math.min(stepX, w - left)
      patches.push({ x: x + left, y: y + top, width, height, outputWidth: width, outputHeight: height, denominator: 1 })
    }
  }
  return patches
}
