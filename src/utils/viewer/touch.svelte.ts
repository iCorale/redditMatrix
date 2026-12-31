import type { SwitchInput } from './diagnostics'
import { onDestroy } from 'svelte'
import { reducedMotion } from '../motion'
import { beginZoom, isDoubleTap, swipeAxis, touchPair } from './gestures'
import { DETAIL_ZOOM_FACTOR } from './zoom'
import type { PhotoView, createPhotoZoom } from './photoZoom.svelte'
import { createPager, type PagerView } from './pager.svelte'

interface TouchView extends PhotoView, PagerView {
  toggleChrome(): void
}

// Touch start and end must see the same target, even when the menu was
// opened with a keyboard and there was no preceding touch on the button.
export function isViewerControl(target: EventTarget | null) {
  return target instanceof Element && !!target.closest('button, select, a, .scrub, .more-menu')
}

export function createViewerTouch(view: TouchView, zoom: ReturnType<typeof createPhotoZoom>) {
  const imgEl = $derived(view.image)
  const imgLoaded = $derived(view.loaded)
  const photoBox = $derived(view.box)
  const large = $derived(view.large)
  const { zoomAt, zoomOut } = zoom
  const { fittedWidth, isZoomed, maxWidth } = $derived(zoom.levels)
  const pager = createPager(view)
  const followable = $derived(view.photo)
  let swipeX = 0
  let swipeY = 0
  let swipeAt = 0
  let swipeBlocked = false
  let touchMoved = false
  let tapBlocked = false
  let tapTimer: ReturnType<typeof setTimeout> | undefined
  let pinchTimer: ReturnType<typeof setTimeout> | undefined
  let lastTap = { at: 0, x: 0, y: 0 }

  function interrupt() {
    pager.reset()
    cancelTouch()
  }

  function step(axis: 'x' | 'y', dir: -1 | 1, input: SwitchInput) {
    interrupt()
    pager.step(axis, dir, input)
  }

  // ── Pinch ─────────────────────────────────────────────────────────────────
  let pinching = false
  let previewing = $state(false)
  let refineTimer: ReturnType<typeof setTimeout> | undefined
  let gesture: ReturnType<typeof beginZoom> | undefined

  function startPinch(event: TouchEvent) {
    if (!imgEl) return
    const { distance, mid } = touchPair(event)
    pinching = true
    tapZoom = null
    beginScale(mid, distance)
  }

  function beginScale(mid: { x: number; y: number }, distance = 1) {
    if (!imgEl) return
    clearTimeout(tapTimer)
    clearTimeout(pinchTimer)
    clearTimeout(refineTimer)
    gesture?.clear()
    previewing = view.huge
    swipeBlocked = true
    tapBlocked = true
    pager.reset()
    gesture = beginZoom(large && photoBox ? photoBox : imgEl, imgEl.getBoundingClientRect(), mid, distance,
      previewing ? imgEl : undefined)
  }

  // ── One thumb: tap, then hold the second tap and slide down to zoom in ────
  let tapZoom: { y: number; on: boolean } | null = null

  function moveTapZoom(touch: Touch) {
    if (!imgEl || !tapZoom) return
    const dy = touch.clientY - tapZoom.y
    if (!tapZoom.on) {
      if (Math.hypot(touch.clientX - swipeX, dy) <= 10) return
      tapZoom = { y: touch.clientY, on: true }
      beginScale({ x: swipeX, y: swipeY })
      return
    }
    gesture?.slide(dy, fittedWidth, maxWidth)
  }

  async function endPinch() {
    pinching = false
    const img = large ? photoBox : imgEl
    if (!img || !gesture) return cancelTouch()
    const { width, fracX, fracY, mid } = gesture.position()
    if (previewing) {
      gesture.clear()
      // Let a second pinch supersede this one before allocating another decoder.
      refineTimer = setTimeout(() => { previewing = false }, 64)
    }
    gesture = undefined
    view.markGesture()
    if (width <= fittedWidth * 1.08) {
      img.style.transition = reducedMotion() ? 'none' : 'transform 0.26s var(--ease-out)'
      img.style.transform = ''
      if (isZoomed) zoomOut()
      clearTimeout(pinchTimer)
      pinchTimer = setTimeout(() => {
        img.style.transition = ''
        img.style.transformOrigin = ''
      }, 280)
      return
    }
    img.style.transform = ''
    img.style.transformOrigin = ''
    img.style.transition = ''
    await zoomAt(fracX, fracY, mid.x, mid.y, Math.min(width, maxWidth))
  }

  // ── Taps: one toggles the controls, two zoom ──────────────────────────────
  function handleTap(x: number, y: number, at: number) {
    if (isDoubleTap(lastTap, x, y, at)) {
      clearTimeout(tapTimer)
      lastTap.at = 0
      if (!followable) return
      if (isZoomed) zoomOut()
      else if (imgEl && imgLoaded) {
        const r = imgEl.getBoundingClientRect()
        const clamp = (v: number) => Math.min(1, Math.max(0, v))
        const width = Math.min(fittedWidth * DETAIL_ZOOM_FACTOR, maxWidth)
        zoomAt(clamp((x - r.left) / r.width), clamp((y - r.top) / r.height), x, y, width)
      }
      return
    }
    lastTap = { at, x, y }
    clearTimeout(tapTimer)
    tapTimer = setTimeout(() => {
      view.toggleChrome()
    }, 320)
  }

  function swipeStart(event: TouchEvent, dismissingMenu = false) {
    if (pager.moving) interrupt()
    const target = event.target
    const control = isViewerControl(target)
    if (!control && event.touches.length === 2 && followable && imgLoaded) {
      startPinch(event)
      return
    }
    if (event.touches.length !== 1) {
      swipeBlocked = true
      tapBlocked = true
      return
    }
    const touch = event.touches[0]
    swipeX = touch.clientX
    swipeY = touch.clientY
    swipeAt = event.timeStamp
    touchMoved = false
    swipeBlocked = isZoomed || control
    // The video gesture layer handles its own taps. Keep vertical swipes here.
    tapBlocked = dismissingMenu || control || (target instanceof Element && !!target.closest('.player, .video-gestures'))
    const secondTap =
      followable && imgLoaded && !tapBlocked &&
      isDoubleTap(lastTap, touch.clientX, touch.clientY, event.timeStamp)
    tapZoom = secondTap ? { y: touch.clientY, on: false } : null
    if (secondTap) clearTimeout(tapTimer)
  }

  function swipeMove(event: TouchEvent) {
    if (pinching) {
      event.preventDefault()
      if (event.touches.length >= 2) gesture?.pinch(event, maxWidth)
      return
    }
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    const dx = touch.clientX - swipeX
    const dy = touch.clientY - swipeY
    if (tapZoom) {
      event.preventDefault()
      // A second touch can start an album swipe. Wait through the small
      // horizontal lead, but never steal an established one-thumb zoom.
      if (!tapZoom.on && !isZoomed && Math.abs(dx) > Math.abs(dy)) {
        if (swipeAxis(dx, dy) === 'x') {
          tapZoom = null
          resetTap()
        }
      } else {
        moveTapZoom(touch)
        if (tapZoom.on) return
      }
    }
    if (!touchMoved && Math.hypot(dx, dy) > 10) touchMoved = true
    if (swipeBlocked || isZoomed) return
    event.preventDefault()
    if (touchMoved) pager.drag(dx, dy)
  }

  function cancelTouch() {
    clearTimeout(refineTimer)
    previewing = false
    gesture?.clear()
    gesture = undefined
    pinching = false
    tapZoom = null
    lastTap.at = 0
    clearTimeout(tapTimer)
    swipeBlocked = tapBlocked = true
    pager.cancel()
  }

  function swipeEnd(event: TouchEvent) {
    if (pinching) {
      if (event.touches.length < 2) endPinch()
      return
    }
    if (tapZoom?.on) {
      tapZoom = null
      lastTap.at = 0
      endPinch()
      return
    }
    tapZoom = null
    if (event.changedTouches.length !== 1 || event.touches.length) return
    const touch = event.changedTouches[0]
    if (!touchMoved && !tapBlocked) {
      // A stationary hold must not synthesize a zoom click on release.
      if (event.cancelable) event.preventDefault()
      if (event.timeStamp - swipeAt < 350) handleTap(touch.clientX, touch.clientY, event.timeStamp)
      return
    }
    if (swipeBlocked || isZoomed) return
    pager.release(touch.clientX - swipeX, touch.clientY - swipeY, event.timeStamp - swipeAt)
  }

  function resetTap() {
    clearTimeout(tapTimer)
    lastTap.at = 0
  }

  onDestroy(() => {
    interrupt()
    clearTimeout(pinchTimer)
  })

  return {
    get previewing() { return previewing },
    pager, interrupt, resetTap, swipeStart, swipeMove, swipeEnd, cancelTouch, step
  }
}
