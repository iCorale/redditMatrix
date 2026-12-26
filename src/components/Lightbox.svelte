<script lang="ts">
  import { lens } from '@components/GlassLens.svelte'
  import { onDestroy, onMount, untrack } from 'svelte'
  import { on } from 'svelte/events'
  import { SvelteMap } from 'svelte/reactivity'

  import Close from '~icons/mdi/close'
  import ChevronLeft from '~icons/mdi/chevron-left'
  import Reddit from '~icons/mdi/reddit'
  import ShareVariant from '~icons/mdi/share-variant-outline'
  import LinkVariant from '~icons/mdi/link-variant'
  import MagnifyPlus from '~icons/mdi/magnify-plus-outline'
  import MagnifyMinus from '~icons/mdi/magnify-minus-outline'
  import Lock from '~icons/mdi/lock'
  import VolumeOff from '~icons/mdi/volume-off'
  import VolumeHigh from '~icons/mdi/volume-high'
  import DotsHorizontal from '~icons/mdi/dots-horizontal'
  import Caption from './lightbox/Caption.svelte'
  import Navigation from './lightbox/Navigation.svelte'
  import { createViewerHints } from './lightbox/hints.svelte'
  import { SOUND_KEY, type AudioSession } from '@utils/viewer/audioSession'
  import { safari } from '@utils/viewer/playbackRate'
  import type { SampleKind } from '@utils/viewer/diagnostics'
  import type { Post } from '@utils/feed/model'
  import { createMediaScheduler } from '@utils/viewer/mediaScheduler'
  import { clipFrame, type ClipFrame } from '@utils/viewer/preload'

  import { getRedgifsMedia, peekRedgifsMedia, redgifsLookupTimes, redgifsSlug, sharpCover } from '@utils/api'
  import { advance, mediaWindow, type Travel } from '@utils/viewer/window'
  import { guardMediaTouch, releaseImage } from '@utils/actions'
  import { readPreference, writePreference } from '@utils/preferences'
  import VideoPlayer from './VideoPlayer.svelte'
  import { viewerEdge, type PagePhase, type RequestKind } from '@utils/feed/paging'
  import type { PostIndex } from '@utils/viewer/posts'
  import { createWheel } from '@utils/viewer/wheel'
  import { createViewerControls } from './lightbox/controls.svelte'
  import Toast from './Toast.svelte'
  import { createViewerTouch } from '@utils/viewer/touch.svelte'
  import { swipeTiming } from '@utils/viewer/transition'
  import { lockViewer } from '@utils/viewer/modal'
  import { createPhotoZoom } from '@utils/viewer/photoZoom.svelte'
  import { fittedPhoto } from '@utils/viewer/zoom'
  import { videoSource } from '@utils/videoSource'
  import { drawOverview, type PhotoSurface } from '@utils/photo/browser'
  import { displaySurface, type ImagePhoto } from '@utils/photo/surface'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { watchPhoto, retryPhoto, photoDisplayError, photoTrace, restrictFullDecode, type Photo } from '@utils/photo/photos'
  import PhotoDetail from './PhotoDetail.svelte'
  import type { ClipboardSession } from './lightbox/clipboard'

  interface Props {
    clipboard: ClipboardSession
    audio: AudioSession
    tools?: typeof import('./lightbox/diagnosticTools')
    catalog: PostIndex
    opened: ReadonlyMap<string, string>
    offset: number
    currentIndex: number
    onindexchange: (index: number) => boolean
    phase: PagePhase
    busy: RequestKind
    onedge: () => void
    onclose: (request: { gesture?: 'wheel' | 'drag' }) => void
  }

  let {
    clipboard, audio, tools: providedTools, catalog, opened, offset, currentIndex, onindexchange,
    phase, busy, onedge, onclose
  }: Props = $props()

  const done = $derived(phase === 'ended')
  const posts = $derived(catalog.media)
  const postIndex = $derived(catalog.postOf[currentIndex])
  const edge = $derived(viewerEdge(phase, busy, postIndex === catalog.count - 1))
  const gallery = $derived(catalog.gallery(currentIndex))
  let travel = $state.raw<Travel>({ posts: 1, images: 1 })
  // Bumped when a Redgifs file address arrives, so the forecast can include it.
  let knownClips = $state(0)
  const windowMedia = $derived.by(() => {
    void knownClips
    return mediaWindow(catalog, currentIndex, opened, travel)
  })
  const current = $derived(windowMedia.current)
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
  const huge = $derived(!!large && restrictFullDecode(large.width, large.height))
  let detailView = $state.raw<ReturnType<typeof PhotoDetail>>()
  let detailFailed = $state(false)
  let pageVisible = $state(!document.hidden)
  const boxes = new SvelteMap<string, HTMLDivElement>()
  const surfaces = new SvelteMap<string, { node: PhotoSurface; loaded: boolean }>()
  const photoBox = $derived(boxes.get(current?.id))
  const surface = $derived(surfaces.get(current?.id))
  const imgEl = $derived(surface?.node)
  const imgLoaded = $derived(!!surface?.loaded)
  const shareUrl = $derived(embedUrl ? embedUrl.replace('/ifr/', '/watch/') : url)
  const postUrl = $derived(current ? `https://www.reddit.com${current.permalink || `/comments/${current.postName.replace(/^t3_/, '')}/`}` : '')
  // Only an explicit deletion is final. A poster-only response can be retried.
  let playback = $state<'loading' | 'video' | 'failed' | 'unavailable' | 'gone'>('loading')
  const lookupFailed = $derived(playback === 'failed' || playback === 'unavailable' || playback === 'gone')
  let playbackSlug = ''
  let videoUrl = $state('')
  let posterUrl = $state('')
  const KEYS_HINT_KEY = 'redditMatrix:hint:lightbox-keys-v2'
  const TOUCH_HINT_KEY = 'redditMatrix:hint:lightbox-touch-v2'
  const VIDEO_KEYS_HINT_KEY = 'redditMatrix:hint:lightbox-video-keys'
  const VIDEO_TOUCH_HINT_KEY = 'redditMatrix:hint:lightbox-video-touch'

  function readFlag(key: string) {
    return readPreference(key) === '1'
  }

  function writeFlag(key: string, on: boolean) {
    writePreference(key, on ? '1' : '0')
  }

  let soundOn = $state(readFlag(SOUND_KEY))
  const audible = $derived(soundOn && !player?.status.blocked)
  let rate = $state(1)
  let speedPointer = $state(false)
  let rateLocked = $state(false)
  const boosting = $derived(player?.status.boosting ?? false)
  const lockProgress = $derived(player?.status.lockProgress ?? 0)

  // ── Share / copy ──────────────────────────────────────────────────────────
  // An old share sheet must not fall back to copying the next photo.
  async function copyLink(share = false) {
    const link = shareUrl
    if (!link) return
    const request = clipboard.start()
    if (!request.current()) return
    if (share && canShare) {
      try {
        await navigator.share({ title, url: link })
        return
      } catch (err) {
        if (!request.current() || (err as DOMException)?.name === 'AbortError') return
      }
    }
    try {
      await navigator.clipboard.writeText(link)
      request.notify('已复制链接')
    } catch {
      request.notify('复制失败，未获授权')
    }
  }

  function openPost() {
    if (postUrl) window.open(postUrl, '_blank', 'noopener,noreferrer')
  }

  /** The user pushed past either end. Past the last one it asks the parent for more. */
  function hitEdge(dir: -1 | 1) {
    if (dir < 0) {
      hints.flash(offset ? '更早的帖子已释放' : '已经是第一个帖子', 1400, true)
      return
    }
    if (busy) return
    hints.repeat()
    if (!done) onedge()
  }

  // A failed lookup is retried once without feedback. The embedded Redgifs
  // page is never used: it takes every touch and swiping stops working.
  let lookupRun = 0
  let lookupTimer: ReturnType<typeof setTimeout> | undefined
  onDestroy(() => clearTimeout(lookupTimer))
  function stopLookup() {
    lookupRun++
    clearTimeout(lookupTimer)
  }
  function syncPlayback(slug: string, retried = false) {
    stopLookup()
    const run = lookupRun
    const known = peekRedgifsMedia(slug)
    posterUrl = known?.poster || sharpCover(url)
    videoUrl = known?.video ?? ''
    if (known?.video || known?.gone) {
      playback = known.video ? 'video' : 'gone'
      return
    }
    playback = 'loading'
    getRedgifsMedia(slug, true).then((result) => {
      if (run !== lookupRun || redgifsSlug(posts[currentIndex]?.embedUrl || '') !== slug) return
      if (result && result.poster) posterUrl = result.poster
      if (result && (result.video || result.gone)) {
        videoUrl = result.video
        playback = result.video ? 'video' : 'gone'
      } else if (!retried) {
        lookupTimer = setTimeout(() => { if (run === lookupRun) syncPlayback(slug, true) }, 1000)
      } else {
        playback = result ? 'unavailable' : 'failed'
      }
    })
  }

  let ignoreClickUntil = 0
  let viewW = $state(0)
  let viewH = $state(0)

  const wheel = createWheel({
    markGesture,
    image: dir => shiftImage(dir, true),
    post: shiftPost
  })
  function markGesture() {
    ignoreClickUntil = performance.now() + 400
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
      stopLookup()
      playbackSlug = ''
      posterUrl = url
      videoUrl = directVideo
      playback = 'video'
    } else if (!embedUrl) {
      stopLookup()
      playbackSlug = ''
      playback = 'loading'
    } else if (slug !== playbackSlug) {
      playbackSlug = slug
      syncPlayback(slug)
    }
  })

  function go(index: number, animateVideo: boolean) {
    const previous = currentIndex
    const previousPost = postIndex
    const wasReady = player?.status.ready
    // A closing session can reject a move. Its keyed image then stays
    // mounted and will never fire another load event.
    if (!onindexchange(index)) return false
    if (catalog.postOf[index] !== previousPost) hints.leavePost()
    const leaving = posts[previous]
    const target = posts[index]
    const transfer = scheduler.take(target.id, !!player && soundOn && !wasReady && !promoted)
    const video = !!target.embedUrl
    const prepared = video ? !!transfer && transfer.readyState >= 2 : !!surfaces.get(target.id)?.loaded
    if (import.meta.env.DEV || diagnostics) handoff = { id: target.id, at: performance.now(), prepared, video }
    // Keep the previously authorized element available for Safari. Its
    // source is released by VideoPlayer as soon as we promote the new one.
    if (!transfer || !soundOn) soundFallback = undefined
    else if (!soundFallback || wasReady) soundFallback = player?.surface()
    const animate = leaving.embedUrl && animateVideo
    const keepSurface = animate && !soundFallback && player && player.surface().readyState >= 2 && (!target.embedUrl || transfer)
    departing = keepSurface ? player?.releaseSurface() : undefined
    if (departing) activeSlot = 1 - activeSlot
    outgoing = animate && !departing ? clipFrame(leaving.id, player?.surface()) ?? incoming : undefined
    // Capture before changing promoted, which also changes player.surface().
    const previousFrame = returning
    returning = leaving.embedUrl ? outgoing ?? clipFrame(leaving.id, player?.surface()) : undefined
    if (transfer || !player || !soundOn || !target.embedUrl) promoted = transfer
    incoming = warmed?.id === target.id ? warmed : previousFrame?.id === target.id ? previousFrame : undefined
    diagnostics?.begin(target.id, {
      kind: sampleKind(target), prepared, node: transfer, ...videoHandover(target),
      visible: video ? !!incoming || paintedPoster(target.id) : prepared,
      photo: video ? undefined : photoTrace(target.fullUrl ?? target.url)
    })
    travel = advance(travel, previous, index, catalog.postOf[index] - previousPost)
    controls.changed(video)
    zoomOut()
    return true
  }

  function shiftImage(dir: -1 | 1, wheel = false) {
    touch.step('x', dir, wheel)
  }

  function shiftPost(dir: -1 | 1) {
    touch.step('y', dir)
  }

  let pixelRatio = $state(1)
  let scrollContainer = $state.raw<HTMLDivElement>()
  const view = {
    get image() { return imgEl },
    get box() { return photoBox },
    get viewport() { return scrollContainer },
    get large() { return large },
    get huge() { return huge },
    get loaded() { return imgLoaded },
    get width() { return viewW },
    get height() { return viewH },
    get ratio() { return pixelRatio },
    clearFailure() { detailFailed = false },
    markGesture,
    get photo() { return !embedUrl },
    get index() { return currentIndex },
    neighbor(axis: 'x' | 'y', dir: -1 | 1) {
      return windowMedia.neighbor(axis, dir)
    },
    idAt(index: number) { return posts[index]?.id ?? null },
    go, close, hitEdge,
    settle(axis: 'x' | 'y', from: number, to: number) {
      if (!scrollContainer) return []
      const target = to ? `translate3d(${to}px,0,0) scale(0.72)` : 'none'
      const animations = [scrollContainer.animate([
        { transform: scrollContainer.style.transform }, { transform: target }
      ], swipeTiming)]
      if (axis === 'y') {
        // WebKit can black out transformed videos. Move the separate
        // native surfaces on the same document timeline as the track.
        for (const layer of overlayEl.querySelectorAll<HTMLElement>('.media-layer')) {
          const end = Number(layer.dataset.exit ?? 0)
          animations.push(layer.animate([
            { top: (from + end) + 'px', bottom: -(from + end) + 'px' },
            { top: end + 'px', bottom: -end + 'px' }
          ], swipeTiming))
        }
      } else if (pager.revealing || to) {
        animations.push(overlayEl.animate([
          { backgroundColor: `rgb(0 0 0 / ${pager.fade})` },
          { backgroundColor: to ? 'transparent' : 'black' }
        ], swipeTiming))
      }
      return animations
    },
    toggleChrome() { controls.toggle() }
  }
  const zoom = createPhotoZoom(view)
  const {
    zoomIn, zoomOut, toggleZoom, photoKeydown, resizeMedia,
    panStart, panMove, panEnd, onPanScroll
  } = zoom
  const {
    isZoomed, originalSize, zoomReturnsToFit, canStepZoom, zoomTitle
  } = $derived(zoom.levels)

  const touch = createViewerTouch(view, zoom)
  const { pager, swipeStart, swipeMove, swipeEnd, cancelTouch } = touch

  let departing = $state.raw<HTMLVideoElement>()
  const exitOffset = $derived(-travel.posts * viewH)
  // Keep the outgoing video in its original host. Reattaching a visible
  // paused video during the slide can restart its download in WebKit.
  const hosts: HTMLDivElement[] = []
  let activeSlot = $state(0)
  const nativeVideo = $derived(!!embedUrl && !lookupFailed)
  $effect(() => {
    if (!nativeVideo || !audible || videoError) audio.suspend()
  })
  $effect(() => {
    const node = departing
    if (!node) return
    return () => {
      node.remove()
      node.removeAttribute('src')
      node.load()
    }
  })
  let returning = $state.raw<ClipFrame>()
  const scheduler = createMediaScheduler(frame => { warmed = frame }, () => { knownClips++ })
  onDestroy(scheduler.clear)
  let promoted = $state.raw<HTMLVideoElement>()
  let soundFallback: HTMLVideoElement | undefined
  function restoreSoundPlayer(node: HTMLVideoElement) {
    if (!soundFallback || promoted !== node || !soundOn) return false
    incoming = clipFrame(current.id, node) ?? incoming
    promoted = soundFallback
    soundFallback = undefined
    return true
  }
  let warmed = $state.raw<ClipFrame>()
  let outgoing = $state.raw<ClipFrame>()
  let incoming = $state.raw<ClipFrame>()
  const swipeTarget = $derived(pager.verticalTarget == null ? undefined : posts[pager.verticalTarget])
  const draggingPost = $derived(pager.draggingPost)
  const settled = $derived(!pager.moving || (pager.entering && !!travel.intent))
  const viewerActive = $derived(pageVisible && !isZoomed && !pager.dismissing)
  $effect(() => {
    scheduler.sync({
      window: windowMedia, active: viewerActive, settled, dragging: draggingPost, swipe: swipeTarget,
      sound: soundOn, unplayable: lookupFailed, failed: videoError,
      photoAvailable: !!photo && photo.kind !== 'error',
      ready: embedUrl ? !!player?.status.decoded : imgLoaded,
      player: embedUrl && player?.status.decoded ? player.surface() : undefined
    })
  })
  $effect(() => {
    if (!pager.entering) {
      departing = undefined
      outgoing = undefined
    }
    if ((player?.status.ready && unveiling !== current?.id) || videoError) incoming = undefined
  })
  const side = $derived(pager.side == null ? undefined : posts[pager.side])
  const sideId = $derived(side?.id)
  const sideUrl = $derived(side && !side.embedUrl ? side.fullUrl ?? side.url : '')
  let sidePhoto = $state.raw<Photo | null>(null)
  // End the preview subscription even if there is no next slide to render.
  $effect.pre(() => watchPhoto(sideUrl, PHOTO_PRIORITY.landing).subscribe(value => { sidePhoto = value }))
  // A single keyed list keeps the preview node alive when it becomes current.
  const pictures = $derived.by(() => {
    const items = current && !current.embedUrl ? [current] : []
    if (side && !side.embedUrl && side !== current) items.push(side)
    return items
  })
  const sideFrame = $derived(sideId && (outgoing?.id === sideId ? outgoing : warmed?.id === sideId ? warmed : returning?.id === sideId ? returning : undefined))
  const waitingVideo = $derived(nativeVideo && !videoError && !player?.status.ready)
  // A frame presented under the cover can still be missing from the first
  // composite after the player is lifted. The preview stays beneath the
  // player until it presents again on top, or for two frames while paused.
  let unveiling = $state<string>()
  $effect.pre(() => {
    if (waitingVideo && current) unveiling = current.id
  })
  $effect(() => {
    const id = unveiling
    if (!id || id !== current?.id || waitingVideo || videoError || !player) return
    const node = player.surface()
    let frame = 0
    let tick = requestAnimationFrame(() => { tick = requestAnimationFrame(done) })
    function done() {
      if (unveiling !== id) return
      unveiling = undefined
      diagnostics?.mark(id, 'revealed')
    }
    if (!node.paused && node.requestVideoFrameCallback) {
      cancelAnimationFrame(tick)
      frame = node.requestVideoFrameCallback(done)
    }
    return () => {
      cancelAnimationFrame(tick)
      if (frame) node.cancelVideoFrameCallback(frame)
    }
  })
  const veiled = $derived(waitingVideo || (unveiling === current?.id && !videoError))
  const showFrame = $derived(incoming && incoming.id === current?.id && !videoError
    && (!player?.status.ready || unveiling === current.id))
  const concealVideo = $derived(pager.moving && pager.verticalOffset === null && !waitingVideo)
  // Keep the keyed preview in the track when it becomes the active poster.
  // Recreating an img can leave a gap even with a cached response.
  const covers = $derived.by(() => {
    const items = []
    if (current && embedUrl && !showFrame && (veiled || videoError || lookupFailed))
      items.push({ id: current.id, url: posterUrl, active: true })
    if (!departing && side?.embedUrl && !sideFrame && side.id !== current?.id)
      items.push({ id: side.id, url: side.fullUrl ?? side.url, active: false })
    return items
  })

  // The slide lasts longer than the feedback delay. Count only time spent
  // waiting on a stationary slide, including resolution and first-frame decode.
  const pendingMedia = $derived(embedUrl
    ? waitingVideo
    : !imgLoaded && photo?.kind !== 'error')
  let spinnerFor = $state<string>()
  $effect(() => {
    const id = current?.id
    spinnerFor = undefined
    if (!id || !pendingMedia || !pageVisible || pager.moving) return
    const timer = setTimeout(() => {
      spinnerFor = id
      diagnostics?.mark(id, 'spinner')
    }, 220)
    return () => clearTimeout(timer)
  })

  // Local diagnostics only. Never log media identifiers, addresses or titles.
  const tools = untrack(() => providedTools)
  const diagnostics = tools?.createViewerDiagnostics()
  // A keyed preview that already loaded during the drag won't fire load again.
  function paintedPoster(id: string) {
    return scrollContainer?.querySelector<HTMLImageElement>('[data-preview-id].painted')?.dataset.previewId === id
  }
  function sampleKind(item: Post): SampleKind {
    if (!item.embedUrl) return 'image'
    if (videoSource(item.embedUrl)) return 'direct'
    return redgifsSlug(item.embedUrl) ? 'redgifs' : 'embed'
  }
  function videoHandover(item: Post) {
    if (!item.embedUrl) return {}
    const still = item.fullUrl ?? item.url
    if (videoSource(item.embedUrl)) return { cover: !!still }
    const slug = redgifsSlug(item.embedUrl)
    const known = peekRedgifsMedia(slug)
    return {
      cover: !!(sharpCover(still) || known?.poster), known: !!known?.video,
      ...known?.video ? {} : tools?.lookupHandover(redgifsLookupTimes(slug), performance.now())
    }
  }
  $effect(() => {
    const node = diagnostics && player?.surface()
    const id = current?.id
    if (node && id) return on(node, 'waiting', () => diagnostics?.mark(id, 'stall'))
  })
  let handoff = $state.raw<{ id: string; at: number; prepared: boolean; video: boolean }>()
  if (import.meta.env.DEV || diagnostics) {
    $effect(() => {
      const sample = handoff
      if (!sample || sample.id !== current?.id) return
      const report = (event: string, outcome?: 'failed' | 'unavailable') => {
        if (sample !== handoff) return
        if (import.meta.env.DEV)
          console.debug('[viewer]', { event, preparedAtRelease: sample.prepared, elapsedMs: Math.round(performance.now() - sample.at) })
        if (sample.video && playbackSlug && tools) diagnostics?.note(sample.id, tools.lookupOutcome(redgifsLookupTimes(playbackSlug)))
        diagnostics?.mark(sample.id, outcome ?? 'frame')
        if (sample.video && player && !outcome) diagnostics?.watch(sample.id, player.surface())
        handoff = undefined
      }
      if (!sample.video) {
        const failed = photo?.kind === 'error'
        if (!imgLoaded && !failed) return
        if (tools) diagnostics?.note(sample.id, tools.photoOutcome(photoTrace(url)))
        if (failed) return report('image-failed', 'failed')
        return report('image-ready')
      }
      if (lookupFailed) return report('lookup-' + playback, playback === 'failed' ? 'failed' : 'unavailable')
      if (!player || !videoUrl) return
      if (videoError) return report('video-failed', 'failed')
      const node = player.surface()
      if (!node.requestVideoFrameCallback) {
        if (player.status.ready) report('video-ready')
        return
      }
      const frame = node.requestVideoFrameCallback(() => report('video-frame'))
      return () => node.cancelVideoFrameCallback(frame)
    })
  }

  export function isRevealingGrid() {
    return pager.revealing
  }

  function close(gesture?: 'wheel' | 'drag') {
    if (!pager.dismissing) touch.interrupt()
    player?.pause()
    onclose({ gesture })
  }

  const finePointer =
    typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  const canShare = !finePointer && typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const controls = createViewerControls({
    finePointer,
    get root() { return overlayEl },
    get draggingTimeline() { return draggingTimeline },
    get videoError() { return videoError },
    get obscured() { return pager.revealing || (boosting && lockProgress > 0) },
    resetTap: touch.resetTap
  })
  const { wake, reveal, toggleClean, toggleMore, closeMore } = controls
  const { clean, menu: moreOpen, hidden: chromeOff } = $derived(controls)
  const dockControls = $derived(!finePointer || viewW < 720)
  const hints = createViewerHints(() => isZoomed ? undefined : edge)
  const showCaption = $derived(!!current && !embedUrl)
  // A covered player or a clean screen cannot paint timeline children.
  const progressOnTimeline = $derived(nativeVideo && !!videoUrl && !videoError && !veiled && !clean && !concealVideo)

  let overlayEl: HTMLDivElement

  // During an animated swap the two nodes can mount, load and leave in any
  // order. Read readiness from the selected surface, never from its neighbour.
  function trackBox(node: HTMLDivElement, id: string) {
    boxes.set(id, node)
    return { destroy() { if (boxes.get(id) === node) boxes.delete(id) } }
  }

  function trackImage(node: PhotoSurface, id: string) {
    const loaded = node instanceof HTMLImageElement && node.complete && !!node.naturalWidth
    surfaces.set(id, { node, loaded })
    const off = on(node, 'load', () => {
      if (surfaces.get(id)?.node !== node) return
      if (node instanceof HTMLImageElement) node.classList.add('visible')
      surfaces.set(id, { node, loaded: true })
    })
    return { destroy() {
      off()
      if (surfaces.get(id)?.node === node) surfaces.delete(id)
    } }
  }

  type ImageSlide = {
    id: string; source: string; photo: ImagePhoto; title: string
    active: boolean; fit: boolean
  }

  function mountImage(host: HTMLSpanElement, slide: ImageSlide) {
    const { node, release } = displaySurface(slide.photo)
    const track = trackImage(node, slide.id)
    const failed = () => photoDisplayError(slide.source, slide.photo.src)
    const off = on(node, 'error', failed)
    function update({ active, fit, title }: ImageSlide) {
      const visible = node.complete && node.naturalWidth > 0
      node.alt = title
      node.className = ['viewer-photo', fit && 'fit', visible && 'visible'].filter(Boolean).join(' ')
      node.toggleAttribute('data-photo', active)
      node.toggleAttribute('data-region-photo', active && slide.photo.kind === 'large')
    }
    update(slide)
    host.append(node)
    if (node.complete && !node.naturalWidth) queueMicrotask(() => {
      if (node.parentNode === host) failed()
    })
    return { update, destroy() {
      off()
      track.destroy()
      release()
    } }
  }

  onMount(() => {
    const activation = new AbortController()
    if (safari) {
      for (const event of ['touchend', 'click', 'pointerup', 'keydown'])
        window.addEventListener(event, e => {
          if (e.isTrusted && nativeVideo && audible && !videoError) audio.activate()
        }, { signal: activation.signal })
    }
    const unlock = lockViewer(overlayEl, !finePointer)
    // These gestures must be able to cancel the browser's default scroll.
    const offMove = on(overlayEl, 'touchmove', swipeMove, { passive: false })
    const offWheel = on(overlayEl, 'wheel', e => {
      if (moreOpen && !e.ctrlKey) e.preventDefault()
      else wheel.handle(e, isZoomed, draggingTimeline)
    }, { passive: false })
    wake()
    if (!hints.notice && embedUrl) {
      if (finePointer && !readFlag(VIDEO_KEYS_HINT_KEY)) {
        writeFlag(VIDEO_KEYS_HINT_KEY, true)
        hints.flash('↑↓ 换帖 · 空格播放 · M 静音 · Esc 关闭', 4200)
      } else if (!finePointer && !readFlag(VIDEO_TOUCH_HINT_KEY)) {
        writeFlag(VIDEO_TOUCH_HINT_KEY, true)
        hints.flash('上下换帖 · 轻点播放或暂停', 3000)
      }
    } else if (!hints.notice && finePointer && !readFlag(KEYS_HINT_KEY)) {
      writeFlag(KEYS_HINT_KEY, true)
      hints.flash(() => gallery ? '↑↓ 换帖 · ←→ 图集 · Z 放大 · Esc 关闭' : '↑↓ 换帖 · Z 放大 · Esc 关闭', 4200)
    } else if (!hints.notice && !finePointer && !readFlag(TOUCH_HINT_KEY)) {
      writeFlag(TOUCH_HINT_KEY, true)
      hints.flash(() => gallery ? '上下换帖 · 左右浏览图集' : '上下换帖', 3000)
    }
    return () => {
      activation.abort()
      offMove()
      offWheel()
      unlock()
    }
  })

  onDestroy(wheel.destroy)

  function handleKeydown(event: KeyboardEvent) {
    // A button removed by a dialog action can leave the key target on body.
    if (diagnostics && document.querySelector('dialog:modal')) return
    const action = controls.shortcut(event, { isZoomed, photo: !embedUrl, video: playback === 'video' })
    switch (action) {
      case 'cancel': player?.cancelDrag(); break
      case 'fit':
        // Escape switches the browser to keyboard focus indicators. End
        // the zoom interaction without outlining the entire fitted photo.
        if (document.activeElement === photoBox) overlayEl.focus({ preventScroll: true })
        zoomOut()
        break
      case 'close': if (clean) reveal(); else close(); break
      case 'zoom': toggleZoom(); break
      case 'copy': void copyLink(); break
      case 'post': openPost(); break
      case 'mute': player?.toggleSound(); break
      case 'clean': toggleClean(); break
      case 'play': player?.togglePlay(); break
      case 'image-prev': shiftImage(-1); break
      case 'image-next': shiftImage(1); break
      case 'post-prev': shiftPost(-1); break
      case 'post-next': shiftPost(1); break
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

{#snippet playbackControls()}
  <div class="speed" class:locked={rateLocked}>
    {#if rateLocked}
      <button type="button" onclick={() => rateLocked = false}
        title="解锁倍速，恢复 {rate}×" aria-label="解锁倍速，恢复 {rate}×"><Lock aria-hidden="true" />2×</button>
    {:else}
      <select class:pointer-focus={speedPointer}
        onpointerdown={() => speedPointer = true} onblur={() => speedPointer = false}
        onkeydown={() => speedPointer = false}
        aria-label="播放速度" title="播放速度 · 长按 2×，下滑锁定"
        value={boosting ? 2 : rate} onchange={event => rate = Number(event.currentTarget.value)}>
        {#each [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2] as speed}
          <option value={speed}>{speed}×</option>
        {/each}
      </select>
      <span aria-hidden="true">{boosting ? 2 : rate}×</span>
    {/if}
  </div>
  <button class="icon-btn rm-press" onclick={() => player?.toggleSound()} title={audible ? '静音 (M)' : '打开声音 (M)'} aria-label={audible ? '静音' : '打开声音'}>
    {#if audible}<VolumeHigh />{:else}<VolumeOff />{/if}
  </button>
  <button type="button" class="icon-btn rm-press" onclick={toggleClean} title="清屏 (F) · 轻点画面恢复" aria-label="清屏">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" aria-hidden="true">
      <path d="M13 11l8-8m-7 0h7v7M11 13l-8 8m0-7v7h7" />
    </svg>
  </button>
{/snippet}

{#snippet pageProgress()}
  {#if !isZoomed && edge === 'loading'}
    <div class="edge-spinner" role="status" aria-label="正在加载更多">
      <span class="btn-spinner"></span>
    </div>
  {/if}
{/snippet}

<div
  class="overlay media-surface rm-toolbar"
  use:guardMediaTouch
  class:has-timeline={playback === 'video' && !videoError}
  class:chrome-off={chromeOff || draggingTimeline}
  class:idle={controls.idle}
  role="dialog"
  aria-modal="true"
  aria-label={title || '查看图片'}
  tabindex="-1"
  bind:this={overlayEl}
  style={pager.fade < 1 ? `background: rgb(0 0 0 / ${pager.fade})` : ''}
  onclickcapture={swallowClick}
  onpointerdowncapture={event => {
    ignoreClickUntil = 0
    controls.press(event.target)
  }}
  ontouchstart={event => {
    controls.press(event.target)
    swipeStart(event)
  }}
  ontouchend={swipeEnd}
  ontouchcancel={cancelTouch}
  onmousemove={wake}
>

  {#if !isZoomed}
    <Navigation
      showPosts={finePointer && !clean}
      firstPost={postIndex === 0}
      lastPost={edge === 'ended'}
      onpost={shiftPost}
      showArrows={finePointer && !clean && !!gallery}
      atStart={!gallery || gallery.at === 1}
      atEnd={!gallery || gallery.at === gallery.count}
      loading={edge === 'loading'}
      prev={() => shiftImage(-1)}
      next={() => shiftImage(1)}
    />
  {/if}

  <div {@attach lens} class="top-actions chrome rm-glass-before" class:photo-actions={!embedUrl} inert={clean}>
    {#if playback === 'video'}
      {#if !dockControls}{@render playbackControls()}{/if}
    {:else if !embedUrl}
      <button class="icon-btn original-size" class:active={originalSize}
        disabled={!imgLoaded || (!isZoomed && originalSize)} aria-label="1:1 原始大小" aria-pressed={originalSize}
        title={originalSize ? isZoomed ? '返回适屏大小' : '适屏已是 1:1' : '1:1 原始大小'} onclick={() => toggleZoom(true)}>1:1</button>
      <button
        class="icon-btn zoom-btn rm-press"
        class:active={isZoomed && !originalSize}
        disabled={!canStepZoom}
        onclick={() => toggleZoom()}
        title={zoomTitle}
        aria-label={zoomReturnsToFit ? '返回适屏大小' : '放大'}
      >
        {#if zoomReturnsToFit}<MagnifyMinus />{:else}<MagnifyPlus />{/if}
      </button>
    {/if}
    <button
      type="button"
      class="icon-btn more-btn rm-press"
      class:active={moreOpen}
      aria-label="更多"
      aria-expanded={moreOpen}
      aria-haspopup="menu"
      title="更多"
      onclick={toggleMore}
    >
      <DotsHorizontal />
    </button>
  </div>
  {#if moreOpen}
    <div
      {@attach lens} class="more-menu chrome rm-glass-before rm-menu"
      {@attach controls.menuMounted}
      role="menu"
      tabindex="-1"
      aria-label="更多操作"
    >
      {#if canShare}
        <button class="rm-glass-action" type="button" role="menuitem" tabindex="-1" onclick={() => { closeMore(); void copyLink(true) }}>
          <ShareVariant />
          分享
        </button>
      {:else}
        <button class="rm-glass-action" type="button" role="menuitem" tabindex="-1" onclick={() => { closeMore(); void copyLink() }}>
          <LinkVariant />
          复制链接
        </button>
      {/if}
      <a class="rm-glass-action" href={postUrl} target="_blank" rel="noopener noreferrer" role="menuitem" tabindex="-1" onclick={closeMore}>
        <Reddit />
        在 Reddit 打开原帖
      </a>
    </div>
  {/if}
  <button {@attach lens} class="icon-btn close-btn chrome rm-press rm-glass-before" inert={clean} onclick={() => close()}
    title={finePointer ? '关闭 (Esc)' : '返回'} aria-label={finePointer ? '关闭' : '返回'}>
    {#if finePointer}<Close />{:else}<ChevronLeft />{/if}
  </button>

  {#if isZoomed && !touch.previewing && detailFailed}
    <div class="detail-error rm-glass" role="status">原图细节加载失败
      <button class="rm-glass-action" type="button" onclick={() => { detailFailed = false; detailView?.retry() }}>重试</button>
    </div>
  {/if}

  <!-- Content. Video stays outside the transformed track: a transformed clip goes black on iPhone. -->
  <div class="stage" style:--view-height={viewH ? viewH + 'px' : undefined}>
  <div
    class="img-wrap"
    role="presentation"
    class:covering={waitingVideo}
    class:moving={pager.moving}
    class:zoomed={isZoomed}
    class:panning={zoom.panning}
    class:settling={pager.entering || pager.springing}
    style={pager.stageStyle}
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
    {#if !departing && side?.embedUrl && sideFrame}
      <div class="page" aria-hidden="true" style:transform={pager.sideShift}>
        <canvas class="slide" use:drawOverview={sideFrame.canvas}></canvas>
      </div>
    {/if}
    {#each covers as cover (cover.id)}
      <div class="page video-cover" aria-hidden="true" style:transform={cover.active ? '' : pager.sideShift}>
        {#if cover.url}
          {#key cover.url}
            <img class="slide" data-preview-id={diagnostics && !cover.active ? cover.id : undefined}
              class:loading-poster={cover.active} use:releaseImage src={cover.url}
              onload={event => {
                event.currentTarget.classList.add('painted')
                if (cover.active) diagnostics?.mark(cover.id, 'content')
              }} alt="" referrerpolicy="no-referrer" />
          {/key}
        {/if}
      </div>
    {/each}
    {#if showFrame && incoming}
      <canvas class="slide" use:drawOverview={incoming.canvas}></canvas>
    {/if}
    {#each pictures as item (item.id)}
      {@const active = item === current}
      {@const picture = active ? photo : sidePhoto}
      {@const source = item.fullUrl ?? item.url}
      {@const regional = picture?.kind === 'browser' || picture?.kind === 'large' ? picture : undefined}
      {@const size = regional ? fittedPhoto(regional.width, regional.height, viewW, viewH) : null}
      {#if picture && picture.kind !== 'error'}
        <div class:photo-box={active} class:page={!active} class:regional={active && !!regional}
          use:trackBox={item.id} inert={!active} aria-hidden={!active}
          role="button" tabindex={active ? 0 : -1} aria-pressed={active && isZoomed} aria-label={item.title || '图片'}
          onkeydown={photoKeydown}
          onclick={event => {
            event.stopPropagation()
            if (isZoomed) zoomOut()
            else zoomIn(event)
          }}
          style:transform={active ? undefined : pager.sideShift}
          style:--frame-w={size ? size.width + 'px' : undefined}
          style:--frame-h={size ? size.height + 'px' : undefined}>
          {#if picture.kind === 'browser'}
            <canvas class="overview" data-photo={active ? true : undefined} data-region-photo={active ? true : undefined}
              aria-label={item.title || '图片'} use:drawOverview={picture.overview} use:trackImage={item.id}
              class:visible={!active || imgLoaded} class:fit={!active || !isZoomed}
              onerror={() => photoDisplayError(source, picture.src)}>{item.title}</canvas>
          {:else}
            {#key picture.src}
              <span class="image-host" use:mountImage={{
                id: item.id, source, photo: picture, title: item.title, active,
                fit: !active || !isZoomed
              }}></span>
            {/key}
          {/if}
          {#if active && large && imgLoaded && imgEl && scrollContainer && pageVisible && (isZoomed || large.width * large.height <= 32_000_000)}
            <PhotoDetail bind:this={detailView} photo={large} image={imgEl} viewport={scrollContainer}
              fit={!isZoomed} suspended={touch.previewing} onFailure={() => detailFailed = true}
              onDrawn={diagnostics && (sample => diagnostics.detail(item.id, sample))} />
          {/if}
        </div>
      {/if}
    {/each}
  </div>
  {#each [0, 1] as index (index)}
    {@const leaving = index !== activeSlot && !!departing}
    {@const active = index === activeSlot && nativeVideo}
    {@const offsetY = leaving ? exitOffset : pager.verticalOffset ?? 0}
    <div bind:this={hosts[index]} class:media-layer={active || leaving} class:player={active}
      class:departing={leaving} class:failed={active && videoError}
      class:concealed={active && (concealVideo || (!videoUrl && !posterUrl))}
      aria-hidden={leaving} data-exit={leaving ? exitOffset : undefined}
      style:top={offsetY + 'px'} style:bottom={-offsetY + 'px'}></div>
  {/each}
  {#if nativeVideo}
    <div class="media-layer" class:concealed={concealVideo}
      style:top={(pager.verticalOffset ?? 0) + 'px'}
      style:bottom={-(pager.verticalOffset ?? 0) + 'px'}>
      <VideoPlayer {audio} pageProgress={progressOnTimeline ? pageProgress : undefined}
        nextVideo={scheduler.nextVideo} measure={diagnostics?.sound} host={hosts[activeSlot]} bind:this={player} ondenied={restoreSoundPlayer} {promoted} {soundOn} {rateLocked} rate={rateLocked ? 2 : rate}
        {videoUrl} {current} currentIndex={offset + postIndex} count={offset + catalog.count} {done}
        aspectWidth={current?.width ?? 0}
        aspectHeight={current?.height ?? 0}
        {finePointer} {clean} hidden={chromeOff} controls={dockControls ? playbackControls : undefined}
        onsound={enabled => {
          soundOn = enabled
          writeFlag(SOUND_KEY, enabled)
        }}
        onhold={() => { touch.cancelTouch(); markGesture() }}
        onlock={() => { rateLocked = true; if (!clean) reveal() }}
        onreset={() => { rateLocked = false; rate = 1 }}
        ontogglechrome={view.toggleChrome}
        onbegin={controls.stopIdle}
        onwake={() => wake()} onreveal={reveal} />
    </div>
  {:else if embedUrl && lookupFailed && !pager.moving}
    <div class="detail-error rm-glass" role="alert">
      {playback === 'failed' ? '视频加载失败' : '视频不可用，可能已被删除'}
      {#if playback !== 'gone'}
        <button type="button" onclick={() => syncPlayback(playbackSlug, true)}>重新加载</button>
      {/if}
      {#if playback !== 'failed'}
        <a href={shareUrl} target="_blank" rel="noopener noreferrer">在 Redgifs 打开</a>
      {/if}
    </div>
  {/if}
  </div>

  {#if !embedUrl && photo?.kind === 'error' && !pager.moving}
    <div class="photo-error rm-glass" role="status">
      <span>{photo.message}</span>
      <button class="rm-glass-action" type="button" onclick={() => retryPhoto(url)}>重新加载图片</button>
    </div>
  {:else if spinnerFor && spinnerFor === current?.id && pendingMedia && !pager.moving}
    <div class="spinner" class:clip-spinner={!!embedUrl} role="status"
      aria-label={embedUrl ? '正在加载视频' : '正在加载图片'}></div>
  {/if}
  {#if !progressOnTimeline}
    <div class="viewer-footer">
      {@render pageProgress()}
      {#if showCaption}
        <Caption {current} {gallery} number={offset + postIndex + 1} count={offset + catalog.count} {done} zoomed={isZoomed} hidden={chromeOff} />
      {/if}
    </div>
  {/if}
  <div class="feedback">
    {#if diagnostics && tools}
      <tools.Panel {diagnostics} {clipboard} hidden={chromeOff || draggingTimeline || moreOpen} />
    {/if}
    <div class="notices">
      {#if isZoomed && huge && !touch.previewing && detailView?.status.loading}
        <div class="hint refining rm-glass" role="status">正在加载原图细节</div>
      {:else if hints.text}
        <div class="hint rm-glass" class:edge-notice={hints.edgeHint} role="status">{hints.text}</div>
      {/if}
      <Toast viewer />
    </div>
  </div>
</div>

<style lang="scss">
  .overlay {
    position: fixed;
    inset: 0;
    z-index: var(--layer-viewer);
    background: #000;
    /* Media stays full-bleed. Only the status UI participates in these
       rows. A tall notice can displace a spinner without resizing a photo. */
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(min-content, 1fr) auto minmax(min-content, 1fr);
    place-items: center;
    cursor: default;
    touch-action: none;
    overscroll-behavior: none;
    outline: none;
    /* 视频在这一层里面。给它做淡入或位移，iPhone 上画面会黑。 */
  }

  .has-timeline {
    -webkit-user-select: none;
    user-select: none;
    -webkit-touch-callout: none;
  }

  .image-host { display: contents; }
  .photo-box { display: flex; flex: none; }
  .img-wrap .photo-box.regional {
    display: grid;
    position: relative;
    flex: none;
  }
  .photo-error, .detail-error {
    color: var(--foreground-color);
    --glass-floor: 60%;
    padding: 0.75rem;
    border-radius: 0.8rem;
    font-size: 0.875rem;
    text-align: center;
    z-index: 5;
  }
  .photo-error, .spinner {
    grid-area: 2 / 1;
    margin-block: var(--space-s);
    max-width: calc(100% - 2rem);
    box-sizing: border-box;
  }
  .viewer-footer {
    grid-area: 3 / 1;
    place-self: end stretch;
    z-index: 9;
    pointer-events: none;
  }
  .viewer-footer:has(> .edge-spinner:only-child) { padding-bottom: calc(1rem + env(safe-area-inset-bottom)); }
  .edge-spinner {
    display: grid;
    place-items: center;
    pointer-events: none;
    padding-bottom: var(--space-xs);
  }
  .btn-spinner {
    width: 1rem;
    height: 1rem;
    border: 2px solid rgb(255 255 255 / 25%);
    border-top-color: var(--accent-color);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }
  .detail-error button:not(.rm-glass-action), .detail-error a { min-height: var(--tap); color: inherit; padding: 0.5rem 0.8rem; background: none; border: 0; font: inherit; font-weight: 600; cursor: pointer; }
  .detail-error a { display: inline-flex; align-items: center; text-decoration: none; }
  .detail-error {
    position: absolute;
    bottom: 12%;
  }

  .stage {
    position: absolute;
    inset: 0;
    overflow: hidden;
  }

  .page {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
  }

  .player {
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }

  .player :global(.rg-player) {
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
    &:not(:global(.sized)) { visibility: hidden; }
  }

  .media-layer {
    position: absolute;
    inset: 0;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: center;

    &.failed :global(video) { visibility: hidden; }
    &.departing {
      pointer-events: none;
      :global(video) { display: block; object-fit: contain; max-width: 100%; max-height: 100%; }
    }
    &.concealed {
      visibility: hidden;
      pointer-events: none;
    }
  }

  /* ── Scroll / content container ── */
  .img-wrap {
    position: absolute;
    inset: 0;
    display: flex;
    align-items: center;
    justify-content: center;
    overflow: visible;
    cursor: default;
    overscroll-behavior: none;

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
    :global {
      img.viewer-photo, canvas.overview {
        display: block;
        flex: none;
        opacity: 0;
        user-select: none;
        -webkit-user-drag: none;

        &.visible { opacity: 1; }

        // Normal: fit the viewport, zoom-in cursor
        &.fit {
          max-width: 100vw;
          max-height: var(--view-height, 100dvh);
          width: var(--frame-w, auto);
          height: var(--frame-h, auto);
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
    }

    &.panning :global(img.viewer-photo:not(.fit)) {
      cursor: grabbing;
    }

    // Keep the player in the compositor under the cover until presentation.
    &.covering { z-index: 3; pointer-events: none; }
    .video-cover { background: #1a1c20; }
    .video-cover img:global(.painted), canvas.slide { background: #000; }

    img.slide, canvas.slide {
      opacity: 1;
      width: 100%;
      height: 100%;
      object-fit: contain;
    }
  }

  /* ── Spinner ── */
  .spinner {
    z-index: 3;
    pointer-events: none;
    box-sizing: border-box;
    width: 1.6rem;
    height: 1.6rem;
    border: 2px solid rgba(255,255,255,0.2);
    border-top-color: #fff;
    border-radius: 50%;
    filter: drop-shadow(0 1px 2px rgb(0 0 0 / 45%));
    animation: spin 0.8s linear infinite, enter 0.1s ease-out;
  }
  @keyframes spin { to { transform: rotate(360deg); } }

  .overlay {
    --lb-btn: var(--float-face);
    --face-inset: 0px;
    --lb-top: calc(10px + env(safe-area-inset-top));
    --lb-right: calc(12px + env(safe-area-inset-right));
  }
  @media (pointer: coarse) {
    .overlay {
      --lb-btn: var(--tap);
      --face-inset: calc((var(--tap) - var(--float-face)) / 2);
    }
  }

  .more-menu ~ .feedback .notices,
  .feedback:has(:global(.diagnostics section)) .hint:not(.edge-notice, .refining),
  .has-timeline.chrome-off .hint:not(.edge-notice) { display: none; }

  .top-actions, .close-btn {
    position: fixed;
    top: var(--lb-top);
    z-index: 10;
    border-radius: 999px;
    animation: enter 0.18s ease;
    &::before { inset: var(--face-inset); }
  }

  .top-actions {
    right: calc(var(--lb-right) + var(--lb-btn) + 8px);
    display: flex;
    transition: opacity 0.25s;
    .original-size { font: 600 13px/1 var(--font-sans); font-variant-numeric: tabular-nums; }
  }
  .photo-actions {
    .zoom-btn {
      position: relative;
      margin-right: 8px;
      &::after {
        content: '';
        position: absolute;
        right: -4px;
        height: 16px;
        width: 1px;
        background: var(--glass-line);
      }
    }
  }
  .close-btn { right: var(--lb-right); }
  .more-menu {
    position: fixed;
    top: calc(var(--lb-top) + var(--lb-btn) - var(--face-inset) + 8px);
    right: calc(var(--lb-right) + var(--lb-btn) + 8px);
    z-index: 12;
    display: flex;
    flex-direction: column;
    min-width: 12.5rem;
    padding: 0.3rem;
    border-radius: 14px;
    color: var(--foreground-color);
    button, a {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding: 0 0.8rem;
      border-radius: 10px;
      font: 600 0.9rem/1.2 var(--font-sans);
      text-decoration: none;
      :global(svg) { width: 1.15rem; height: 1.15rem; }
    }
  }
  @media (pointer: coarse) {
    .top-actions { right: var(--lb-right); }
    .close-btn { right: auto; left: calc(12px + env(safe-area-inset-left)); }
    .more-menu { right: calc(var(--lb-right) + var(--face-inset)); }
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--lb-btn);
    height: var(--lb-btn);
    box-sizing: border-box;
    // Feedback stays inside the visible glass, not the larger tap area.
    padding: var(--face-inset);
    border: 0;
    border-radius: 50%;
    background: content-box transparent;
    color: var(--foreground-color);
    cursor: pointer;
    transition: opacity 0.15s, background-color 0.15s;
    text-decoration: none;
    :global(svg) { width: var(--icon); height: var(--icon); }
    @media (pointer: coarse) {
      &.close-btn :global(svg) { width: 24px; height: 24px; }
    }
    &:disabled { opacity: 0.48; cursor: default; }
    &:enabled:active:not(.active) { background-color: var(--glass-pressed); }
    &:focus-visible { outline-color: currentColor; outline-offset: -5px; }
    &.active {
      background: var(--control-face);
      background-clip: content-box;
      padding: calc(var(--face-inset) + 2px);
      &:disabled { opacity: 0.8; }
      @media (forced-colors: active) { outline: 2px solid Highlight; }
    }
    @media (hover: hover) and (pointer: fine) {
      &:hover:not(:disabled, .active, :active) { background-color: var(--glass-line); }
    }
  }

  // Keep the native picker and the unlock button on the same transparent footprint.
  .speed {
    position: relative;
    width: 48px;
    height: var(--lb-btn);
    display: grid;
    place-items: center;
    font: 650 14px/1 var(--font-sans);
    font-variant-numeric: tabular-nums;
    color: var(--foreground-color);
    select, button {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      margin: 0;
      padding: 0;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: inherit;
      cursor: pointer;
      font: inherit;
    }
    select, button { -webkit-tap-highlight-color: transparent; }
    select { opacity: 0; }
    span { pointer-events: none; }
    button { display: flex; gap: 2px; align-items: center; justify-content: center; }
    :global(svg) { width: 13px; height: 13px; }
    button:focus-visible, select:focus-visible:not(.pointer-focus) + span {
      outline: 2px solid currentColor;
      outline-offset: 2px;
      border-radius: 6px;
    }
    button:focus-visible { outline-offset: -4px; border-radius: 999px; }
    &:active > :is(button, span) { opacity: 0.68; }
  }
  :global(.playback-tools) {
    .speed { width: 50px; height: var(--tap); font-size: 15px; box-sizing: border-box; }
    // Centre the text in the visible glass, clear of its rounded end.
    .speed, .speed button { padding-left: var(--face-inset); }
    // Pin the lock, so wider digits in another font cannot push it into that end.
    .speed button { justify-content: flex-start; padding-left: calc(var(--face-inset) + 6px); }
    .icon-btn {
      width: var(--tap);
      height: var(--tap);
      :global(svg) { width: var(--icon-small); height: var(--icon-small); }
    }
  }

  .overlay.idle,
  .overlay.idle :global(*) {
    cursor: none !important;
  }

  /* Reserve the toolbar row. An open measurement panel and the current
     notice share the remaining width, wrapping below the actual panel. */
  .feedback {
    position: relative;
    grid-area: 1 / 1;
    place-self: start stretch;
    margin: var(--lb-top) var(--lb-right) 0 calc(12px + env(safe-area-inset-left));
    z-index: 11;
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--space-s);
    --status-offset: calc(var(--tap) + 10px);
    padding-top: var(--status-offset);
    pointer-events: none;
  }

  .notices {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    justify-items: center;
    flex: 1 0 min(100%, 11rem);
    min-width: 0;
    gap: var(--space-s);
  }
  .hint {
    width: max-content;
    box-sizing: border-box;
    max-width: 100%;
    padding: 0.45rem 0.65rem;
    border-radius: 999px;
    --glass-floor: 62%;
    color: var(--foreground-color);
    font-size: 0.82rem;
    font-weight: 600;
    text-align: center;
    text-wrap: balance;
    animation: hintIn 0.22s var(--ease-out);
  }

  .hint.refining { animation-delay: 400ms; animation-fill-mode: backwards; }

  @media (orientation: landscape) and (max-height: 420px) {
    .feedback { --status-offset: calc(var(--tap) + 4px); }
    .notices { gap: 4px; }
    .hint { padding-block: var(--space-xs); }
    .photo-error { padding-block: 2px; margin-block: 2px; }
  }
  @media (orientation: landscape) and (max-height: 360px) {
    .overlay:has(:global(.diagnostics section)) { --title-lines: 1; }
  }

  @keyframes hintIn {
    from { opacity: 0; transform: translateY(-6px); }
  }

  /* Tap (touch) or a resting mouse (desktop) hides everything but the picture. */
  .overlay.chrome-off .chrome {
    opacity: 0;
    pointer-events: none;
  }

  @keyframes enter {
    from { opacity: 0; }
  }
</style>
