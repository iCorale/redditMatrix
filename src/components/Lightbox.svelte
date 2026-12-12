<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import { on } from 'svelte/events'

  import Close from '~icons/mdi/close'
  import ChevronLeft from '~icons/mdi/chevron-left'
  import ChevronRight from '~icons/mdi/chevron-right'
  import Reddit from '~icons/mdi/reddit'
  import ShareVariant from '~icons/mdi/share-variant-outline'
  import LinkVariant from '~icons/mdi/link-variant'
  import MagnifyPlus from '~icons/mdi/magnify-plus-outline'
  import MagnifyMinus from '~icons/mdi/magnify-minus-outline'
  import VolumeOff from '~icons/mdi/volume-off'
  import VolumeHigh from '~icons/mdi/volume-high'
  import Fullscreen from '~icons/mdi/fullscreen'
  import ArrowUp from '~icons/mdi/arrow-up-bold-outline'
  import CommentOutline from '~icons/mdi/comment-outline'

  import { getRedgifsMedia, peekRedgifsMedia, redgifsSlug, sharpCover, type Post } from '@utils/api'
  import { reducedMotion } from '@utils/motion'
  import { releaseImage } from '@utils/actions'
  import { readPreference, writePreference } from '@utils/preferences'
  import VideoPlayer from './VideoPlayer.svelte'
  import { viewerEdge, type PagePhase, type RequestKind } from '@utils/feed/paging'
  import { createWheel } from '@utils/viewer/wheel'
  import { viewerShortcut } from '@utils/viewer/keyboard'
  import { beginZoom, isDoubleTap, swipe, touchPair } from '@utils/viewer/gestures'
  import { lockViewer } from '@utils/viewer/modal'
  import { DETAIL_ZOOM_FACTOR, zoomLevels, zoomAxis } from '@utils/viewer/zoom'
  import { galleryAt, compact, ago } from '@utils/viewer/caption'
  import { videoSource } from '@utils/videoSource'
  import { drawOverview, intrinsicWidth, intrinsicHeight, type PhotoSurface } from '@utils/photo/browser'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { watchPhoto, retryPhoto, photoDisplayError } from '@utils/photo/photos'
  import PhotoDetail from './PhotoDetail.svelte'
  import { showToast } from '@store/toast'

  interface Props {
    posts: Post[]
    currentIndex: number
    onindexchange: (index: number) => void
    phase: PagePhase
    busy: RequestKind
    onedge: () => void
    onclose: (request: { gesture?: 'wheel' | 'drag' }) => void
  }

  let {
    posts, currentIndex, onindexchange,
    phase, busy, onedge, onclose
  }: Props = $props()

  const done = $derived(phase === 'ended')
  const edge = $derived(viewerEdge(phase, busy, currentIndex, posts.length))
  const atEnd = $derived(edge !== 'away')
  const current = $derived(posts[currentIndex])
  let player = $state.raw<ReturnType<typeof VideoPlayer>>()
  const draggingTimeline = $derived(player?.status.dragging ?? false)
  const videoError = $derived(player?.status.failed ?? false)
  const url = $derived(current?.fullUrl ?? current?.url ?? '')
  const title = $derived(current?.title ?? '')
  // Appending posts during a drag must not reset the active video.
  const embedUrl = $derived(current?.embedUrl ?? '')
  const videoPostId = $derived(embedUrl ? current?.id : null)
  const directVideo = $derived(videoPostId ? videoSource(embedUrl) : null)
  const photoStore = $derived(watchPhoto(embedUrl ? '' : url, PHOTO_PRIORITY.lightbox))
  const photo = $derived($photoStore)
  const large = $derived(photo?.kind === 'large' || photo?.kind === 'browser' ? photo : undefined)
  let detailView = $state.raw<ReturnType<typeof PhotoDetail>>()
  let detailFailed = $state(false)
  let pageVisible = $state(!document.hidden)
  let photoBox = $state.raw<HTMLDivElement>()
  const shareUrl = $derived(embedUrl ? embedUrl.replace('/ifr/', '/watch/') : url)
  const postUrl = $derived(current ? `https://www.reddit.com${current.permalink || `/comments/${current.postName.replace(/^t3_/, '')}/`}` : '')
  const gallery = $derived(galleryAt(posts, currentIndex))
  let playback = $state<'loading' | 'video' | 'iframe'>('loading')
  let playbackSlug = ''
  let videoUrl = $state('')
  let posterUrl = $state('')
  const SOUND_KEY = 'redditMatrix:sound'
  const SWIPED_KEY = 'redditMatrix:lightbox:swiped'
  const KEYS_HINT_KEY = 'redditMatrix:hint:lightbox-keys'

  function readFlag(key: string) {
    return readPreference(key) === '1'
  }

  function writeFlag(key: string, on: boolean) {
    writePreference(key, on ? '1' : '0')
  }

  let soundOn = $state(readFlag(SOUND_KEY))
  /** After the first swipe the touch arrows give way to the gesture. */
  let swipedOnce = $state(readFlag(SWIPED_KEY))

  // ── Share / copy ──────────────────────────────────────────────────────────
  async function copyLink() {
    if (!shareUrl) return
    try {
      await navigator.clipboard.writeText(shareUrl)
      showToast('已复制链接')
    } catch {
      showToast('复制失败，浏览器没有允许访问剪贴板')
    }
  }

  async function share() {
    if (!shareUrl) return
    if (canShare) {
      try {
        await navigator.share({ title, url: shareUrl })
        return
      } catch (err) {
        if ((err as DOMException)?.name === 'AbortError') return
      }
    }
    copyLink()
  }

  function openPost() {
    if (postUrl) window.open(postUrl, '_blank', 'noopener,noreferrer')
  }

  // ── Edge hints ────────────────────────────────────────────────────────────
  let hint = $state('')
  let edgeHint = $state(false)
  let hintTimer: ReturnType<typeof setTimeout> | undefined

  function flashHint(text: string, ms = 1400, edge = false) {
    edgeHint = edge
    hint = text
    clearTimeout(hintTimer)
    hintTimer = setTimeout(() => {
      hint = ''
    }, ms)
  }

  /** The user pushed past either end. Past the last one it asks the parent for more. */
  function hitEdge(dir: -1 | 1) {
    if (dir < 0) {
      flashHint('已经是第一张')
      return
    }
    if (busy) return
    showEdgeNotice(edgeNotice)
    if (!done) onedge()
  }

  function syncPlayback(slug: string) {
    const known = peekRedgifsMedia(slug)
    const still = known?.poster || sharpCover(url)
    if (known?.video) {
      posterUrl = still
      videoUrl = known.video
      playback = 'video'
      return
    }
    if (known) {
      posterUrl = still
      videoUrl = ''
      playback = 'iframe'
      return
    }
    posterUrl = sharpCover(url)
    videoUrl = ''
    playback = 'loading'
    const requested = slug
    getRedgifsMedia(requested).then((result) => {
      if (redgifsSlug(posts[currentIndex]?.embedUrl || '') !== requested) return
      const post = posts[currentIndex]
      const fallback = sharpCover(post?.fullUrl ?? post?.url ?? '')
      if (result && result.video) {
        posterUrl = result.poster || fallback
        videoUrl = result.video
        playback = 'video'
      } else {
        if (result && result.poster) posterUrl = result.poster
        videoUrl = ''
        playback = 'iframe'
      }
    })
  }

  // ── Touch: the picture follows the finger ────────────────────────────────
  // Clips are never moved or faded: on iPhone a transformed video goes black.
  const followable = $derived(!embedUrl)
  let swipeX = 0
  let swipeY = 0
  let swipeAt = 0
  let swipeBlocked = false
  let ignoreClickUntil = 0
  let dragX = $state(0)
  let dragY = $state(0)
  let dragAxis = $state<'x' | 'y' | null>(null)
  let settling = $state(false)
  let touchMoved = false
  let tapBlocked = false
  let tapTimer: ReturnType<typeof setTimeout> | undefined
  let dismissTimer: ReturnType<typeof setTimeout> | undefined
  let lastTap = { at: 0, x: 0, y: 0 }
  let viewW = $state(0)
  let viewH = $state(0)

  const dragScale = $derived(dragAxis === 'y' ? Math.max(0.72, 1 - Math.abs(dragY) / (viewH * 1.6 || 1)) : 1)
  export function isRevealingGrid() {
    return followable && dragAxis === 'y' && dragY !== 0
  }
  const fade = $derived(dragAxis === 'y' ? Math.max(0, 1 - Math.abs(dragY) / (viewH * 0.55 || 1)) : 1)

  function wait(ms: number) {
    return new Promise<void>((resolve) => setTimeout(resolve, ms))
  }

  function frame() {
    return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }

  function springBack() {
    if (reducedMotion()) {
      dragX = dragY = 0
      dragAxis = null
      return
    }
    settling = true
    dragX = 0
    dragY = 0
    setTimeout(() => {
      settling = false
      dragAxis = null
    }, 280)
  }

  async function slideTo(index: number, dir: -1 | 1) {
    if (!followable || reducedMotion()) {
      dragAxis = null
      dragX = dragY = 0
      go(index)
      return
    }
    settling = true
    dragAxis = 'x'
    dragX = dir * (viewW + 48)
    await wait(190)
    // Back can destroy the overlay mid-swipe.
    if (!overlayEl?.isConnected) return
    settling = false
    go(index)
    dragX = -dir * viewW * 0.22
    await tick()
    await frame()
    settling = true
    dragX = 0
    await wait(280)
    settling = false
    dragAxis = null
  }

  function dismiss(dir: number) {
    if (!followable || reducedMotion()) {
      dragAxis = null
      dragX = dragY = 0
      close()
      return
    }
    settling = true
    dragAxis = 'y'
    dragY = (dir || -1) * viewH * 0.6
    dismissTimer = setTimeout(() => close('drag'), 170)
  }

  // ── Pinch ─────────────────────────────────────────────────────────────────
  let pinching = $state(false)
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
    swipeBlocked = true
    tapBlocked = true
    dragX = 0
    dragY = 0
    dragAxis = null
    gesture = beginZoom(large && photoBox ? photoBox : imgEl, imgEl.getBoundingClientRect(), mid, distance)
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
    if (!img || !gesture) return
    const { width, fracX, fracY, mid } = gesture.position()
    gesture = undefined
    markGesture()
    if (width <= fittedWidth * 1.08) {
      img.style.transition = reducedMotion() ? 'none' : 'transform 0.26s var(--ease-out)'
      img.style.transform = ''
      if (isZoomed) zoomOut()
      setTimeout(() => {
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
      if (embedUrl) return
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
      chromeHidden = !chromeHidden
    }, 320)
  }

  function swipeStart(event: TouchEvent) {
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
    const control = target instanceof Element && !!target.closest('button, a, .scrub')
    swipeBlocked = isZoomed || control
    tapBlocked = control || (target instanceof Element && !!target.closest('.player, .embed-frame'))
    const secondTap =
      !embedUrl && imgLoaded && !tapBlocked &&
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
      const edge = (dx > 0 && currentIndex === 0) || (dx < 0 && currentIndex >= posts.length - 1)
      dragX = edge ? dx * 0.3 : dx
    } else {
      dragY = dy
    }
  }

  function cancelTouch() {
    gesture?.clear()
    gesture = undefined
    pinching = false
    tapZoom = null
    lastTap.at = 0
    clearTimeout(tapTimer)
    swipeBlocked = tapBlocked = true
    if (dragAxis && !settling) springBack()
  }

  const wheel = createWheel({ markGesture, next, prev, close })
  function markGesture() {
    ignoreClickUntil = performance.now() + 400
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
    if (!touchMoved && !tapBlocked && event.timeStamp - swipeAt < 350) {
      event.preventDefault()
      handleTap(touch.clientX, touch.clientY, event.timeStamp)
      return
    }
    if (swipeBlocked || isZoomed) return
    const dx = touch.clientX - swipeX
    const dy = touch.clientY - swipeY
    const { passed, axis } = swipe(dx, dy, event.timeStamp - swipeAt, dragAxis)
    if (axis === 'x') {
      const target = dx < 0 ? currentIndex + 1 : currentIndex - 1
      if (passed && target >= 0 && target < posts.length) {
        markGesture()
        if (!swipedOnce) {
          swipedOnce = true
          writeFlag(SWIPED_KEY, true)
        }
        slideTo(target, dx < 0 ? -1 : 1)
        return
      }
      if (passed) hitEdge(dx < 0 ? 1 : -1)
      if (dragX) springBack()
      return
    }
    if (passed) {
      markGesture()
      dismiss(Math.sign(dy))
    } else if (dragY) springBack()
  }

  function swallowClick(event: MouseEvent) {
    if (performance.now() >= ignoreClickUntil || event.detail === 0) return
    ignoreClickUntil = 0
    event.preventDefault()
    event.stopPropagation()
  }

  $effect.pre(() => {
    const slug = embedUrl && !directVideo ? redgifsSlug(embedUrl) : ''
    if (directVideo) {
      playbackSlug = ''
      posterUrl = url
      videoUrl = directVideo
      playback = 'video'
    } else if (!embedUrl) {
      playbackSlug = ''
      playback = 'loading'
    } else if (slug !== playbackSlug) {
      playbackSlug = slug
      syncPlayback(slug)
    }
  })

  function smallImage(width = 0, height = 0) {
    return width > 0 && height > 0 && width * height <= 2_000_000
  }

  // Keep the blurred backdrop for small photos. A large one would need an
  // extra full-screen filter surface while the user is zooming.
  let smallPhoto = $state(false)
  const backdrop = $derived(directVideo ? '' : embedUrl ? posterUrl || sharpCover(url) : smallPhoto && photo?.kind === 'native' ? photo.src : '')

  function go(index: number) {
    clearTimeout(tapTimer)
    lastTap.at = 0
    if (!finePointer && posts[index]?.embedUrl) chromeHidden = false
    imgLoaded = false
    detailFailed = false
    smallPhoto = false
    zoomWidth = 0
    clearZoomBox()
    onindexchange(index)
  }

  // ── Zoom (Reddit-style: natural resolution + scroll clamp) ────────────────
  // iPhone and iPad tabs are killed far sooner than desktop ones.
  const ZOOM_DEVICE_PIXELS = navigator.maxTouchPoints > 0 ? 32_000_000 : 64_000_000
  let imgLoaded = $state(false)
  let zoomWidth = $state(0)
  let pixelRatio = $state(1)
  let scrollContainer = $state.raw<HTMLDivElement>()
  let imgEl = $state.raw<PhotoSurface>()
  const sourceWidth = $derived(imgLoaded ? large?.width ?? intrinsicWidth(imgEl) : 0)
  const sourceHeight = $derived(imgLoaded ? large?.height ?? intrinsicHeight(imgEl) : 0)
  const {
    fittedWidth, nativeWidth, isZoomed, originalSize, zoomReturnsToFit,
    canStepZoom, nextZoomWidth, zoomTitle, maxWidth
  } = $derived(zoomLevels(
    sourceWidth, sourceHeight, viewW, viewH, pixelRatio, zoomWidth, imgLoaded, !!large, ZOOM_DEVICE_PIXELS
  ))

  const stageStyle = $derived(
    followable && !isZoomed && (dragX || dragY)
      ? `transform: translate3d(${dragX}px, ${dragY}px, 0) scale(${dragScale})`
      : ''
  )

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
    void zoomAt((x - rect.left) / rect.width, (y - rect.top) / rect.height, x, y, width)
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
    detailFailed = false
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
    if (pan?.moved) markGesture()
    pan = null
    panning = false
  }
  function close(gesture?: 'wheel' | 'drag') {
    player?.pause()
    onclose({ gesture })
  }

  // ── Controls hide on a tap (touch) or after the mouse rests (desktop) ─────
  let chromeHidden = $state(false)
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const finePointer =
    typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  const canShare = !finePointer && typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  function wake(event?: MouseEvent) {
    if (!finePointer) return
    chromeHidden = false
    clearTimeout(idleTimer)
    const target = event?.target
    if (draggingTimeline || (target instanceof Element && target.closest('.scrub'))) return
    if (target instanceof Element && target.closest('button:not(.nav-zone), a, .caption')) return
    idleTimer = setTimeout(() => {
      chromeHidden = true
    }, 2800)
  }

  const chromeOff = $derived(chromeHidden || (dragAxis === 'y' && dragY !== 0))
  // A mouse gets whole side strips to click. Clips keep plain arrows so the strips never cover the scrub bar.
  const useZones = $derived(finePointer && !embedUrl)
  const arrowsHidden = $derived(!finePointer && swipedOnce)
  const atStart = $derived(currentIndex <= 0)
  const edgeNotice = $derived(isZoomed ? ''
    : edge === 'ended' ? '已经是最后一张'
    : edge === 'failed' ? '下一页未能载入，再向后翻重试'
    : edge === 'repeated' ? '本页没有新增图片，再向后翻继续'
    : '')
  // Show the outcome in the viewer, then uncover the picture again. A retry
  // or moving away clears the previous message as soon as its state changes.
  $effect(() => {
    const notice = edgeNotice
    untrack(() => showEdgeNotice(notice))
  })
  function showEdgeNotice(text: string) {
    if (text) flashHint(text, done ? 1600 : 3500, true)
    else if (edgeHint) {
      clearTimeout(hintTimer)
      hint = ''
      edgeHint = false
    }
  }
  const showCaption = $derived(!!current && !embedUrl)

  function prev() {
    if (currentIndex > 0) go(currentIndex - 1)
    else hitEdge(-1)
  }

  function next() {
    if (currentIndex < posts.length - 1) go(currentIndex + 1)
    else hitEdge(1)
  }

  let overlayEl: HTMLDivElement

  onMount(() => {
    const unlock = lockViewer(overlayEl)
    // These gestures must be able to cancel the browser's default scroll.
    const offMove = on(overlayEl, 'touchmove', swipeMove, { passive: false })
    const offWheel = on(overlayEl, 'wheel', e => wheel.handle(e, isZoomed, draggingTimeline), { passive: false })
    wake()
    if (!edgeNotice && finePointer && !embedUrl && !readFlag(KEYS_HINT_KEY)) {
      writeFlag(KEYS_HINT_KEY, true)
      flashHint('← → 或滚轮翻页 · Z 放大 · C 复制链接 · O 原帖 · Esc 关闭', 4200)
    }
    return () => {
      offMove()
      offWheel()
      unlock()
    }
  })

  onDestroy(() => {
    wheel.destroy()
    clearTimeout(tapTimer)
    clearTimeout(dismissTimer)
    clearTimeout(idleTimer)
    clearTimeout(hintTimer)
  })

  function handleKeydown(event: KeyboardEvent) {
    const action = viewerShortcut(event, { draggingTimeline, isZoomed, photo: !embedUrl, video: playback === 'video' })
    if (!action) return
    if (!draggingTimeline) wake()
    switch (action) {
      case 'cancel': player?.cancelDrag(); break
      case 'fit': zoomOut(); break
      case 'close': close(); break
      case 'zoom': toggleZoom(); break
      case 'copy': void copyLink(); break
      case 'post': openPost(); break
      case 'mute': player?.toggleSound(); break
      case 'fullscreen': player?.enterFullscreen(); break
      case 'play': player?.togglePlay(); break
      case 'prev': prev(); break
      case 'next': next(); break
    }
  }
