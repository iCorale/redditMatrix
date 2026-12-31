export const DETAIL_ZOOM_FACTOR = 2.5

/** Largest box that keeps this aspect inside the viewport. Null until both sides are known. */
export function fittedPixels(width: number, height: number, viewW: number, viewH: number) {
  if (!(width > 0 && height > 0 && viewW > 0 && viewH > 0)) return null
  const scale = Math.min(viewW / width, viewH / height)
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) }
}

// Native photos use their intrinsic CSS size with viewport maximums.
// Use the source dimensions for a downsampled overview, never its bitmap size.
export function fittedPhoto(width: number, height: number, viewW: number, viewH: number) {
  if (!(width > 0 && height > 0 && viewW > 0 && viewH > 0)) return null
  const scale = Math.min(1, viewW / width, viewH / height)
  return { width: width * scale, height: height * scale }
}

export function zoomLevels(
  sourceWidth: number, sourceHeight: number, viewW: number, viewH: number, pixelRatio: number,
  zoomWidth: number, imgLoaded: boolean, large: boolean, pixelBudget: number, limitToNative = false, reading = false
) {
  const fittedWidth = fittedPhoto(sourceWidth, sourceHeight, viewW, viewH)?.width ?? 0
  const nativeWidth = sourceWidth / pixelRatio
  const isZoomed = zoomWidth > 0
  // CSS layout rounds fractional widths. Treat less than half a physical pixel as equal.
  const originalSize = imgLoaded && Math.abs((zoomWidth || fittedWidth) - nativeWidth) * pixelRatio < 0.5
  const zoomReturnsToFit = isZoomed && (reading || originalSize || zoomWidth > nativeWidth)
  const canStepZoom = imgLoaded && (isZoomed || (nativeWidth - fittedWidth) * pixelRatio >= 0.5)
  const nextZoomWidth = Math.min(nativeWidth, isZoomed ? zoomWidth * 2 : fittedWidth * DETAIL_ZOOM_FACTOR)
  const zoomTitle = zoomReturnsToFit ? '返回适屏大小 (Z)'
    : !imgLoaded ? '放大 (Z)'
    : !canStepZoom ? '适屏已达到原始清晰度'
    : nextZoomWidth === nativeWidth ? '放大至 1:1 (Z)'
    : `放大至适屏的 ${Math.round(nextZoomWidth / fittedWidth * 10) / 10} 倍 (Z)`

  /** Keep free zoom within the decode budget when the browser draws the full image. */
  function widestZoom() {
    if (!(sourceWidth > 0 && sourceHeight > 0)) return 0
    if (limitToNative) return Math.max(fittedWidth, nativeWidth)
    if (large) return Math.max(fittedWidth, sourceWidth)
    return Math.min(8 * fittedWidth, nativeWidth * Math.sqrt(pixelBudget / (sourceWidth * sourceHeight)))
  }

  const maxWidth = widestZoom()
  // A landscape window alone must not turn every ordinary photo into a long read.
  const canRead = imgLoaded && fittedWidth > 0 && sourceHeight >= 2 * sourceWidth &&
    viewW > fittedWidth && viewW <= maxWidth && sourceHeight * viewW > sourceWidth * viewH
  const scaleLabel = !isZoomed || !fittedWidth ? '' : reading && zoomWidth === viewW ? '适宽'
    : originalSize ? '1:1' : `${Math.round(zoomWidth / fittedWidth * 10) / 10}×`
  return { fittedWidth, nativeWidth, isZoomed, originalSize, zoomReturnsToFit, canStepZoom, nextZoomWidth, zoomTitle,
    maxWidth, canRead, scaleLabel }
}

/** Fractions of the photo, including centred letterboxing and elastic scroll at an edge. */
export function zoomWindow(x: number, y: number, viewW: number, viewH: number, width: number, height: number) {
  const w = Math.min(1, viewW / width)
  const h = Math.min(1, viewH / height)
  return {
    left: Math.min(1 - w, Math.max(0, x - w / 2)),
    top: Math.min(1 - h, Math.max(0, y - h / 2)),
    width: w,
    height: h
  }
}

// Keep the point under the gesture fixed. Recompute margins on both axes
// after a rotation, even when the new margin is zero.
export function zoomAxis(viewport: number, image: number, fraction: number, target: number) {
  const margin = Math.max(0, Math.floor((viewport - image) / 2))
  const wanted = margin + image * fraction - target
  const offset = Math.max(0, Math.min(margin * 2 + image - viewport, wanted))
  return { margin: margin ? margin + 'px' : '', offset }
}
