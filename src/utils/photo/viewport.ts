import type { Region } from './decode'

export const MAX_PATCH_PIXELS = 4_194_304
export type ViewportRegion = Region & { outputWidth: number; outputHeight: number }

// The JPEG sampling level and the screen canvas have separate budgets.
// An intermediate crop may need several decoder calls to fill one sharp canvas.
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
  const x = (left - rect.left) * w / rect.width, y = (top - rect.top) * h / rect.height
  const cropWidth = cssWidth * w / rect.width, cropHeight = cssHeight * h / rect.height
  const targetW = Math.ceil(Math.min(cropWidth, cssWidth * dpr))
  const targetH = Math.ceil(Math.min(cropHeight, cssHeight * dpr))
  if (pad && targetW * targetH > MAX_PATCH_PIXELS) return viewportRegion(width, height, rect, view, dpr, 0)
  const scale = Math.min(1, Math.sqrt(MAX_PATCH_PIXELS / (targetW * targetH || 1)))
  return { x, y, width: cropWidth, height: cropHeight, denominator,
    outputWidth: Math.max(1, Math.floor(targetW * scale)),
    outputHeight: Math.max(1, Math.floor(targetH * scale)) }
}

// Align joins to output rows. Include adjacent source rows for interpolation.
export function* viewportStrips(region: ViewportRegion) {
  // Projection through CSS pixels may put an exact image edge a few ULPs beyond the JPEG.
  const ceilEdge = (value: number) => Math.ceil(value - 4 * Number.EPSILON * Math.abs(value))
  const left = Math.floor(region.x), right = ceilEdge(region.x + region.width)
  const rowsPerOutput = region.height / region.outputHeight
  const maxRows = Math.floor(MAX_PATCH_PIXELS / (right - left))
  const step = Math.max(1, Math.floor((maxRows - 4) / rowsPerOutput))
  for (let top = 0; top < region.outputHeight; top += step) {
    const height = Math.min(step, region.outputHeight - top)
    const from = region.y + top * rowsPerOutput
    const start = Math.max(Math.floor(region.y), Math.floor(from) - 1)
    const end = Math.min(ceilEdge(region.y + region.height), Math.ceil(from + height * rowsPerOutput) + 1)
    yield { crop: { x: left, y: start, width: right - left, height: end - start, denominator: region.denominator },
      offset: from - start, sourceHeight: height * rowsPerOutput, top, height }
  }
}
