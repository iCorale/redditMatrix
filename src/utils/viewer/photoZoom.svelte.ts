import { tick } from 'svelte'
import { intrinsicHeight, intrinsicWidth, type PhotoSurface } from '../photo/browser'
import { zoomAxis, zoomLevels } from './zoom'

export interface PhotoView {
  readonly image?: PhotoSurface
  readonly box?: HTMLDivElement
  readonly viewport?: HTMLDivElement
  readonly large?: { width: number; height: number }
  readonly huge: boolean
  readonly loaded: boolean
  readonly width: number
  readonly height: number
  readonly ratio: number
  markGesture(): void
}

// The mounted photo owns its zoom, focal point and pointer drag. Getters
// follow replacements of the active image without retaining an old surface.
export function createPhotoZoom(view: PhotoView) {
  const pixelBudget = navigator.maxTouchPoints > 0 ? 32_000_000 : 64_000_000
  let zoomWidth = $state(0)
  const imgEl = $derived(view.image)
  const photoBox = $derived(view.box)
  const scrollContainer = $derived(view.viewport)
  const large = $derived(view.large)
  const imgLoaded = $derived(view.loaded)
  const sourceWidth = $derived(imgLoaded ? large?.width ?? intrinsicWidth(imgEl) : 0)
  const sourceHeight = $derived(imgLoaded ? large?.height ?? intrinsicHeight(imgEl) : 0)
  const levels = $derived(zoomLevels(
    sourceWidth, sourceHeight, view.width, view.height, view.ratio, zoomWidth, imgLoaded, !!large, pixelBudget, view.huge
  ))

  const {
    fittedWidth, nativeWidth, isZoomed, originalSize, zoomReturnsToFit,
    canStepZoom, nextZoomWidth, maxWidth
  } = $derived(levels)

  function zoomIn(e: MouseEvent) {
    if (!imgLoaded || !imgEl) return
    const rect = imgEl.getBoundingClientRect()
    const fracX = (e.clientX - rect.left) / rect.width
    const fracY = (e.clientY - rect.top) / rect.height
    const width = Math.min(maxWidth, Math.max(nativeWidth, fittedWidth * 2))
    zoomAt(fracX, fracY, window.innerWidth / 2, window.innerHeight / 2, width)
  }

  function photoKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    if (event.repeat) return
    if (isZoomed) zoomOut()
    else toggleZoom()
  }

  function toggleZoom(oneToOne = false) {
    if (!imgEl || !imgLoaded || !scrollContainer) return
    if (oneToOne ? originalSize : zoomReturnsToFit) return zoomOut()
    if (!oneToOne && !canStepZoom) return
    const view = scrollContainer.getBoundingClientRect()
    const rect = imgEl.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const x = view.left + view.width / 2, y = view.top + view.height / 2
    const width = oneToOne ? nativeWidth : nextZoomWidth
    // The track and image share an in-flight slide translation. Scroll
    // offsets are local to the track, independent of that translation.
    void zoomAt((x - rect.left) / rect.width, (y - rect.top) / rect.height, view.width / 2, view.height / 2, width)
  }

  /**
   * Show the picture at a larger layout size and scroll so the point at
   * (fracX, fracY) of the picture lands at (viewX, viewY) on screen.
   */
  async function zoomAt(fracX: number, fracY: number, viewX: number, viewY: number, width: number) {
    const img = imgEl
    if (!img || !(sourceWidth > 0 && sourceHeight > 0 && width > 0)) return
    const dw = width
    const dh = dw * sourceHeight / sourceWidth
    img.style.width = `${dw}px`
    img.style.height = `${dh}px`
    zoomWidth = width
    await tick()
    if (img !== imgEl || !isZoomed || !scrollContainer) return
    const x = zoomAxis(scrollContainer.clientWidth, dw, fracX, viewX)
    const y = zoomAxis(scrollContainer.clientHeight, dh, fracY, viewY)
    const box = large && photoBox ? photoBox : img
    box.style.marginLeft = x.margin
    box.style.marginTop = y.margin
    scrollContainer.scrollLeft = x.offset
    scrollContainer.scrollTop = y.offset
    rememberCenter()
  }

  // Resizing can clamp scrollLeft/Top before the resize event is delivered.
  // Retain the last centre in image coordinates, independent of those changes.
  let center = { x: 0.5, y: 0.5, width: 0, height: 0 }
  function rememberCenter() {
    if (!isZoomed || !imgEl || !scrollContainer) return
    const rect = imgEl.getBoundingClientRect()
    if (!rect.width || !rect.height) return
    const view = scrollContainer.getBoundingClientRect()
    center = {
      x: (view.left + view.width / 2 - rect.left) / rect.width,
      y: (view.top + view.height / 2 - rect.top) / rect.height,
      width: view.width, height: view.height
    }
  }

  function onPanScroll() {
    if (center.width === innerWidth && center.height === innerHeight) rememberCenter()
  }

  async function resizeMedia() {
    const image = imgEl
    await tick()
    if (!isZoomed || !image || imgEl !== image || !scrollContainer) return
    const { width, height } = scrollContainer.getBoundingClientRect()
    if (width === center.width && height === center.height) return
    await zoomAt(center.x, center.y, width / 2, height / 2, zoomWidth)
  }

  function clearZoomBox() {
    if (!imgEl) return
    imgEl.style.width = ''
    imgEl.style.height = ''
    imgEl.style.marginLeft = ''
    imgEl.style.marginTop = ''
    if (photoBox) { photoBox.style.marginLeft = ''; photoBox.style.marginTop = '' }
  }

  function zoomOut() {
    zoomWidth = 0
    clearZoomBox()
  }

  // ── Mouse: drag the zoomed picture ────────────────────────────────────────
  let pan: { x: number; y: number; left: number; top: number; moved: boolean } | null = null
  let panning = $state(false)

  function panStart(event: PointerEvent) {
    if (!isZoomed || event.pointerType !== 'mouse' || event.button !== 0) return
    if (event.target !== imgEl || !scrollContainer) return
    event.preventDefault()
    pan = {
      x: event.clientX,
      y: event.clientY,
      left: scrollContainer.scrollLeft,
      top: scrollContainer.scrollTop,
      moved: false
    }
    scrollContainer.setPointerCapture(event.pointerId)
  }

  function panMove(event: PointerEvent) {
    if (!pan || !scrollContainer) return
    const dx = event.clientX - pan.x
    const dy = event.clientY - pan.y
    if (!pan.moved && Math.hypot(dx, dy) < 4) return
    pan.moved = true
    panning = true
    scrollContainer.scrollLeft = pan.left - dx
    scrollContainer.scrollTop = pan.top - dy
  }

  function panEnd() {
    if (pan?.moved) view.markGesture()
    pan = null
    panning = false
  }

  return {
    get levels() { return levels },
    get panning() { return panning },
    zoomAt, zoomIn, zoomOut, toggleZoom, photoKeydown, resizeMedia,
    panStart, panMove, panEnd, onPanScroll
  }
}
