<script lang="ts">
  import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte'
  const dispatch = createEventDispatcher()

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
  import { watchSeekFrame } from '@utils/seekFrame'
  import { videoSource } from '@utils/videoSource'
  import VideoTimeline from './VideoTimeline.svelte'
  import { drawOverview, intrinsicWidth, intrinsicHeight, type PhotoSurface } from '@utils/photo/browser'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { watchPhoto, retryPhoto, photoDisplayError } from '@utils/photo/photos'
  import PhotoDetail from './PhotoDetail.svelte'
  import { showToast } from '@store/toast'

  export let posts: Post[] = []
  export let currentIndex: number = 0
  export let revealingGrid = false
  /** True while the parent is fetching the next batch in the background */
  export let loadingMore: boolean = false
  /** The listing has no more posts. */
  export let done: boolean = false
  export let failed = false
  export let repeated = false

  $: current   = posts[currentIndex]
  let draggingTimeline = false
  let timeline: VideoTimeline
  let videoError = false
  $: url       = current?.fullUrl ?? current?.url ?? ''
  $: title     = current?.title ?? ''
  // Appending posts during a drag must not reset the active video.
  $: embedUrl = current?.embedUrl ?? ''
  $: videoPostId = embedUrl ? current?.id : null
  $: directVideo = videoPostId ? videoSource(embedUrl) : null
  $: photoStore = watchPhoto(embedUrl ? '' : url, PHOTO_PRIORITY.lightbox)
  $: photo = $photoStore
  $: large = photo?.kind === 'large' || photo?.kind === 'browser' ? photo : undefined
  let detailView: PhotoDetail
  let detailFailed = false
  let pageVisible = !document.hidden
  let photoBox: HTMLDivElement
  $: shareUrl  = embedUrl ? embedUrl.replace('/ifr/', '/watch/') : url
  $: postUrl   = current ? `https://www.reddit.com${current.permalink || `/comments/${current.postName.replace(/^t3_/, '')}/`}` : ''
  $: gallery   = galleryAt(posts, currentIndex)
  let playback: 'loading' | 'video' | 'iframe' = 'loading'
  let playbackSlug = ''
  let videoUrl = ''
  let posterUrl = ''
  let videoEl: HTMLVideoElement | undefined
  let followTarget: number | null = null
  let followIssued = -1
  let scrubFrom = 0
  let resumeAfterSeek = false
  let seekAttempts = 0
  // Playing a looping clip from its exact end restarts it at the first frame.
  const END_GAP = 0.1

  const SOUND_KEY = 'redditMatrix:sound'
  const SWIPED_KEY = 'redditMatrix:lightbox:swiped'
  const KEYS_HINT_KEY = 'redditMatrix:hint:lightbox-keys'

  function readFlag(key: string) {
    return readPreference(key) === '1'
  }

  function writeFlag(key: string, on: boolean) {
    writePreference(key, on ? '1' : '0')
  }

  let soundOn = readFlag(SOUND_KEY)
  /** After the first swipe the touch arrows give way to the gesture. */
  let swipedOnce = readFlag(SWIPED_KEY)

  /** Position inside a gallery post, which the listing splits into neighbours. */
  function galleryAt(list: Post[], index: number) {
    const name = list[index]?.postName
    if (!name) return null
    let start = index
    let end = index
    while (start > 0 && list[start - 1].postName === name) start--
    while (end < list.length - 1 && list[end + 1].postName === name) end++
    return end > start ? { at: index - start + 1, count: end - start + 1 } : null
  }

  function compact(n: number) {
    if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
    return String(n)
  }

  function ago(ms: number) {
    const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60000))
    if (minutes < 1) return '刚刚'
    if (minutes < 60) return `${minutes} 分钟前`
    const hours = Math.floor(minutes / 60)
    if (hours < 24) return `${hours} 小时前`
    const days = Math.floor(hours / 24)
    if (days < 30) return `${days} 天前`
    if (days < 365) return `${Math.floor(days / 30)} 个月前`
    return `${Math.floor(days / 365)} 年前`
  }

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
  let hint = ''
  let edgeHint = false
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
    if (loadingMore) return
    showEdgeNotice(edgeNotice)
    if (!done) dispatch('edge')
  }

  let swipeX = 0
  let swipeY = 0
  let swipeAt = 0
  let swipeBlocked = false
  let ignoreClickUntil = 0
  let wheelDx = 0
  let wheelDy = 0
  let wheelReady = true
  let wheelTimer: ReturnType<typeof setTimeout> | undefined
  let wheelPeak = 0
  let wheelTrough = Infinity
  let wheelFalling = false
  let wheelKind: 'mouse' | 'pad' | null = null
  let mouseStepAt = -Infinity
  let paused = true
  let started = false
  let currentTime = 0
  let duration = 0
  let resumeOnRelease = false
  let seekTarget: number | null = null
  let seekDelayed = false
  let cancelSeekWatch: (() => void) | undefined
  $: timelineActive = draggingTimeline || seekTarget !== null
  $: displayTime = seekTarget ?? currentTime

  function syncPlayback(slug: string) {
    started = false
    currentTime = 0
    duration = 0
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

  function applySound(node: HTMLVideoElement) {
    const muted = !soundOn
    node.defaultMuted = muted
    node.muted = muted
    if (muted) node.setAttribute('muted', '')
    else node.removeAttribute('muted')
  }

  function toggleSound() {
    soundOn = !soundOn
    writeFlag(SOUND_KEY, soundOn)
    if (!videoEl) return
    applySound(videoEl)
    if (!videoEl.paused) videoEl.play().catch(() => {})
  }

  /** Without a recent tap the browser refuses sound; play muted rather than not at all. */
  function start(node: HTMLVideoElement) {
    node.play().catch((err) => {
      if ((err as DOMException)?.name !== 'NotAllowedError' || node.muted) return
      soundOn = false
      applySound(node)
      node.play().catch(() => {})
    })
  }

  function togglePlay() {
    const video = videoEl
    if (!video) return
    // Play now would start from whatever seek is still decoding.
    if (seekTarget !== null) {
      resumeAfterSeek = !resumeAfterSeek
      return
    }
    if (video.paused) {
      video.play().catch(() => {})
    } else {
      video.pause()
    }
  }

  function onPlay() { paused = false; started = true }
  function onPause() { paused = true }

  function onTime() {
    const video = videoEl
    if (!video) return
    currentTime = video.currentTime
    if (isFinite(video.duration)) duration = video.duration
  }

  function clearSeekFeedback() {
    cancelSeekWatch?.()
    cancelSeekWatch = undefined
    seekTarget = null
    seekDelayed = false
  }

  function mediaTime(seconds: number) {
    const video = videoEl
    const duration = video?.duration ?? 0
    const safe = Math.max(0, seconds)
    // A paused loop can sit on the last frame. Starting playback there wraps to 0.
    if (!video?.loop || video.paused || !(duration > END_GAP)) return safe
    return Math.min(safe, duration - END_GAP)
  }

  function atMediaTime(video: HTMLVideoElement, time: number) {
    return !video.seeking && Math.abs(video.currentTime - time) < 0.08
  }

  function armSeek(video: HTMLVideoElement, time: number) {
    if (videoEl !== video) return
    seekTarget = time
    // One committed seek. Leave an in-flight seek alone when it is already this time.
    if (!(video.seeking && Math.abs(video.currentTime - time) < 0.08)) video.currentTime = time
    cancelSeekWatch?.()
    cancelSeekWatch = watchSeekFrame(video, time, () => { seekDelayed = true }, () => {
      if (videoEl !== video) return
      cancelSeekWatch = undefined
      if (!atMediaTime(video, time) && seekAttempts < 2 && !video.seeking) {
        seekAttempts += 1
        armSeek(video, time)
        return
      }
      currentTime = video.currentTime
      seekTarget = null
      seekDelayed = false
      if (resumeAfterSeek && atMediaTime(video, time)) start(video)
      resumeAfterSeek = false
    })
  }

  // Commit once, so decoding a new keyframe is never interrupted by a pointermove.
  // Playback waits until that frame is the one on screen.
  function seekTo(target: number, resume = false) {
    const video = videoEl
    if (!video || !Number.isFinite(target)) return
    const time = mediaTime(target)
    const duration = video.duration
    clearSeekFeedback()
    resumeAfterSeek = resume && !(video.loop && duration > END_GAP && target >= duration - END_GAP)
    seekAttempts = 0
    if (atMediaTime(video, time)) {
      currentTime = video.currentTime
      const play = resumeAfterSeek
      resumeAfterSeek = false
      if (play) start(video)
      return
    }
    armSeek(video, time)
  }

  function beginTimelineDrag() {
    if (!videoEl) return
    draggingTimeline = true
    followTarget = null
    followIssued = -1
    resumeOnRelease = resumeAfterSeek || !videoEl.paused
    resumeAfterSeek = false
    scrubFrom = videoEl.currentTime
    videoEl.pause()
    clearSeekFeedback()
    clearTimeout(idleTimer)
  }

  // Keep the frame already on screen until this seek ends, then catch the finger.
  function followFrame(seconds: number) {
    const video = videoEl
    if (!video || !draggingTimeline || !Number.isFinite(seconds)) return
    const time = mediaTime(seconds)
    followTarget = time
    if (video.seeking) return
    if (followIssued >= 0 && Math.abs(time - followIssued) < 0.08) return
    if (Math.abs(video.currentTime - time) < 0.08) {
      followIssued = time
      return
    }
    followIssued = time
    video.currentTime = time
  }

  function onFollowSettled() {
    const video = videoEl
    if (!video || followTarget === null || !draggingTimeline || video.seeking) return
    if (Math.abs(followTarget - followIssued) >= 0.08) followFrame(followTarget)
  }

  function onVideoError() {
    resumeOnRelease = false
    resumeAfterSeek = false
    videoError = true
    timeline?.cancel()
    clearSeekFeedback()
  }

  function retryVideo() {
    if (!videoEl) return
    videoError = false
    videoEl.load()
    start(videoEl)
  }

  function finishScrub(target: number | null) {
    const resume = resumeOnRelease
    resumeOnRelease = false
    followTarget = null
    followIssued = -1
    if (draggingTimeline) {
      draggingTimeline = false
      chromeHidden = false
      wake()
    }
    if (!videoEl || videoError) return
    // Esc and a cancelled drag put the clip back where the gesture started.
    seekTo(target === null ? scrubFrom : target, resume)
  }

  function enterFullscreen() {
    const video = videoEl as (HTMLVideoElement & { webkitEnterFullscreen?: () => void }) | undefined
    if (!video) return
    if (typeof video.webkitEnterFullscreen === 'function') {
      video.webkitEnterFullscreen()
      return
    }
    video.requestFullscreen?.().catch(() => {})
  }

  function onFullscreenChange() {
    const video = videoEl
    if (!video) return
    video.controls = document.fullscreenElement === video
  }

  function fitVideoBox() {
    const video = videoEl
    if (!video) return
    const vw = video.videoWidth || current?.width || 0
    const vh = video.videoHeight || current?.height || 0
    if (!(vw > 0 && vh > 0)) return
    const scale = Math.min(window.innerWidth / vw, window.innerHeight / vh)
    const height = Math.floor(vh * scale)
    video.style.width = `${Math.floor(vw * scale)}px`
    video.style.height = `${height}px`
    if (video.duration > 0) duration = video.duration
  }

  // ── Touch: the picture follows the finger ────────────────────────────────
  // Clips are never moved or faded: on iPhone a transformed video goes black.
  $: followable = !embedUrl
  let dragX = 0
  let dragY = 0
  let dragAxis: 'x' | 'y' | null = null
  let settling = false
  let touchMoved = false
  let tapBlocked = false
  let tapTimer: ReturnType<typeof setTimeout> | undefined
  let dismissTimer: ReturnType<typeof setTimeout> | undefined
  let lastTap = { at: 0, x: 0, y: 0 }
  let viewW = 0
  let viewH = 0

  $: dragScale = dragAxis === 'y' ? Math.max(0.72, 1 - Math.abs(dragY) / (viewH * 1.6 || 1)) : 1
  $: revealingGrid = followable && dragAxis === 'y' && dragY !== 0
  $: fade = dragAxis === 'y' ? Math.max(0, 1 - Math.abs(dragY) / (viewH * 0.55 || 1)) : 1
  $: stageStyle =
    followable && !isZoomed && (dragX || dragY)
      ? `transform: translate3d(${dragX}px, ${dragY}px, 0) scale(${dragScale})`
      : ''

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
    // Back can destroy the overlay mid-swipe. Writing the bound index would reopen it.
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
  let pinching = false
  let pinchD0 = 0
  let pinchMid0 = { x: 0, y: 0 }
  let pinchMid = { x: 0, y: 0 }
  let pinchScale = 1
  let pinchRect: DOMRect | null = null

  function touchPair(event: TouchEvent) {
    const [a, b] = [event.touches[0], event.touches[1]]
    return {
      distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
      mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
    }
  }

  function startPinch(event: TouchEvent) {
    if (!imgEl) return
    const { distance, mid } = touchPair(event)
    pinching = true
    tapZoom = null
    pinchD0 = distance || 1
    beginScale(mid)
  }

  function beginScale(mid: { x: number; y: number }) {
    if (!imgEl) return
    clearTimeout(tapTimer)
    swipeBlocked = true
    tapBlocked = true
    dragX = 0
    dragY = 0
    dragAxis = null
    pinchMid0 = mid
    pinchMid = mid
    pinchScale = 1
    pinchRect = imgEl.getBoundingClientRect()
    const surface = large ? photoBox : imgEl
    surface.style.transition = 'none'
    surface.style.transformOrigin = `${mid.x - pinchRect.left}px ${mid.y - pinchRect.top}px`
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
    const least = pinchRect ? Math.min(0.6, (0.6 * fittedWidth) / pinchRect.width) : 0.6
    pinchScale = Math.min(gestureCap(), Math.max(least, Math.exp(dy / 140)))
    const surface = large ? photoBox : imgEl
    surface.style.transform = `scale(${pinchScale})`
  }

  function movePinch(event: TouchEvent) {
    if (!imgEl || event.touches.length < 2) return
    const { distance, mid } = touchPair(event)
    pinchScale = Math.min(gestureCap(), Math.max(0.6, distance / pinchD0))
    pinchMid = mid
    const surface = large ? photoBox : imgEl
    surface.style.transform = `translate(${mid.x - pinchMid0.x}px, ${mid.y - pinchMid0.y}px) scale(${pinchScale})`
  }

  async function endPinch() {
    pinching = false
    const img = large ? photoBox : imgEl
    const rect = pinchRect
    if (!img || !rect) return
    const width = rect.width * pinchScale
    const fracX = (pinchMid0.x - rect.left) / rect.width
    const fracY = (pinchMid0.y - rect.top) / rect.height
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
    await zoomAt(fracX, fracY, pinchMid.x, pinchMid.y, Math.min(width, widestZoom()))
  }

  // ── Taps: one toggles the controls, two zoom ──────────────────────────────
  function handleTap(x: number, y: number, at: number) {
    if (at - lastTap.at < 320 && Math.hypot(x - lastTap.x, y - lastTap.y) < 40) {
      clearTimeout(tapTimer)
      lastTap.at = 0
      if (embedUrl) return
      if (isZoomed) zoomOut()
      else if (imgEl && imgLoaded) {
        const r = imgEl.getBoundingClientRect()
        const clamp = (v: number) => Math.min(1, Math.max(0, v))
        const width = Math.min(fittedWidth * DETAIL_ZOOM_FACTOR, widestZoom())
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
      event.timeStamp - lastTap.at < 320 &&
      Math.hypot(touch.clientX - lastTap.x, touch.clientY - lastTap.y) < 40
    tapZoom = secondTap ? { y: touch.clientY, on: false } : null
    if (secondTap) clearTimeout(tapTimer)
  }

  function swipeMove(event: TouchEvent) {
    if (pinching) {
      event.preventDefault()
      movePinch(event)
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
    if (pinching || tapZoom?.on) {
      const surface = large ? photoBox : imgEl
      if (surface) {
        surface.style.transform = ''
        surface.style.transformOrigin = ''
        surface.style.transition = ''
      }
    }
    pinching = false
    pinchRect = null
    tapZoom = null
    lastTap.at = 0
    clearTimeout(tapTimer)
    swipeBlocked = tapBlocked = true
    if (dragAxis && !settling) springBack()
  }

  function onWheel(event: WheelEvent) {
    if (isZoomed || event.ctrlKey) return
    event.preventDefault()
    if (draggingTimeline) return
    const target = event.target
    if (target instanceof Element && target.closest('button:not(.nav-zone), a, .scrub')) return

    if (!wheelKind) wheelKind = isMouseWheel(event) ? 'mouse' : 'pad'
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => {
      wheelDx = 0
      wheelDy = 0
      wheelReady = true
      wheelKind = null
    }, 280)

    // A mouse wheel turns pages, one notch at a time. Only a trackpad swipe closes.
    if (wheelKind === 'mouse') {
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
      if (event.timeStamp - mouseStepAt < 180) return
      mouseStepAt = event.timeStamp
      markGesture()
      if (event.deltaY > 0) next()
      else prev()
      return
    }

    if (!wheelReady && isNewSwipe(Math.hypot(event.deltaX, event.deltaY))) {
      wheelReady = true
      wheelDx = 0
      wheelDy = 0
    }
    if (!wheelReady) return

    // 先转回手指方向：向右、向下为正。和手机一样，向左是下一张，上下滑都关闭。
    // 只有 Safari 报告是否自然滚动；Chrome 报不出来，按 macOS 默认的自然滚动算。
    const natural = (event as WheelEvent & { webkitDirectionInvertedFromDevice?: boolean }).webkitDirectionInvertedFromDevice ?? true
    const sign = natural ? -1 : 1
    wheelDx += sign * event.deltaX
    wheelDy += sign * event.deltaY
    const absX = Math.abs(wheelDx)
    const absY = Math.abs(wheelDy)
    // 轻拨就能过。48 以下是手指搭上去的抖动，不算滑动。
    if (absX < 48 && absY < 48) return
    const dx = wheelDx
    const dy = wheelDy
    wheelDx = 0
    wheelDy = 0
    wheelReady = false
    wheelPeak = 0
    wheelTrough = Infinity
    wheelFalling = false
    if (absX >= absY) {
      markGesture()
      if (dx < 0) next()
      else prev()
      return
    }
    if (Math.abs(dy) >= 48) {
      markGesture()
      close('wheel')
    }
  }

  /**
   * Decided on the first event of a gesture: a trackpad starts with small
   * deltas, a mouse notch is a whole 120 in `wheelDelta` (or lines in Firefox).
   */
  function isMouseWheel(event: WheelEvent) {
    if (event.deltaMode !== 0) return true
    const notch = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY
    return event.deltaX === 0 && typeof notch === 'number' && notch !== 0 && notch % 120 === 0
  }

  /**
   * Trackpad momentum only decays. Once it has fallen below half its peak, a
   * clear rise again means the finger started a new swipe.
   */
  function isNewSwipe(magnitude: number) {
    if (!wheelFalling) {
      if (magnitude >= wheelPeak) wheelPeak = magnitude
      else if (magnitude < wheelPeak * 0.5) {
        wheelFalling = true
        wheelTrough = magnitude
      }
      return false
    }
    if (magnitude < wheelTrough) {
      wheelTrough = magnitude
      return false
    }
    return magnitude >= wheelTrough * 2 && magnitude >= wheelTrough + 6
  }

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
    const absX = Math.abs(dx)
    const absY = Math.abs(dy)
    const travel = Math.max(absX, absY)
    const speed = travel / Math.max(16, event.timeStamp - swipeAt)
    // 慢滑要过一个指头宽（64px）。很快的轻扫 32px 也算，点按时带偏的小距离不算。
    const passed = travel >= 64 || (travel >= 32 && speed >= 0.5)
    const axis = dragAxis ?? (absX >= absY ? 'x' : 'y')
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

  function mountVideo(node: HTMLVideoElement) {
    applySound(node)
    node.playsInline = true
    node.setAttribute('playsinline', '')
    fitVideoBox()
    start(node)
    // Keep the playhead in step with short clips between timeupdate events.
    let frameId: number | undefined
    function trackFrame() {
      if (node !== videoEl) return
      if (!node.paused && !node.seeking && !draggingTimeline) currentTime = node.currentTime
      frameId = node.requestVideoFrameCallback(trackFrame)
    }
    if (typeof node.requestVideoFrameCallback === 'function') {
      frameId = node.requestVideoFrameCallback(trackFrame)
    }
    return {
      destroy() {
        if (frameId !== undefined) node.cancelVideoFrameCallback(frameId)
        node.pause()
        node.removeAttribute('src')
        node.removeAttribute('poster')
        node.load()
      }
    }
  }

  $: {
    const slug = embedUrl && !directVideo ? redgifsSlug(embedUrl) : ''
    if (directVideo) {
      playbackSlug = ''
      videoError = false
      started = false
      paused = true
      currentTime = 0
      duration = 0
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
  }

  function smallImage(width = 0, height = 0) {
    return width > 0 && height > 0 && width * height <= 2_000_000
  }

  // Keep the blurred backdrop for small photos. A large one would need an
  // extra full-screen filter surface while the user is zooming.
  let smallPhoto = false
  $: backdrop = directVideo ? '' : embedUrl ? posterUrl || sharpCover(url) : smallPhoto && photo?.kind === 'native' ? photo.src : ''

  function go(index: number) {
    clearTimeout(tapTimer)
    lastTap.at = 0
    if (!finePointer && posts[index]?.embedUrl) chromeHidden = false
    currentIndex = index
  }

  let imgLoaded = false
  $: if (currentIndex !== undefined) {
    draggingTimeline = false
    followTarget = null
    followIssued = -1
    videoError = false
    resumeOnRelease = false
    resumeAfterSeek = false
    clearSeekFeedback()
    imgLoaded = false
    detailFailed = false
    smallPhoto = false
    zoomWidth = 0
    clearZoomBox()
  }

  // ── Zoom (Reddit-style: natural resolution + scroll clamp) ────────────────
  // iPhone and iPad tabs are killed far sooner than desktop ones.
  const ZOOM_DEVICE_PIXELS = navigator.maxTouchPoints > 0 ? 32_000_000 : 64_000_000
  const DETAIL_ZOOM_FACTOR = 2.5
  let zoomWidth = 0
  let pixelRatio = 1
  let scrollContainer: HTMLDivElement
  let imgEl: PhotoSurface
  $: sourceWidth = imgLoaded ? large?.width ?? intrinsicWidth(imgEl) : 0
  $: sourceHeight = imgLoaded ? large?.height ?? intrinsicHeight(imgEl) : 0
  $: fittedWidth = sourceHeight ? Math.min(sourceWidth, viewW, viewH * sourceWidth / sourceHeight) : 0
  $: nativeWidth = sourceWidth / pixelRatio
  $: isZoomed = zoomWidth > 0
  // CSS layout rounds fractional widths. Treat less than half a physical pixel as equal.
  $: originalSize = imgLoaded && Math.abs((zoomWidth || fittedWidth) - nativeWidth) * pixelRatio < 0.5
  $: zoomReturnsToFit = isZoomed && (originalSize || zoomWidth > nativeWidth)
  $: canStepZoom = imgLoaded && (isZoomed || (nativeWidth - fittedWidth) * pixelRatio >= 0.5)
  $: nextZoomWidth = Math.min(nativeWidth, isZoomed ? zoomWidth * 2 : fittedWidth * DETAIL_ZOOM_FACTOR)
  $: zoomTitle = zoomReturnsToFit ? '返回适屏大小 (Z)'
    : !imgLoaded ? '放大 (Z)'
    : !canStepZoom ? '适屏已达到原始清晰度'
    : nextZoomWidth === nativeWidth ? '放大至 1:1 (Z)'
    : `放大至适屏的 ${Math.round(nextZoomWidth / fittedWidth * 10) / 10} 倍 (Z)`

  /** Keep free zoom within the decode budget when the browser draws the full image. */
  function widestZoom() {
    if (!(sourceWidth > 0 && sourceHeight > 0)) return 0
    if (large) return Math.max(fittedWidth, sourceWidth)
    return Math.min(8 * fittedWidth, nativeWidth * Math.sqrt(ZOOM_DEVICE_PIXELS / (sourceWidth * sourceHeight)))
  }

  /** Gesture scale limit. While a finger is down the picture grows by transform, and Safari decodes for that size too. */
  function gestureCap() {
    return pinchRect ? Math.max(1, widestZoom() / pinchRect.width) : 1
  }

  function zoomIn(e: MouseEvent) {
    if (!imgLoaded || !imgEl) return
    const rect = imgEl.getBoundingClientRect()
    const fracX = (e.clientX - rect.left) / rect.width
    const fracY = (e.clientY - rect.top) / rect.height
    const width = Math.min(widestZoom(), Math.max(nativeWidth, fittedWidth * 2))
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
    if (!imgEl || !imgLoaded) return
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
    if (img !== imgEl || !isZoomed) return
    const cw = scrollContainer.clientWidth
    const ch = scrollContainer.clientHeight

    // If the image is smaller than the viewport in either dimension,
    // add margin to keep it centred in the scroll space.
    // (Using justify/align: flex-start so scroll coords start at 0.)
    const ml = Math.max(0, Math.floor((cw - dw) / 2))
    const mt = Math.max(0, Math.floor((ch - dh) / 2))
    const box = large ? photoBox : img
    box.style.marginLeft = ml ? `${ml}px` : ''
    box.style.marginTop  = mt ? `${mt}px` : ''

    // Target scroll: bring the chosen point under (viewX, viewY), offset by margin
    const wantX = ml + dw * fracX - viewX
    const wantY = mt + dh * fracY - viewY

    // Clamp: never expose non-image area beyond the image edges
    const maxX = Math.max(0, ml * 2 + dw - cw)
    const maxY = Math.max(0, mt * 2 + dh - ch)
    scrollContainer.scrollLeft = Math.max(0, Math.min(maxX, wantX))
    scrollContainer.scrollTop  = Math.max(0, Math.min(maxY, wantY))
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
    fitVideoBox()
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
  let panning = false

  function panStart(event: PointerEvent) {
    if (!isZoomed || event.pointerType !== 'mouse' || event.button !== 0) return
    if (event.target !== imgEl) return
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
    if (!pan) return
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
    videoEl?.pause()
    dispatch('close', { gesture })
  }

  // ── Controls hide on a tap (touch) or after the mouse rests (desktop) ─────
  let chromeHidden = false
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

  $: chromeOff = chromeHidden || (dragAxis === 'y' && dragY !== 0)
  // A mouse gets whole side strips to click. Clips keep plain arrows so the strips never cover the scrub bar.
  $: useZones = finePointer && !embedUrl
  $: arrowsHidden = !finePointer && swipedOnce
  $: atStart = currentIndex <= 0
  $: atEnd = currentIndex >= posts.length - 1
  $: edgeNotice = !atEnd || isZoomed || loadingMore ? ''
    : done ? '已经是最后一张'
    : failed ? '下一页未能载入，再向后翻重试'
    : repeated ? '本页没有新增图片，再向后翻继续'
    : ''
  // Show the outcome in the viewer, then uncover the picture again. A retry
  // or moving away clears the previous message as soon as its state changes.
  $: showEdgeNotice(edgeNotice)
  function showEdgeNotice(text: string) {
    if (text) flashHint(text, done ? 1600 : 3500, true)
    else if (edgeHint) {
      clearTimeout(hintTimer)
      hint = ''
      edgeHint = false
    }
  }
  $: showCaption = !!current && !embedUrl

  function prev() {
    if (currentIndex > 0) go(currentIndex - 1)
    else hitEdge(-1)
  }

  function next() {
    if (currentIndex < posts.length - 1) go(currentIndex + 1)
    else hitEdge(1)
  }

  let lockedScroll = 0
  let overlayEl: HTMLDivElement
  let inerted: Element[] = []

  onMount(() => {
    // Lifted out of the page so the page itself can be made inert.
    document.body.appendChild(overlayEl)
    inerted = [...document.body.children].filter((el) => el !== overlayEl && !el.hasAttribute('inert'))
    inerted.forEach((el) => el.setAttribute('inert', ''))
    overlayEl.focus({ preventScroll: true })

    lockedScroll = window.scrollY
    const body = document.body
    body.style.position = 'fixed'
    body.style.top = `-${lockedScroll}px`
    body.style.left = '0'
    body.style.right = '0'
    body.style.width = '100%'
    wake()
    if (!edgeNotice && finePointer && !embedUrl && !readFlag(KEYS_HINT_KEY)) {
      writeFlag(KEYS_HINT_KEY, true)
      flashHint('← → 或滚轮翻页 · Z 放大 · C 复制链接 · O 原帖 · Esc 关闭', 4200)
    }
  })

  onDestroy(() => {
    clearSeekFeedback()
    clearTimeout(wheelTimer)
    clearTimeout(tapTimer)
    clearTimeout(dismissTimer)
    clearTimeout(idleTimer)
    clearTimeout(hintTimer)
    videoEl?.pause()
    // Routify can detach the entire page. The overlay lives outside that subtree.
    overlayEl?.remove()
    inerted.forEach((el) => el.removeAttribute('inert'))
    const body = document.body
    body.style.position = ''
    body.style.top = ''
    body.style.left = ''
    body.style.right = ''
    body.style.width = ''
    window.scrollTo(0, lockedScroll)
  })

  function handleKeydown(e: KeyboardEvent) {
    // Leave browser navigation shortcuts (Alt+Arrow, Cmd+Arrow) to the browser.
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (draggingTimeline) {
      e.preventDefault()
      if (e.key === 'Escape') timeline.cancel()
      return
    }
    wake()
    if (e.key === 'Escape')     { isZoomed ? zoomOut() : close() }
    if (!e.repeat) {
      const key = e.key.toLowerCase()
      if (key === 'z' && !embedUrl) toggleZoom()
      if (key === 'c') copyLink()
      if (key === 'o') openPost()
      if (key === 'm' && playback === 'video') toggleSound()
      if (key === 'f' && playback === 'video') enterFullscreen()
    }
    if (!isZoomed) {
      if (e.key === 'ArrowLeft')  prev()
      if (e.key === 'ArrowRight') next()
      if (e.key === ' ' && playback === 'video') {
        const target = e.target
        if (target instanceof Element && target.closest('button, a')) return
        e.preventDefault()
        togglePlay()
      }
    }
  }
</script>

<svelte:document on:visibilitychange={() => pageVisible = !document.hidden} />
<svelte:window
  bind:innerWidth={viewW}
  bind:innerHeight={viewH}
  bind:devicePixelRatio={pixelRatio}
  on:keydown={handleKeydown}
  on:resize={resizeMedia}
  on:fullscreenchange={onFullscreenChange}
/>

<!-- svelte-ignore a11y-click-events-have-key-events -->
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
  on:click|capture={swallowClick}
  on:pointerdown|capture={() => { ignoreClickUntil = 0 }}
  on:touchstart={swipeStart}
  on:touchmove|nonpassive={swipeMove}
  on:touchend={swipeEnd}
  on:touchcancel={cancelTouch}
  on:wheel|nonpassive={onWheel}
  on:mousemove={wake}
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
    <button class="nav-zone left chrome" class:end={atStart} on:click={prev} title="上一张" aria-label="上一张">
      <span class="nav-face"><ChevronLeft /></span>
    </button>
    {#if atEnd && loadingMore}
      <div class="nav-zone right loading" role="status" aria-label="正在加载更多">
        <span class="nav-face"><span class="btn-spinner" /></span>
      </div>
    {:else}
      <button class="nav-zone right chrome" class:end={atEnd} on:click={next} title="下一张" aria-label="下一张">
        <span class="nav-face"><ChevronRight /></span>
      </button>
    {/if}
  {:else if !isZoomed}
    <button class="nav-btn left chrome" class:end={atStart} on:click={prev} title="上一张" aria-label="上一张">
      <ChevronLeft />
    </button>
    {#if atEnd && loadingMore}
      <button class="nav-btn right" disabled title="正在加载更多" aria-label="正在加载更多">
        <span class="btn-spinner" />
      </button>
    {:else}
      <button class="nav-btn right chrome" class:end={atEnd} on:click={next} title="下一张" aria-label="下一张">
        <ChevronRight />
      </button>
    {/if}
  {/if}

  <div class="top-actions chrome">
    {#if playback === 'video'}
      <button class="icon-btn" on:click={toggleSound} title={soundOn ? '静音 (M)' : '打开声音 (M)'} aria-label={soundOn ? '静音' : '打开声音'}>
        {#if soundOn}<VolumeHigh />{:else}<VolumeOff />{/if}
      </button>
      <button class="icon-btn" on:click={enterFullscreen} title="全屏 (F)" aria-label="全屏">
        <Fullscreen />
      </button>
    {:else if !embedUrl}
      <button class="icon-btn original-size" class:active={originalSize}
        disabled={!imgLoaded || (!isZoomed && originalSize)} aria-label="1:1 原始大小" aria-pressed={originalSize}
        title={originalSize ? isZoomed ? '返回适屏大小' : '适屏已是 1:1' : '1:1 原始大小'} on:click={() => toggleZoom(true)}>1:1</button>
      <button
        class="icon-btn zoom-btn"
        class:active={isZoomed && !originalSize}
        disabled={!canStepZoom}
        on:click={() => toggleZoom()}
        title={zoomTitle}
        aria-label={zoomReturnsToFit ? '返回适屏大小' : '放大'}
      >
        {#if zoomReturnsToFit}<MagnifyMinus />{:else}<MagnifyPlus />{/if}
      </button>
    {/if}
    {#if canShare}
      <button class="icon-btn" on:click={share} title="分享" aria-label="分享">
        <ShareVariant />
      </button>
    {:else}
      <button class="icon-btn" on:click={copyLink} title="复制链接 (C)" aria-label="复制链接">
        <LinkVariant />
      </button>
    {/if}
    <a href={postUrl} target="_blank" rel="noopener noreferrer"
       class="icon-btn" title="在 Reddit 打开原帖 (O)" aria-label="在 Reddit 打开原帖">
      <Reddit />
    </a>
  </div>
  <button class="icon-btn close-btn chrome" on:click={() => close()} title="关闭 (Esc)" aria-label="关闭">
    <Close />
  </button>

  {#if detailFailed}
    <div class="detail-error" role="status">细节加载失败
      <button type="button" on:click={() => { detailFailed = false; detailView?.retry() }}>重新加载细节</button>
    </div>
  {/if}

  {#if hint}
    <div class="hint" class:edge-notice={edgeHint} role="status">{hint}</div>
  {/if}

  <!-- Content -->
  <!-- svelte-ignore a11y-click-events-have-key-events -->
  <div
    class="img-wrap"
    role="presentation"
    class:zoomed={isZoomed}
    class:panning
    class:settling
    style={stageStyle}
    bind:this={scrollContainer}
    on:scroll={onPanScroll}
    on:click|self={() => {
      if (isZoomed) zoomOut()
      else if (!embedUrl && finePointer) close()
    }}
    on:pointerdown={panStart}
    on:pointermove={panMove}
    on:pointerup={panEnd}
    on:pointercancel={panEnd}
  >
    {#if embedUrl && playback === 'video'}
      <div class="player">
        {#key current.id}
          <!-- svelte-ignore a11y-click-events-have-key-events -->
          <video
            class="rg-player"
            bind:this={videoEl}
            src={videoUrl}
            poster={posterUrl || undefined}
            loop
            preload="auto"
            use:mountVideo
            on:loadedmetadata={fitVideoBox}
            on:play={onPlay}
            on:pause={onPause}
            on:error={onVideoError}
            on:timeupdate={onTime}
            on:seeked={onFollowSettled}
            on:click={() => {
              if (!finePointer && chromeHidden) chromeHidden = false
              else togglePlay()
            }}
          ></video>
        {/key}
        {#if started && paused && !timelineActive}
          <div class="paused-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z" /></svg>
          </div>
        {/if}
      </div>
      {#if videoError}
        <div class="detail-error" role="alert">视频加载失败
          <button type="button" on:click={retryVideo}>重新加载</button>
        </div>
      {:else}
        {#key current.id}
          <VideoTimeline bind:this={timeline} {title} author={current.author}
            index={currentIndex} count={posts.length} {done} time={displayTime} {duration} {paused}
            hidden={chromeOff} seeking={seekTarget !== null} waiting={seekDelayed}
            on:begin={beginTimelineDrag} on:follow={(e) => followFrame(e.detail)}
            on:end={(e) => finishScrub(e.detail)}
            on:seek={(e) => seekTo(e.detail)} on:toggle={togglePlay} on:wake={() => wake()} />
        {/key}
      {/if}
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
      />
    {:else if embedUrl}
      <div class="spinner" />
    {:else}
      {#if photo?.kind === 'error'}
        <div class="photo-error" role="status">
          <span>{photo.message}</span>
          <button type="button" on:click={() => retryPhoto(url)}>重新加载图片</button>
        </div>
      {:else}
        {#if !imgLoaded}<div class="spinner" />{/if}
        {#if photo}
          {#key current?.id}
            <div class="photo-box" class:regional={!!large} bind:this={photoBox}
              role="button" tabindex="0" aria-pressed={isZoomed} aria-label={title || '图片'}
              on:keydown={photoKeydown}
              on:click|stopPropagation={(e) => isZoomed ? zoomOut() : zoomIn(e)}
              style:--fit-width={large ? Math.min(viewW, viewH * large.width / large.height) + 'px' : undefined}>
              {#if photo.kind === 'browser'}
                <canvas class="overview" data-photo data-region-photo aria-label={title || '图片'}
                  use:drawOverview={photo.overview} bind:this={imgEl}
                  class:visible={imgLoaded} class:fit={!isZoomed} on:load={() => imgLoaded = true}
                  on:error={() => { if (photo?.kind === 'browser') photoDisplayError(url, photo.src) }}>{title}</canvas>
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
                  on:error={(e) => { if (e.currentTarget instanceof HTMLImageElement) photoDisplayError(url, e.currentTarget.src) }}
                  on:load={() => {
                    imgLoaded = true
                    smallPhoto = !large && smallImage(intrinsicWidth(imgEl), intrinsicHeight(imgEl))
                  }}
                />
              {/if}
              {#if large && imgLoaded && pageVisible && (isZoomed || large.width * large.height <= 32_000_000)}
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

    .player {
      position: relative;
      flex: none;
      max-width: 100%;
      max-height: 100%;
      line-height: 0;
    }

    .rg-player {
      display: block;
      flex: none;
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      min-width: 0;
      min-height: 0;
      object-fit: contain;
      cursor: pointer;
    }

    .paused-mark {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 3.25rem;
      height: 3.25rem;
      transform: translate(-50%, -50%);
      border-radius: 50%;
      background: rgba(0, 0, 0, 0.45);
      display: flex;
      align-items: center;
      justify-content: center;
      pointer-events: none;

      svg {
        width: 1.4rem;
        height: 1.4rem;
        margin-left: 0.15rem;
        fill: #fff;
      }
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