</script>

<svelte:document onvisibilitychange={() => pageVisible = !document.hidden} />
<svelte:window
  bind:innerWidth={viewW}
  bind:innerHeight={viewH}
  bind:devicePixelRatio={pixelRatio}
  onkeydown={handleKeydown}
  onresize={resizeMedia}
/>

<div
  class="overlay"
  class:has-timeline={playback === 'video' && !videoError}
  class:chrome-off={chromeOff || draggingTimeline}
  class:idle={chromeHidden && finePointer}
  class:arrows-hidden={arrowsHidden}
  class:corner-arrows={!useZones && !arrowsHidden}
  role="dialog"
  aria-modal="true"
  aria-label={title || '查看图片'}
  tabindex="-1"
  bind:this={overlayEl}
  style={fade < 1 ? `background: rgb(0 0 0 / ${fade})` : ''}
  onclickcapture={swallowClick}
  onpointerdowncapture={() => { ignoreClickUntil = 0 }}
  ontouchstart={swipeStart}
  ontouchend={swipeEnd}
  ontouchcancel={cancelTouch}
  onmousemove={wake}
>

  <!-- Blurred background. A sibling of the video, so its fade never wraps the player. -->
  {#if backdrop}
    <img
      use:releaseImage
      class="blur-bg"
      src={backdrop}
      alt=""
      referrerpolicy="no-referrer"
      aria-hidden="true"
      style={fade < 1 ? `opacity: ${fade}` : ''}
    />
  {/if}

  <!-- Navigation arrows — hidden while zoomed -->
  {#if !isZoomed && useZones}
    <button class="nav-zone left chrome" class:end={atStart} onclick={prev} title="上一张" aria-label="上一张">
      <span class="nav-face"><ChevronLeft /></span>
    </button>
    {#if edge === 'loading'}
      <div class="nav-zone right loading" role="status" aria-label="正在加载更多">
        <span class="nav-face"><span class="btn-spinner"></span></span>
      </div>
    {:else}
      <button class="nav-zone right chrome" class:end={atEnd} onclick={next} title="下一张" aria-label="下一张">
        <span class="nav-face"><ChevronRight /></span>
      </button>
    {/if}
  {:else if !isZoomed}
    <button class="nav-btn left chrome" class:end={atStart} onclick={prev} title="上一张" aria-label="上一张">
      <ChevronLeft />
    </button>
    {#if edge === 'loading'}
      <button class="nav-btn right" disabled title="正在加载更多" aria-label="正在加载更多">
        <span class="btn-spinner"></span>
      </button>
    {:else}
      <button class="nav-btn right chrome" class:end={atEnd} onclick={next} title="下一张" aria-label="下一张">
        <ChevronRight />
      </button>
    {/if}
  {/if}

  <div class="top-actions chrome">
    {#if playback === 'video'}
      <button class="icon-btn" onclick={() => player?.toggleSound()} title={soundOn ? '静音 (M)' : '打开声音 (M)'} aria-label={soundOn ? '静音' : '打开声音'}>
        {#if soundOn}<VolumeHigh />{:else}<VolumeOff />{/if}
      </button>
      <button class="icon-btn" onclick={() => player?.enterFullscreen()} title="全屏 (F)" aria-label="全屏">
        <Fullscreen />
      </button>
    {:else if !embedUrl}
      <button class="icon-btn original-size" class:active={originalSize}
        disabled={!imgLoaded || (!isZoomed && originalSize)} aria-label="1:1 原始大小" aria-pressed={originalSize}
        title={originalSize ? isZoomed ? '返回适屏大小' : '适屏已是 1:1' : '1:1 原始大小'} onclick={() => toggleZoom(true)}>1:1</button>
      <button
        class="icon-btn zoom-btn"
        class:active={isZoomed && !originalSize}
        disabled={!canStepZoom}
        onclick={() => toggleZoom()}
        title={zoomTitle}
        aria-label={zoomReturnsToFit ? '返回适屏大小' : '放大'}
      >
        {#if zoomReturnsToFit}<MagnifyMinus />{:else}<MagnifyPlus />{/if}
      </button>
    {/if}
    {#if canShare}
      <button class="icon-btn" onclick={share} title="分享" aria-label="分享">
        <ShareVariant />
      </button>
    {:else}
      <button class="icon-btn" onclick={copyLink} title="复制链接 (C)" aria-label="复制链接">
        <LinkVariant />
      </button>
    {/if}
    <a href={postUrl} target="_blank" rel="noopener noreferrer"
       class="icon-btn" title="在 Reddit 打开原帖 (O)" aria-label="在 Reddit 打开原帖">
      <Reddit />
    </a>
  </div>
  <button class="icon-btn close-btn chrome" onclick={() => close()} title="关闭 (Esc)" aria-label="关闭">
    <Close />
  </button>

  {#if detailFailed}
    <div class="detail-error" role="status">细节加载失败
      <button type="button" onclick={() => { detailFailed = false; detailView?.retry() }}>重新加载细节</button>
    </div>
  {/if}

  {#if hint}
    <div class="hint" class:edge-notice={edgeHint} role="status">{hint}</div>
  {/if}

  <!-- Content -->
  <div
    class="img-wrap"
    role="presentation"
    class:zoomed={isZoomed}
    class:panning
    class:settling
    style={stageStyle}
    bind:this={scrollContainer}
    onscroll={onPanScroll}
    onclick={event => {
      if (event.target !== event.currentTarget) return
      if (isZoomed) zoomOut()
      else if (!embedUrl && finePointer) close()
    }}
    onpointerdown={panStart}
    onpointermove={panMove}
    onpointerup={panEnd}
    onpointercancel={panEnd}
  >
    {#if embedUrl && playback === 'video'}
      {#key current.id}
        <VideoPlayer bind:this={player} {soundOn}
          {videoUrl} {posterUrl} {current} {currentIndex} count={posts.length} {done}
          {finePointer} hidden={chromeOff}
          onsound={(enabled, source) => {
            soundOn = enabled
            if (source === 'user') writeFlag(SOUND_KEY, enabled)
          }}
          onbegin={() => clearTimeout(idleTimer)}
          onwake={() => wake()} onreveal={() => { chromeHidden = false; wake() }} />
      {/key}
    {:else if embedUrl && playback === 'iframe'}
      <iframe
        src={embedUrl}
        title={title}
        frameborder="0"
        allowfullscreen
        scrolling="no"
        allow="autoplay; fullscreen"
        sandbox="allow-scripts allow-same-origin"
        class="embed-frame"
      ></iframe>
    {:else if embedUrl}
      <div class="spinner"></div>
    {:else}
      {#if photo?.kind === 'error'}
        <div class="photo-error" role="status">
          <span>{photo.message}</span>
          <button type="button" onclick={() => retryPhoto(url)}>重新加载图片</button>
        </div>
      {:else}
        {#if !imgLoaded}<div class="spinner"></div>{/if}
        {#if photo}
          {#key current?.id}
            <div class="photo-box" class:regional={!!large} bind:this={photoBox}
              role="button" tabindex="0" aria-pressed={isZoomed} aria-label={title || '图片'}
              onkeydown={photoKeydown}
              onclick={event => {
                event.stopPropagation()
                if (isZoomed) zoomOut()
                else zoomIn(event)
              }}
              style:--fit-width={large ? Math.min(viewW, viewH * large.width / large.height) + 'px' : undefined}>
              {#if photo.kind === 'browser'}
                <canvas class="overview" data-photo data-region-photo aria-label={title || '图片'}
                  use:drawOverview={photo.overview} bind:this={imgEl}
                  class:visible={imgLoaded} class:fit={!isZoomed} onload={() => imgLoaded = true}
                  onerror={() => { if (photo?.kind === 'browser') photoDisplayError(url, photo.src) }}>{title}</canvas>
              {:else}
                <img
                  use:releaseImage
                  src={photo.src}
                  alt={title}
                  referrerpolicy="no-referrer"
                  data-photo
                  data-region-photo={large ? true : undefined}
                  class:visible={imgLoaded}
                  class:fit={!isZoomed}
                  bind:this={imgEl}
                  onerror={(e) => { if (e.currentTarget instanceof HTMLImageElement) photoDisplayError(url, e.currentTarget.src) }}
                  onload={() => {
                    imgLoaded = true
                    smallPhoto = !large && smallImage(intrinsicWidth(imgEl), intrinsicHeight(imgEl))
                  }}
                />
              {/if}
              {#if large && imgLoaded && imgEl && scrollContainer && pageVisible && (isZoomed || large.width * large.height <= 32_000_000)}
                <PhotoDetail bind:this={detailView} photo={large} image={imgEl} viewport={scrollContainer} onFailure={() => detailFailed = true} />
              {/if}
            </div>
          {/key}
        {/if}
      {/if}
    {/if}
  </div>

  {#if showCaption}
    <div class="caption chrome" class:zoomed={isZoomed}>
      <div class="text">
        {#if title}<p class="title">{title}</p>{/if}
        {#if gallery || current.author || current.score != null || current.comments != null || current.createdAt}
          <p class="meta">
            {#if gallery}<span class="album">图集 {gallery.at}/{gallery.count}</span>{/if}
            {#if current.author}<span>u/{current.author}</span>{/if}
            {#if current.score != null}<span class="stat"><ArrowUp />{compact(current.score)}</span>{/if}
            {#if current.comments != null}<span class="stat"><CommentOutline />{compact(current.comments)}</span>{/if}
            {#if current.createdAt}<span>{ago(current.createdAt)}</span>{/if}
          </p>
        {/if}
      </div>
      {#if posts.length > 1}
        <span class="counter">{currentIndex + 1} / {posts.length}{done ? '' : '+'}</span>
      {/if}
    </div>
  {/if}
</div>

<style lang="scss">
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 1000;
    background: #000;
    display: flex;
    align-items: center;
    justify-content: center;
    cursor: default;
    touch-action: none;
    overscroll-behavior: none;
    outline: none;
    /* 视频在这一层里面。给它做淡入或位移，iPhone 上画面会黑。 */
  }

  /* ── Blurred background (behind everything) ── */
  .blur-bg {
    position: absolute;
    inset: -40px;   // slightly oversized to hide blur-edge artifacts
    width: calc(100% + 80px);
    height: calc(100% + 80px);
    object-fit: cover;
    object-position: center;
    filter: blur(32px) brightness(0.42) saturate(1.7);
    pointer-events: none;
    user-select: none;
    -webkit-user-drag: none;
    animation: enter 0.18s ease;
  }

  .photo-box { display: flex; flex: none; }
  .img-wrap .photo-box.regional {
    display: grid;
    position: relative;
    flex: none;
    img.fit, canvas.overview.fit { width: var(--fit-width); }
  }
  .photo-error, .detail-error {
    color: #fff;
    text-align: center;
    z-index: 5;
  }
  .photo-error button, .detail-error button { min-height: 44px; color: inherit; padding: 0.5rem 0.8rem; background: none; border: 0; cursor: pointer; }
  .detail-error { position: absolute; bottom: 12%; background: #222; padding: 0.5rem; border-radius: 0.5rem; }

  /* ── Scroll / content container ── */
  .img-wrap {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: hidden;
    cursor: default;
    overscroll-behavior: none;

    &.settling {
      transition: transform 0.28s var(--ease-out);
    }

    // Zoomed: allow native scroll. Use flex-start so scroll coords begin at 0
    // (justify-content:center with overflow clips the start of the scroll range).
    // JS adds margin to the img to centre it when it's smaller than the viewport.
    &.zoomed {
      overflow: auto;
      align-items: flex-start;
      justify-content: flex-start;
      cursor: default;
      touch-action: pan-x pan-y;
    }

    /* ── Main image ── */
    img, canvas.overview {
      display: block;
      flex: none;
      opacity: 0;
      transition: opacity 0.2s;
      animation: scaleIn 0.15s ease;
      user-select: none;
      -webkit-user-drag: none;

      &.visible { opacity: 1; }

      // Normal: fit the viewport, zoom-in cursor
      &.fit {
        max-width: 100vw;
        max-height: 100vh;
        width: auto;
        height: auto;
        object-fit: contain;
        cursor: zoom-in;
        // Reset any inline margin set by zoomIn
        margin: 0 !important;
      }

      // Zoomed: natural resolution, scroll or drag to pan
      &:not(.fit) {
        max-width: none;
        max-height: none;
        width: auto;
        height: auto;
        cursor: grab;
      }
    }

    &.panning img:not(.fit) {
      cursor: grabbing;
    }

    .embed-frame {
      width: 100vw;
      height: 100vh;
      border: none;
      background: #000;
      cursor: default;
      flex-shrink: 0;
    }
  }

  @keyframes scaleIn {
    from { transform: scale(0.97); }
    to   { transform: scale(1); }
  }

  /* ── Spinner ── */
  .spinner {
    position: absolute;
    width: 2rem;
    height: 2rem;
    border: 2px solid rgba(255,255,255,0.2);
    border-top-color: #fff;
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  /* ── Navigation arrows ── */
  /* Dark glass reads on bright skies and snow as well as on night shots. */
  .overlay {
    --lb-glass: rgb(14 14 16 / 0.46);
    --lb-glass-hover: rgb(44 44 48 / 0.66);
    --lb-line: rgb(255 255 255 / 0.16);
    --lb-btn: 2.5rem;
  }

  @media (pointer: coarse) {
    .overlay { --lb-btn: 2.75rem; }
  }

  .nav-btn,
  .nav-face {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 3rem;
    height: 3rem;
    box-sizing: border-box;
    border: 1px solid var(--lb-line);
    border-radius: 50%;
    background: var(--lb-glass);
    backdrop-filter: blur(12px) saturate(1.5);
    -webkit-backdrop-filter: blur(12px) saturate(1.5);
    color: #fff;
    font-size: 1.6rem;
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
  }

  .nav-btn {
    position: fixed;
    top: 50%;
    transform: translateY(-50%);
    z-index: 10;
    cursor: pointer;
    transition: opacity 0.2s, background 0.15s, transform 0.15s;
    animation: enter 0.18s ease;

    &.left  { left:  0.75rem; }
    &.right { right: 0.75rem; }
    &:hover { background: var(--lb-glass-hover); }
    &:active { transform: translateY(-50%) scale(0.92); }
    &:disabled { cursor: default; }
    &:disabled:hover { background: var(--lb-glass); }
    &.end { opacity: 0.35; }
  }

  @media (max-width: 720px) {
    .nav-btn {
      top: auto;
      bottom: calc(0.9rem + env(safe-area-inset-bottom));
      transform: none;
      &.left  { left:  0.6rem; }
      &.right { right: 0.6rem; }
      &:active { transform: scale(0.92); }
    }
  }

  .overlay.arrows-hidden .nav-btn.chrome { display: none; }
  .has-timeline .nav-btn {
    top: 50%;
    bottom: auto;
    transform: translateY(-50%);
    &:active { transform: translateY(-50%) scale(0.92); }
  }
  .has-timeline.chrome-off .hint:not(.edge-notice) { display: none; }

  /* Mouse: each side strip turns the page; the arrow brightens under the pointer. */
  .nav-zone {
    position: fixed;
    top: calc(4.25rem + env(safe-area-inset-top));
    bottom: 6.5rem;
    z-index: 9;
    width: clamp(4.5rem, 14vw, 9rem);
    display: flex;
    align-items: center;
    padding: 0 0.75rem;
    border: none;
    background: none;
    cursor: pointer;
    transition: opacity 0.25s;
    animation: enter 0.18s ease;

    &.left  { left: 0;  justify-content: flex-start; }
    &.right { right: 0; justify-content: flex-end; }

    .nav-face {
      opacity: 0.55;
      transition: opacity 0.2s, transform 0.2s var(--ease-out), background 0.15s;
    }
    &:hover .nav-face,
    &:focus-visible .nav-face {
      opacity: 1;
      background: var(--lb-glass-hover);
    }
    &.left:hover .nav-face  { transform: translateX(-2px); }
    &.right:hover .nav-face { transform: translateX(2px); }
    &:active .nav-face { transform: scale(0.92); }

    &.end { cursor: default; }
    &.end .nav-face,
    &.end:hover .nav-face { opacity: 0.25; transform: none; background: var(--lb-glass); }

    &.loading { cursor: default; }
    &.loading .nav-face { opacity: 1; }
  }

  .btn-spinner {
    display: block;
    width: 1rem;
    height: 1rem;
    border: 2px solid rgba(255,255,255,0.25);
    border-top-color: var(--accent-color);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  /* ── Top buttons: actions on the right, close beside them (left on touch) ── */
  /* Actions share one capsule; close stands apart at the capsule's height. */
  .top-actions {
    position: fixed;
    top: calc(0.6rem + env(safe-area-inset-top));
    right: calc(0.6rem + var(--lb-btn) + 0.35rem + 2px + 0.5rem);
    z-index: 10;
    display: flex;
    gap: 0.1rem;
    padding: 0.175rem;
    border: 1px solid var(--lb-line);
    border-radius: 999px;
    background: var(--lb-glass);
    backdrop-filter: blur(12px) saturate(1.5);
    -webkit-backdrop-filter: blur(12px) saturate(1.5);
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
    transition: opacity 0.25s;
    animation: enter 0.18s ease;

    .icon-btn {
      border-color: transparent;
      background: transparent;
      box-shadow: none;
      backdrop-filter: none;
      -webkit-backdrop-filter: none;
      @media (hover: hover) and (pointer: fine) {
        &:hover:not(:disabled, .active) { background: rgb(255 255 255 / 0.14); }
      }
      &.active { background: var(--accent-gradient); }
    }
    .original-size { font: 600 0.85rem/1 var(--font-sans); font-variant-numeric: tabular-nums; }
  }

  .icon-btn.close-btn {
    position: fixed;
    top: calc(0.6rem + env(safe-area-inset-top));
    right: 0.6rem;
    z-index: 10;
    width: calc(var(--lb-btn) + 0.35rem + 2px);
    height: calc(var(--lb-btn) + 0.35rem + 2px);
    animation: enter 0.18s ease;
  }

  @media (pointer: coarse) {
    .top-actions { right: 0.6rem; }
    .icon-btn.close-btn { right: auto; left: 0.6rem; }
  }

  .overlay.idle,
  .overlay.idle :global(*) {
    cursor: none !important;
  }

  .hint {
    position: fixed;
    top: calc(4rem + env(safe-area-inset-top));
    left: 50%;
    z-index: 11;
    max-width: calc(100vw - 2rem);
    transform: translateX(-50%);
    padding: 0.5rem 1rem;
    border-radius: 999px;
    background: rgb(20 20 22 / 0.72);
    backdrop-filter: blur(14px) saturate(1.6);
    -webkit-backdrop-filter: blur(14px) saturate(1.6);
    border: 1px solid rgb(255 255 255 / 0.1);
    color: #fff;
    font-size: 0.82rem;
    font-weight: 600;
    text-align: center;
    pointer-events: none;
    animation: hintIn 0.22s var(--ease-out);
  }

  @keyframes hintIn {
    from { opacity: 0; transform: translate(-50%, -6px); }
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--lb-btn);
    height: var(--lb-btn);
    box-sizing: border-box;
    border: 1px solid var(--lb-line);
    border-radius: 50%;
    background: var(--lb-glass);
    backdrop-filter: blur(12px) saturate(1.5);
    -webkit-backdrop-filter: blur(12px) saturate(1.5);
    box-shadow: 0 4px 16px rgb(0 0 0 / 0.25);
    color: #fff;
    font-size: 1.15rem;
    cursor: pointer;
    transition: opacity 0.15s, background 0.15s;
    text-decoration: none;

    &.close-btn:hover { background: var(--lb-glass-hover); }
    &:disabled { opacity: 0.35; cursor: default; }
    &.active { background: var(--accent-gradient); color: var(--on-accent); }
  }

  @media (pointer: coarse) {
    .icon-btn { font-size: 1.25rem; }
  }

  /* Tap (touch) or a resting mouse (desktop) hides everything but the picture. */
  .overlay.chrome-off .chrome {
    opacity: 0;
    pointer-events: none;
  }

  /* ── Caption ── */
  .caption {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 9;
    display: flex;
    align-items: flex-end;
    gap: 1rem;
    padding: 3rem 1.25rem calc(1rem + env(safe-area-inset-bottom));
    background: linear-gradient(to top, rgb(0 0 0 / 0.7), rgb(0 0 0 / 0.3) 60%, transparent);
    color: #fff;
    pointer-events: none;
    transition: opacity 0.25s;
    animation: enter 0.18s ease;
    &.zoomed {
      opacity: 0;
    }
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .meta {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    font-size: 0.75rem;
    font-weight: 500;
    color: rgb(255 255 255 / 0.68);
    font-variant-numeric: tabular-nums;
    .stat {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      :global(svg) { font-size: 0.85rem; }
    }
    .album {
      padding: 0.1rem 0.5rem;
      border-radius: 999px;
      background: var(--accent-gradient);
      color: var(--on-accent);
      font-weight: 700;
    }
  }
  .title {
    margin: 0;
    max-width: 48rem;
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1.45;
    text-shadow: 0 1px 3px rgb(0 0 0 / 0.5);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .counter {
    flex: none;
    margin-left: auto;
    font-size: 0.78rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: rgba(255,255,255,0.65);
    letter-spacing: 0.04em;
  }
  @media (max-width: 720px) {
    .overlay.corner-arrows .caption {
      padding-left: 4.25rem;
      padding-right: 4.25rem;
    }
    .caption {
      flex-direction: column;
      align-items: center;
      gap: 0.35rem;
      text-align: center;
    }
    .text {
      align-items: center;
      width: 100%;
    }
    .meta {
      justify-content: center;
    }
    .counter {
      margin: 0;
    }
  }

  @keyframes enter {
    from { opacity: 0; }
  }
</style>
