import { onDestroy, tick } from 'svelte'
import { reducedMotion } from '../motion'
import { beginZoom, isDoubleTap, swipe, touchPair } from './gestures'
import { DETAIL_ZOOM_FACTOR } from './zoom'
import type { PhotoView, createPhotoZoom } from './photoZoom.svelte'

type Neighbors = {
  prevImage: number | null
  nextImage: number | null
  prevPost: number | null
  nextPost: number | null
}

type FrameIds = {
  prevImage: string | null
  nextImage: string | null
  prevPost: string | null
  nextPost: string | null
}

interface TouchView extends PhotoView {
  readonly photo: boolean
  readonly index: number
  readonly count: number
  neighbors(): Neighbors
  liveStep(axis: 'x' | 'y', dir: -1 | 1): number | null
  idAt(index: number): string | null
  find(id: string): number | null
  readonly ready: boolean
  go(index: number): boolean
  close(gesture?: 'drag' | 'wheel'): void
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
  // The moving layer holds images and posters only. A transformed video goes black on iPhone.
  const followable = $derived(view.photo)
  let swipeX = 0
  let swipeY = 0
  let swipeAt = 0
  let swipeBlocked = false
  let dragX = $state(0)
  let dragY = $state(0)
  let dragAxis = $state<'x' | 'y' | null>(null)
  let settling = $state(false)
  let dismissing = $state(false)
  let side = $state<number | null>(null)
  let sidePositive = $state(false)
  let snap: Neighbors | null = null
  let snapIds: FrameIds | null = null
  // The frame the finger already revealed. It stays centered until the real photo is on screen.
  let coverId = $state<string | null>(null)
  let touchMoved = false
  let tapBlocked = false
  let tapTimer: ReturnType<typeof setTimeout> | undefined
  let dismissTimer: ReturnType<typeof setTimeout> | undefined
  let pinchTimer: ReturnType<typeof setTimeout> | undefined
  let springTimer: ReturnType<typeof setTimeout> | undefined
  let slideTimer: ReturnType<typeof setTimeout> | undefined
  let lastTap = { at: 0, x: 0, y: 0 }

  const dragScale = $derived(dismissing ? Math.max(0.72, 1 - Math.abs(dragX) / (view.width * 1.6 || 1)) : 1)
  function isRevealingGrid() {
    return dismissing && dragX !== 0
  }
  const fade = $derived(dismissing ? Math.max(0, 1 - Math.abs(dragX) / (view.width * 0.55 || 1)) : 1)
  const moving = $derived(!!dragAxis && (settling || dismissing || dragX !== 0 || dragY !== 0))

  // A newer swipe, key or wheel event owns the next photo. Invalidate both
  // the outgoing timer and the incoming frame, including the tick in between.
  function clearMotion() {
    settling = false
    dismissing = false
    dragAxis = null
    side = null
    snap = null
    snapIds = null
    coverId = null
    dragX = dragY = 0
  }

  // Keep the revealed frame in the center. Clearing the track would unmount it
  // before the lightbox photo has anything to paint.
  function holdFrame(index: number) {
    settling = false
    dismissing = false
    dragAxis = null
    snap = null
    snapIds = null
    dragX = dragY = 0
    sidePositive = false
    const id = view.idAt(index)
    side = id ? index : null
    coverId = id
  }

  $effect(() => {
    const id = coverId
    if (!id || dragAxis) return
    const index = view.find(id)
    if (index == null) {
      coverId = null
      side = null
      return
    }
    side = index
    if (!view.ready) return
    coverId = null
    side = null
  })

  function paint() {
    return new Promise<void>(resolve => { requestAnimationFrame(() => resolve()) })
  }

  function remember(neighbors: Neighbors): FrameIds {
    const id = (index: number | null) => index == null ? null : view.idAt(index)
    return {
      prevImage: id(neighbors.prevImage),
      nextImage: id(neighbors.nextImage),
      prevPost: id(neighbors.prevPost),
      nextPost: id(neighbors.nextPost)
    }
  }

  function placed(id: string | null) {
    return id ? view.find(id) : null
  }

  function interrupt() {
    motionVersion++
    clearTimeout(dismissTimer)
    clearTimeout(slideTimer)
    clearTimeout(springTimer)
    clearMotion()
    cancelTouch()
  }

  async function springBack() {
    if (reducedMotion() || (!dragX && !dragY)) {
      clearMotion()
      return
    }
    const version = motionVersion
    settling = true
    await tick()
    await paint()
    if (version !== motionVersion) return
    dragX = 0
    dragY = 0
    clearTimeout(springTimer)
    springTimer = setTimeout(() => {
      if (version !== motionVersion) return
      clearMotion()
    }, 280)
  }

  function finishGo(index: number, version: number) {
    if (version !== motionVersion) return
    if (!view.go(index) || version !== motionVersion) {
      if (version === motionVersion) clearMotion()
      return
    }
    holdFrame(index)
  }

  // sign -1 sends the current page toward the negative edge: the next page comes in from the positive side.
  async function glide(index: number, axis: 'x' | 'y', sign: -1 | 1, version: number) {
    const distance = sign * (axis === 'x' ? view.width : view.height)
    const current = axis === 'x' ? dragX : dragY
    if (reducedMotion() || Math.abs(current - distance) < 2) {
      finishGo(index, version)
      return
    }
    settling = true
    await tick()
    await paint()
    if (version !== motionVersion) return
    if (axis === 'x') dragX = distance
    else dragY = distance
    clearTimeout(slideTimer)
    slideTimer = setTimeout(() => finishGo(index, version), 280)
  }

