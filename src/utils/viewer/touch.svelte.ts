import { onDestroy, tick } from 'svelte'
import { reducedMotion } from '../motion'
import { beginZoom, isDoubleTap, swipe, touchPair } from './gestures'
import { DETAIL_ZOOM_FACTOR } from './zoom'
import type { PhotoView, createPhotoZoom } from './photoZoom.svelte'

interface TouchView extends PhotoView {
  readonly photo: boolean
  readonly index: number
  readonly count: number
  go(index: number): void
  close(gesture?: 'drag'): void
  hitEdge(direction: -1 | 1): void
  toggleChrome(): void
}

export function createViewerTouch(view: TouchView, zoom: ReturnType<typeof createPhotoZoom>) {
  const imgEl = $derived(view.image)
  const imgLoaded = $derived(view.loaded)
  const photoBox = $derived(view.box)
  const large = $derived(view.large)
  const { zoomAt, zoomOut } = zoom
  const { fittedWidth, isZoomed, maxWidth } = $derived(zoom.levels)
  let motionVersion = 0

  // ── Touch: the picture follows the finger ────────────────────────────────
  // Clips are never moved or faded: on iPhone a transformed video goes black.
  const followable = $derived(view.photo)
  let swipeX = 0
  let swipeY = 0
  let swipeAt = 0
  let swipeBlocked = false
  let dragX = $state(0)
  let dragY = $state(0)
  let dragAxis = $state<'x' | 'y' | null>(null)
  let settling = $state(false)
  let touchMoved = false
  let tapBlocked = false
  let tapTimer: ReturnType<typeof setTimeout> | undefined
  let dismissTimer: ReturnType<typeof setTimeout> | undefined
  let pinchTimer: ReturnType<typeof setTimeout> | undefined
  let springTimer: ReturnType<typeof setTimeout> | undefined
  let slideTimer: ReturnType<typeof setTimeout> | undefined
  let slideFrame: number | undefined
  let lastTap = { at: 0, x: 0, y: 0 }

  const dragScale = $derived(dragAxis === 'y' ? Math.max(0.72, 1 - Math.abs(dragY) / (view.height * 1.6 || 1)) : 1)
  function isRevealingGrid() {
    return followable && dragAxis === 'y' && dragY !== 0
  }
  const fade = $derived(dragAxis === 'y' ? Math.max(0, 1 - Math.abs(dragY) / (view.height * 0.55 || 1)) : 1)

  // A newer swipe, key or wheel event owns the next photo. Invalidate both
  // the outgoing timer and the incoming frame, including the tick in between.
  function interrupt() {
    motionVersion++
    clearTimeout(dismissTimer)
    clearTimeout(slideTimer)
    clearTimeout(springTimer)
    if (slideFrame !== undefined) cancelAnimationFrame(slideFrame)
    slideFrame = undefined
    settling = false
    dragAxis = null
    dragX = dragY = 0
    cancelTouch()
  }

  function springBack() {
    slideFrame = undefined
    if (reducedMotion()) {
      settling = false
      dragX = dragY = 0
      dragAxis = null
      return
    }
    settling = true
    dragX = 0
    dragY = 0
    clearTimeout(springTimer)
    springTimer = setTimeout(() => {
      settling = false
      dragAxis = null
    }, 280)
  }

  function slideTo(dir: -1 | 1) {
    if (!followable || reducedMotion()) {
      dragAxis = null
      dragX = dragY = 0
      view.go(view.index - dir)
      return
    }
    settling = true
    dragAxis = 'x'
    dragX = dir * (view.width + 48)
    const version = motionVersion
    slideTimer = setTimeout(async () => {
      settling = false
      view.go(view.index - dir)
      dragX = -dir * view.width * 0.22
      await tick()
      if (version !== motionVersion) return
      slideFrame = requestAnimationFrame(springBack)
    }, 190)
  }

  function dismiss(dir: number) {
    if (!followable || reducedMotion()) {
      dragAxis = null
      dragX = dragY = 0
      view.close()
      return
    }
    settling = true
    dragAxis = 'y'
    dragY = (dir || -1) * view.height * 0.6
    clearTimeout(dismissTimer)
    dismissTimer = setTimeout(() => view.close('drag'), 170)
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
    dragX = 0
    dragY = 0
    dragAxis = null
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

  function swipeStart(event: TouchEvent) {
    if (settling || slideFrame !== undefined) interrupt()
    if (event.touches.length === 2 && followable && imgLoaded) {
      startPinch(event)
      return
    }
    if (event.touches.length !== 1) {
      swipeBlocked = true
      tapBlocked = true
      return
    }
    const touch = event.touches[0]
    const target = event.target
    swipeX = touch.clientX
    swipeY = touch.clientY
    swipeAt = event.timeStamp
    touchMoved = false
    if (!settling) dragAxis = null
    const control = target instanceof Element && !!target.closest('button, select, a, .scrub')
    swipeBlocked = isZoomed || control
    tapBlocked = control || (target instanceof Element && !!target.closest('.player, .embed-frame'))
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
    if (tapZoom && event.touches.length === 1) {
      event.preventDefault()
      moveTapZoom(event.touches[0])
      if (tapZoom.on) return
    }
    if (event.touches.length !== 1) return
    const touch = event.touches[0]
    const dx = touch.clientX - swipeX
    const dy = touch.clientY - swipeY
    if (!touchMoved && Math.hypot(dx, dy) > 10) touchMoved = true
    if (swipeBlocked || isZoomed) return
    event.preventDefault()
    if (!followable || settling || !touchMoved) return
    if (!dragAxis) dragAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
    if (dragAxis === 'x') {
      const edge = (dx > 0 && view.index === 0) || (dx < 0 && view.index >= view.count - 1)
      dragX = edge ? dx * 0.3 : dx
    } else {
      dragY = dy
    }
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
    if (dragAxis && !settling) springBack()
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
    const dx = touch.clientX - swipeX
    const dy = touch.clientY - swipeY
    const { passed, axis } = swipe(dx, dy, event.timeStamp - swipeAt, dragAxis)
    if (axis === 'x') {
      const target = dx < 0 ? view.index + 1 : view.index - 1
      if (passed && target >= 0 && target < view.count) {
        view.markGesture()
        slideTo(dx < 0 ? -1 : 1)
        return
      }
      if (passed) view.hitEdge(dx < 0 ? 1 : -1)
      if (dragX) springBack()
      return
    }
    if (passed) {
      view.markGesture()
      dismiss(Math.sign(dy))
    } else if (dragY) springBack()
  }

  const stageStyle = $derived(
    followable && !isZoomed && (dragX || dragY)
      ? `transform: translate3d(${dragX}px, ${dragY}px, 0) scale(${dragScale})`
      : ''
  )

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
    get revealing() { return isRevealingGrid() },
    get fade() { return fade },
    get settling() { return settling },
    get stageStyle() { return stageStyle },
    interrupt, resetTap, swipeStart, swipeMove, swipeEnd, cancelTouch
  }
}