  async function dismissTo(version: number, gesture: 'drag' | 'wheel') {
    if (reducedMotion()) {
      clearMotion()
      view.close(gesture)
      return
    }
    dismissing = true
    dragAxis = 'x'
    side = null
    coverId = null
    dragY = 0
    settling = false
    const from = dragX
    await tick()
    await paint()
    if (version !== motionVersion) return
    settling = true
    await tick()
    await paint()
    if (version !== motionVersion) return
    // Keep going if the finger is already past the settle point. Pulling back looks like a mistake.
    dragX = Math.max(from, view.width * 0.65)
    clearTimeout(dismissTimer)
    dismissTimer = setTimeout(() => {
      if (version !== motionVersion) return
      view.close(gesture)
    }, 280)
  }

  // The new page is already current. Park the previous page beside it and slide both home.
  async function enterFrom(from: number, axis: 'x' | 'y', sign: -1 | 1) {
    const distance = -sign * (axis === 'x' ? view.width : view.height)
    if (!distance || reducedMotion() || isZoomed) return
    const version = motionVersion
    side = from
    sidePositive = sign > 0
    dismissing = false
    snap = null
    snapIds = null
    coverId = null
    dragAxis = axis
    dragX = axis === 'x' ? distance : 0
    dragY = axis === 'y' ? distance : 0
    settling = false
    await tick()
    await paint()
    if (version !== motionVersion) return
    settling = true
    await tick()
    await paint()
    if (version !== motionVersion) return
    dragX = 0
    dragY = 0
    clearTimeout(springTimer)
    springTimer = setTimeout(() => {
      if (version !== motionVersion) return
      clearMotion()
    }, 280)
  }

  function animateDismiss() {
    dismissTo(motionVersion, 'wheel')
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
    clearMotion()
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
    if (settling || dragAxis) interrupt()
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
    if (settling || !touchMoved) return
    if (!dragAxis) {
      dragAxis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y'
      coverId = null
      snap = view.neighbors()
      snapIds = remember(snap)
    }
    if (!snap || !snapIds) return
    if (dragAxis === 'x') {
      dragY = 0
      if (dx > 0 && snap.prevImage == null) dragX = dx
      else if (dx < 0 && snap.nextImage == null) dragX = dx * 0.3
      else dragX = dx
      dismissing = dragX > 0 && snap.prevImage == null
      const id = dragX < 0 ? snapIds.nextImage : snapIds.prevImage
      side = dismissing || dragX === 0 ? null : placed(id)
      sidePositive = dragX < 0
    } else {
      dragX = 0
      dismissing = false
      const missing = dy < 0 ? snap.nextPost == null : snap.prevPost == null
      dragY = missing ? dy * 0.3 : dy
      const id = dragY < 0 ? snapIds.nextPost : snapIds.prevPost
      side = dragY === 0 ? null : placed(id)
      sidePositive = dragY < 0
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
    if (swipeBlocked || isZoomed || !dragAxis || !snap || !snapIds) return
    const dx = touch.clientX - swipeX
    const dy = touch.clientY - swipeY
    const { passed, axis } = swipe(dx, dy, event.timeStamp - swipeAt, dragAxis)
    const version = motionVersion
    if (axis === 'x') {
      if (dragX > 0 && snap.prevImage == null) {
        if (passed) {
          view.markGesture()
          dismissTo(version, 'drag')
        } else springBack()
        return
      }
      const target = placed(dragX < 0 ? snapIds.nextImage : snapIds.prevImage)
      if (passed && target != null) {
        view.markGesture()
        glide(target, 'x', dragX < 0 ? -1 : 1, version)
      } else springBack()
      return
    }
    const target = placed(dragY < 0 ? snapIds.nextPost : snapIds.prevPost)
    if (passed && target != null) {
      view.markGesture()
      glide(target, 'y', dragY < 0 ? -1 : 1, version)
      return
    }
    // A post that arrives under the finger stays put. The next downward gesture can open it.
    if (passed && snapIds && (dragY < 0 ? snapIds.nextPost : snapIds.prevPost) == null &&
      view.liveStep('y', dragY < 0 ? 1 : -1) == null) view.hitEdge(dragY < 0 ? 1 : -1)
    springBack()
  }

  const stageStyle = $derived(
    !isZoomed && dragAxis && (settling || dismissing || dragX !== 0 || dragY !== 0)
      ? `transform: translate3d(${dragX}px, ${dragY}px, 0) scale(${dragScale})`
      : ''
  )
  const sideShift = $derived.by(() => {
    if (side == null || !dragAxis) return ''
    const offset = sidePositive ? '100%' : '-100%'
    return dragAxis === 'y' ? `translate3d(0, ${offset}, 0)` : `translate3d(${offset}, 0, 0)`
  })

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
    get dismissing() { return dismissing },
    get moving() { return moving },
    get side() { return side },
    get covering() { return coverId != null },
    get sideShift() { return sideShift },
    get stageStyle() { return stageStyle },
    interrupt, resetTap, swipeStart, swipeMove, swipeEnd, cancelTouch, enterFrom, animateDismiss
  }
}
