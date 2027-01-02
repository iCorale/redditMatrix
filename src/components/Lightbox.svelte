<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import { on } from 'svelte/events'

  import Lock from '~icons/mdi/lock'
  import ViewerToolbar, { playbackActions, soundAction } from './lightbox/ViewerToolbar.svelte'
  import Caption from './lightbox/Caption.svelte'
  import Picker from './lightbox/Picker.svelte'
  import PhotoTools from './lightbox/PhotoTools.svelte'
  import { createPhotoPicker } from './lightbox/photoPicker.svelte'
  import { backdrop, checks } from '@store/backdrop.svelte'
  import Navigation from './lightbox/Navigation.svelte'
  import { createViewerHints } from './lightbox/hints.svelte'
  import { SOUND_KEY, type AudioSession } from '@utils/viewer/audioSession'
  import { safari } from '@utils/viewer/playbackRate'
  import { bufferAt, delayFeedback } from '@utils/viewer/playback'
  import { createMediaScheduler } from '@utils/viewer/mediaScheduler'
  import { createVideoStage } from './lightbox/videoStage.svelte'
  import type { DeepVisit } from '@utils/viewer/deepVisit'
  import type { SwitchInput } from '@utils/viewer/diagnostics'
  import { createVideoLookup, previewCover } from './lightbox/videoLookup.svelte'
  import { advance, mediaWindow, type Travel } from '@utils/viewer/window'
  import { guardMediaTouch, releaseImage } from '@utils/actions'
  import { readPreference, writePreference } from '@utils/preferences'
  import VideoPlayer from './VideoPlayer.svelte'
  import { viewerEdge, type PagePhase, type RequestKind } from '@utils/feed/paging'
  import { galleryName, type AlbumPositions, type PostIndex } from '@utils/viewer/posts'
  import { createWheel } from '@utils/viewer/wheel'
  import { createViewerControls } from './lightbox/controls.svelte'
  import Toast from './Toast.svelte'
  import { createViewerTouch } from '@utils/viewer/touch.svelte'
  import { swipeTiming } from '@utils/viewer/transition'
  import { lockViewer } from '@utils/viewer/modal'
  import { createPhotoZoom } from '@utils/viewer/photoZoom.svelte'
  import { fittedPhoto } from '@utils/viewer/zoom'
  import { drawOverview } from '@utils/photo/browser'
  import { createPhotoStage } from './lightbox/photoStage.svelte'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { watchPhoto, retryPhoto, photoDisplayError, photoPrepared, restrictFullDecode, type Photo } from '@utils/photo/photos'
  import PhotoDetail from './PhotoDetail.svelte'
  import type { ClipboardSession } from './lightbox/clipboard'

  interface Props {
    clipboard: ClipboardSession
    audio: AudioSession
    visit?: DeepVisit
    tools?: typeof import('./lightbox/diagnosticTools')
    catalog: PostIndex
    opened: AlbumPositions
    recent: string[]
    seen?: ReadonlySet<string>
    inverse: boolean
    onshown?: (id: string, gallery?: string) => void
    offset: number
    currentIndex: number
    onindexchange: (index: number, local?: boolean) => boolean
    phase: PagePhase
    busy: RequestKind
    onedge: () => void
    onclose: (request: { gesture?: 'wheel' | 'drag' }) => void
  }

  let {
    clipboard, audio, tools, visit: providedVisit, catalog, opened, recent, seen, inverse, onshown, offset, currentIndex, onindexchange,
    phase, busy, onedge, onclose
  }: Props = $props()

  // The closing overlay and its successor can briefly coexist during a
  // history traversal. Keep each attachment bound to its own visit.
  const visit = untrack(() => providedVisit)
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
  const embedUrl = $derived(current?.embedUrl ?? '')
  const paper = $derived(embedUrl ? '0 0 0' : backdrop.rgb)
  const lookup = createVideoLookup(() => current, id => diagnostics?.mark(id, 'lookup'))
  const { playback, failed: lookupFailed, videoUrl, posterUrl } = $derived(lookup)
  const photoStore = $derived(watchPhoto(embedUrl ? '' : url, PHOTO_PRIORITY.lightbox))
  const photo = $derived($photoStore)
  const large = $derived(photo?.kind === 'large' || photo?.kind === 'browser' ? photo : undefined)
  const huge = $derived(!!large && restrictFullDecode(large.width, large.height))
  let detailView = $state.raw<ReturnType<typeof PhotoDetail>>()
  let pageVisible = $state(!document.hidden)
  const photos = createPhotoStage(photoDisplayError, visit?.summary)
  const { trackBox, trackImage, mountImage } = photos
  const photoBox = $derived(photos.box(current?.id))
  const surface = $derived(photos.surface(current?.id))
  const imgEl = $derived(surface?.node)
  const imgLoaded = $derived(!!surface?.loaded)
  const shareUrl = $derived(embedUrl ? embedUrl.replace('/ifr/', '/watch/') : url)
  const postUrl = $derived(current ? `https://www.reddit.com${current.permalink || `/comments/${current.postName.replace(/^t3_/, '')}/`}` : '')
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

  let ignoreClickUntil = 0
  let viewW = $state(0)
  let viewH = $state(0)

  const wheel = createWheel({
    markGesture,
    image: dir => shiftImage(dir, 'wheel'),
    post: dir => shiftPost(dir, 'wheel')
  })
  function markGesture() {
    ignoreClickUntil = performance.now() + 400
  }

  // A pointer press may last longer than the gesture click guard. A new
  // press always starts fresh, including a second tap on the same pixel.
  let dismissedMenu = false
  function pointerDown(event: PointerEvent) {
    ignoreClickUntil = 0
    dismissedMenu = event.pointerType !== 'touch' && controls.press(event.target)
    if (dismissedMenu) event.stopPropagation()
  }

  function touchDown(event: TouchEvent) {
    dismissedMenu = controls.press(event.target)
    if (!dismissedMenu) return
    // Intercept before the video's hold/tap recognizer. Let move and end
    // reach the pager so dragging from the same spot can still change posts.
    if (event.cancelable) event.preventDefault()
    event.stopPropagation()
    swipeStart(event, true)
  }

  function swallowClick(event: MouseEvent) {
    if (event.detail === 0 || (!dismissedMenu && performance.now() >= ignoreClickUntil)) return
    dismissedMenu = false
    ignoreClickUntil = 0
    event.preventDefault()
    event.stopPropagation()
  }

  function go(index: number, animateVideo: boolean, input: SwitchInput, local = false) {
    const previous = currentIndex
    const previousPost = postIndex
    // Read the old slide before requesting a move. Only commit the preview
    // if the session accepts it, so a rejected move keeps its keyed image.
    const before = { hadFirstFrame: !!player?.status.hasFirstFrame, poster: covers.find(cover => cover.active) }
    const start = import.meta.env.DEV || diagnostics ? performance.now() : 0
    if (!onindexchange(index, local)) return false
    if (!local) picker.leave()
    visit?.switched()
    if (catalog.postOf[index] !== previousPost) hints.leavePost()
    const leaving = posts[previous]
    const target = posts[index]
    const postDelta = catalog.postOf[index] - previousPost
    const transfer = stage.switchTo(leaving, target, animateVideo, before, start, scheduler.take)
    const video = !!target.embedUrl
    if (import.meta.env.DEV || diagnostics) {
      const photo = video ? undefined : photos.surface(target.id)
      const prepared = video ? !!transfer?.prepared : !!photo?.loaded || photoPrepared(target.fullUrl ?? target.url)
      handoff = { id: target.id, at: start, prepared, video }
      if (tools && diagnostics) diagnostics.begin(target.id, start, {
        scope: postDelta ? 'post' : 'gallery', input,
        direction: (postDelta || index - previous) > 0 ? 'next' : 'previous',
        from: leaving.embedUrl ? 'video' : 'image',
        viewport: `${viewW}×${viewH}@${pixelRatio}`
      }, tools.handover(target, start, {
        prepared, ready: transfer?.readyStateAtTake, ahead: transfer && bufferAt(transfer.node)?.media,
        visible: tools.visiblePreview(video ? videoPreview(target.id) : photo?.loaded ? photo.node : undefined)
      }))
    }
    travel = advance(travel, previous, index, postDelta)
    controls.changed(video)
    zoomOut()
    return true
  }

  function shiftImage(dir: -1 | 1, input: SwitchInput = 'button') {
    touch.step('x', dir, input)
  }

  function shiftPost(dir: -1 | 1, input: SwitchInput = 'button') {
    touch.step('y', dir, input)
  }

  let pixelRatio = $state(1)
  let scrollContainer = $state.raw<HTMLDivElement>()
  const view = {
    visit,
    get image() { return imgEl },
    get box() { return photoBox },
    get viewport() { return scrollContainer },
    get large() { return large },
    get huge() { return huge },
    get loaded() { return imgLoaded },
    get width() { return viewW },
    get height() { return viewH },
    get ratio() { return pixelRatio },
    cancelVideoPress() { player?.cancelPress() },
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
          { backgroundColor: `rgb(${paper} / ${pager.fade})` },
          { backgroundColor: to ? 'transparent' : `rgb(${paper})` }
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
  const isZoomed = $derived(zoom.levels.isZoomed)

  const touch = createViewerTouch(view, zoom)
  const { pager, swipeStart, swipeMove, swipeEnd, cancelTouch } = touch

  const exitOffset = $derived(-travel.posts * viewH)
  const hosts: HTMLDivElement[] = []
  const nativeVideo = $derived(!!embedUrl && !lookupFailed)
  const waitingForFrame = $derived(nativeVideo && !videoError && !player?.status.hasFirstFrame)
  const stage = createVideoStage({
    resources: visit?.summary,
    get id() { return current.id },
    get player() { return player },
    get sound() { return soundOn },
    get entering() { return pager.entering },
    get waitingForFrame() { return waitingForFrame },
    get failed() { return videoError },
    revealed(id) { diagnostics?.mark(id, 'revealed') }
  })
  const { slot: activeSlot, departing, selection, incoming, retainCover } = $derived(stage)
  const scheduler = createMediaScheduler(stage.warm, () => { knownClips++ }, visit?.summary)
  onDestroy(scheduler.clear)

  function setSound(enabled: boolean) {
    // A failed lookup has no player. Changing the preference there or
    // after a file error cannot grant playback permission to a surface.
    if (!enabled || (player && !videoError)) stage.selectSoundPlayer(enabled)
    soundOn = enabled
    writeFlag(SOUND_KEY, enabled)
  }

  function toggleSound() {
    if (player) player.toggleSound()
    else if (lookupFailed && playback !== 'gone') setSound(!soundOn)
  }
  $effect(() => {
    if (!nativeVideo || !audible || videoError) audio.suspend()
  })
  const swipeTarget = $derived(pager.verticalTarget == null ? undefined : posts[pager.verticalTarget])
  const draggingPost = $derived(pager.draggingPost)
  const settled = $derived(!pager.moving || (pager.entering && !!travel.intent))
  let ended = $state(false)
  const viewerActive = $derived(!ended && pageVisible && !isZoomed && !pager.dismissing)
  $effect(() => {
    const decodedPlayer = embedUrl && player?.status.decoded ? player : undefined
    scheduler.sync({
      window: windowMedia, active: viewerActive, settled, dragging: draggingPost, swipe: swipeTarget,
      sound: soundOn, unplayable: lookupFailed, failed: videoError,
      photoAvailable: !!photo && photo.kind !== 'error',
      decoded: embedUrl ? !!decodedPlayer : imgLoaded,
      playback: decodedPlayer?.status.playback,
      player: decodedPlayer?.surface()
    })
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
  const sidePreview = $derived(sideId ? stage.preview(sideId) : undefined)
  const sideFrame = $derived(sidePreview?.frame)
  const showFrame = $derived(retainCover && incoming?.id === current?.id)
  const concealVideo = $derived(pager.horizontalSlide && !waitingForFrame)
  // Keep the keyed preview in the track when it becomes the active poster.
  // Recreating an img can leave a gap even with a cached response.
  const covers = $derived.by(() => {
    const items = []
    if (current && embedUrl && !showFrame && (retainCover || videoError || lookupFailed))
      items.push({ id: current.id, url: posterUrl, active: true })
    if (!departing && side?.embedUrl && !sideFrame && side.id !== current?.id) {
      const url = sidePreview?.poster?.url ?? previewCover(side)
      items.push({ id: side.id, url, active: false })
    }
    return items
  })

  // The slide lasts longer than the feedback delay. Count only time spent
  // waiting on a stationary slide, including resolution and first-frame decode.
  const pendingMedia = $derived(embedUrl
    ? nativeVideo && !videoError && (!videoUrl || !player || player.status.waiting)
    : !imgLoaded && photo?.kind !== 'error')
  const canSignal = $derived(!ended && pageVisible && !pager.moving)
  const picker = createPhotoPicker({
    get catalog() { return catalog },
    get index() { return currentIndex },
    get offset() { return offset },
    get recent() { return recent },
    shown(id) {
      if (current?.id === id) onshown?.(id, galleryName(current))
    },
    get active() { return !ended && pageVisible && !embedUrl && !pager.dismissing },
    get ready() { return imgLoaded && canSignal },
    interrupt: touch.interrupt,
    select(index) {
      const id = posts[index]?.id
      if (!go(index, false, 'button', true)) return false
      // The dialog's trigger belongs to the previous image. On selection
      // restore keyboard scope only if no newer control has taken focus.
      void tick().then(() => {
        if (!ended && current?.id === id && document.activeElement === document.body)
          overlayEl.focus({ preventScroll: true })
      })
      return true
    }
  })
  // A warmed clip may already have data and a playing event behind the
  // poster. Only the settled, uncovered current player earns a footprint.
  let notedVideo: string | undefined
  $effect(() => {
    const id = current?.id
    if (notedVideo !== id) notedVideo = undefined
    if (!onshown || !id || notedVideo || !nativeVideo || !canSignal || pager.dismissing ||
      concealVideo || retainCover || !player?.status.playing) return
    const node = player.surface()
    const frame = requestAnimationFrame(() => {
      if (id !== current?.id || node !== player?.surface() || !player.status.playing ||
        node.paused || !node.isConnected || document.hidden || retainCover || !canSignal) return
      notedVideo = id
      onshown?.(id)
    })
    return () => cancelAnimationFrame(frame)
  })

  // 1:1 describes scale, even while an ordinary photo is still decoding.
  // Delay the announcement itself so reduced motion doesn't bypass the wait.
  let refining = $state(false)
  $effect(() => {
    refining = false
    if (!isZoomed || !canSignal || touch.previewing || !detailView?.status.loading) return
    const timer = setTimeout(() => { refining = true }, 400)
    return () => clearTimeout(timer)
  })
  let spinnerFor = $state<string>()
  $effect(() => {
    const id = current?.id
    spinnerFor = undefined
    if (!id || !pendingMedia || !canSignal) return
    return delayFeedback(() => {
      if (id !== current?.id || !pendingMedia || !canSignal || document.hidden) return
      spinnerFor = id
      diagnostics?.mark(id, 'spinner')
    })
  })

  if (visit) {
    $effect(() => {
      if (lookupFailed || videoError || photo?.kind === 'error') visit.firstFrame(true, false)
      else if (embedUrl ? player?.status.hasFirstFrame : imgLoaded)
        visit.firstFrame(false, !!embedUrl && typeof player?.surface().requestVideoFrameCallback !== 'function')
    })
  }

  // Local diagnostics only. Never log media identifiers, addresses or titles.
  // A late recorder starts empty. Only go() can begin a complete sample.
  const diagnostics = $derived(tools?.createViewerDiagnostics(visit?.summary))
  $effect(() => diagnostics?.finish)
  function videoPreview(id: string) {
    const node = scrollContainer?.querySelector<HTMLImageElement | HTMLCanvasElement>('[data-preview-id].painted')
    return node?.dataset.previewId === id ? node : undefined
  }
  // A keyed poster loaded offscreen during a drag won't fire load again
  // when it becomes the active cover. Keep an earlier visible zero intact.
  $effect(() => {
    const sample = handoff
    if (sample?.video && diagnostics && scrollContainer?.querySelector('.loading-poster.painted'))
      untrack(() => diagnostics?.mark(sample.id, 'content'))
  })
  function startRetry(lookup = false) {
    // Unmeasured first posts and switches before the optional import stay out.
    if (diagnostics?.retry(current.id, !!embedUrl && !!scrollContainer?.querySelector('.loading-poster.painted'), lookup))
      handoff = { id: current.id, at: performance.now(), prepared: false, video: !!embedUrl }
  }

  function retryVideo() {
    startRetry(lookupFailed)
    if (lookupFailed) lookup.retry()
    else player?.retryVideo()
  }

  let handoff = $state.raw<{ id: string; at: number; prepared: boolean; video: boolean }>()
  $effect(() => {
    const sample = handoff
    if (!sample || sample.id !== current?.id) return
    const report = (event: string, outcome?: 'failed' | 'unavailable') => {
      if (sample !== handoff) return
      if (import.meta.env.DEV)
        console.debug('[viewer]', { event, preparedAtRelease: sample.prepared, elapsedMs: Math.round(performance.now() - sample.at) })
      // The binding records its own presentation synchronously, including
      // subsequent authorization replacements in this very same attempt.
      if (!sample.video || outcome) diagnostics?.mark(sample.id, outcome ?? 'frame')
      handoff = undefined
    }
    if (!sample.video) {
      const failed = photo?.kind === 'error'
      if (!imgLoaded && !failed) return
      if (failed) return report('image-failed', 'failed')
      return report('image-ready')
    }
    if (lookupFailed) return report('lookup-' + playback, playback === 'failed' ? 'failed' : 'unavailable')
    if (!player || !videoUrl) return
    if (videoError) return report('video-failed', 'failed')
    const node = player.surface()
    const frames = typeof node.requestVideoFrameCallback === 'function'
    // The player rejects early metadata callbacks. Share its first valid
    // presentation with the stage instead of running another frame loop.
    if (player.status.hasFirstFrame) report(frames ? 'video-frame' : 'video-ready')
  })

  export function isRevealingGrid() {
    return pager.revealing
  }

  // Browser Back and explicit close share this boundary. A drag still
  // needs its release geometry until the grid takes the surface back.
  export function endSession() {
    ended = true
    picker.leave()
    overlayEl.inert = true
    lookup.stop()
    if (!pager.dismissing) touch.interrupt()
    else touch.resetTap()
    player?.endSession()
    rateLocked = false
    rate = 1
    controls.stopIdle()
    wheel.destroy()
    handoff = undefined
    diagnostics?.finish()
  }

  function close(gesture?: 'wheel' | 'drag') {
    onclose({ gesture })
  }

  const finePointer =
    typeof window !== 'undefined' && window.matchMedia('(hover: hover) and (pointer: fine)').matches
  const canShare = !finePointer && typeof navigator !== 'undefined' && typeof navigator.share === 'function'
  const dockControls = $derived(!finePointer || viewW < 720)
  const controls = createViewerControls({
    finePointer,
    get docked() { return dockControls },
    get mediaId() { return current.id },
    get root() { return overlayEl },
    get draggingTimeline() { return draggingTimeline },
    get videoError() { return videoError || lookupFailed },
    get obscured() { return pager.revealing || (boosting && lockProgress > 0) },
    resetTap: touch.resetTap
  })
  const { wake, reveal, toggleClean } = controls
  const { clean, menu: moreOpen, hidden: chromeOff } = $derived(controls)
  const resumeVideo = $derived(nativeVideo && !!videoUrl && !videoError && !clean && !moreOpen && canSignal && player?.status.prompt)
  const toolbarHidden = $derived(chromeOff || draggingTimeline)
  const hints = createViewerHints(() => isZoomed ? undefined : edge)
  const showCaption = $derived(!!current && !embedUrl)
  // Controls paint over the cover. Only a hidden or unmounted timeline
  // needs the separate footer to keep pagination visible.
  const progressOnTimeline = $derived(nativeVideo && !!videoUrl && !videoError && !clean && !pager.horizontalSlide)

  let overlayEl: HTMLDivElement

  onMount(() => {
    const activation = new AbortController()
    if (safari) {
      for (const event of ['touchend', 'click', 'pointerup', 'keydown'])
        window.addEventListener(event, e => {
          if (!ended && e.isTrusted && nativeVideo && audible && !videoError) audio.activate()
        }, { signal: activation.signal })
    }
    const unlock = lockViewer(overlayEl, !finePointer)
    // These gestures must be able to cancel the browser's default scroll.
    const offStart = on(overlayEl, 'touchstart', touchDown, { capture: true, passive: false })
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
      offStart()
      offMove()
      offWheel()
      unlock()
    }
  })

  onDestroy(wheel.destroy)

  function handleKeydown(event: KeyboardEvent) {
    if (ended) return
    // A button removed by a dialog action can leave the key target on body.
    if (picker.mode || (diagnostics && document.querySelector('dialog:modal'))) return
    const action = controls.shortcut(event, {
      isZoomed, photo: !embedUrl, video: playback === 'video' || (lookupFailed && playback !== 'gone')
    })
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
      case 'mute': toggleSound(); break
      case 'clean': toggleClean(); break
      case 'play': player?.togglePlay(); break
      case 'image-prev': shiftImage(-1, 'keyboard'); break
      case 'image-next': shiftImage(1, 'keyboard'); break
      case 'post-prev': shiftPost(-1, 'keyboard'); break
      case 'post-next': shiftPost(1, 'keyboard'); break
    }
  }
</script>

<svelte:document onvisibilitychange={() => {
  pageVisible = !document.hidden
  diagnostics?.visibility(document.hidden)
}} />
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
      <button type="button" data-playback-action="unlock" onclick={() => rateLocked = false}
        title="解锁倍速，恢复 {rate}×" aria-label="解锁倍速，恢复 {rate}×"><Lock aria-hidden="true" />2×</button>
    {:else}
      <select data-playback-action="speed" class:pointer-focus={speedPointer}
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
  {@render playbackActions(audible, toggleSound, toggleClean)}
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
  class:chrome-off={toolbarHidden}
  class:idle={controls.idle}
  role="dialog"
  aria-modal="true"
  aria-label={title || '查看图片'}
  tabindex="-1"
  bind:this={overlayEl}
  style:background-color={`rgb(${paper} / ${pager.fade})`}
  style:--image-paper={`rgb(${paper})`}
  style:--image-checks={backdrop.value === 'checker' ? checks : undefined}
  onclickcapture={swallowClick}
  onpointerdowncapture={pointerDown}
  ontouchstart={event => swipeStart(event)}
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

  <ViewerToolbar mediaId={current.id} {controls} {finePointer} hidden={toolbarHidden}
    photo={embedUrl ? undefined : zoom.levels} {imgLoaded} onzoom={toggleZoom}
    playback={playback === 'video' && !videoError && !dockControls ? playbackControls : undefined}
    {postUrl} {canShare} oncopy={copyLink} onclose={close} />

  {#if !embedUrl && !ended}
    {#key current.id}
      <PhotoTools {zoom} {view} hidden={toolbarHidden || moreOpen || touch.previewing || !!detailView?.status.failed} />
    {/key}
  {/if}

  {#if isZoomed && !touch.previewing && detailView?.status.failed}
    <div class="detail-error rm-glass" role="status">原图细节加载失败
      <button class="rm-glass-action" type="button" onclick={() => detailView?.retry()}>重试</button>
    </div>
  {/if}

  <!-- Content. Video stays outside the transformed track: a transformed clip goes black on iPhone. -->
  <div class="stage" style:--view-height={viewH ? viewH + 'px' : undefined}>
  <div
    class="img-wrap"
    role="presentation"
    class:covering={waitingForFrame}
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
        {#key sideFrame}
          <canvas class="slide" data-preview-id={diagnostics ? side.id : undefined} use:drawOverview={sideFrame.canvas}
            onload={event => event.currentTarget.classList.add('painted')} onerror={() => stage.discardFrame(sideFrame)}></canvas>
        {/key}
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
      {#key incoming}
        <canvas class="slide" use:drawOverview={incoming.canvas}
          onload={() => diagnostics?.mark(incoming?.id, 'content')} onerror={() => stage.discardFrame(incoming)}></canvas>
      {/key}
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
              onerror={event => photos.reportError(item.id, event.currentTarget, source, picture.src)}>{item.title}</canvas>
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
              density={pixelRatio} fit={!isZoomed} suspended={touch.previewing}
              onDrawn={diagnostics && (sample => diagnostics?.detail(item.id, sample))} />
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
    <div class="media-layer video-controls" class:concealed={pager.horizontalSlide}
      style:top={(pager.verticalOffset ?? 0) + 'px'}
      style:bottom={-(pager.verticalOffset ?? 0) + 'px'}>
      <VideoPlayer {visit} {audio} pageProgress={progressOnTimeline ? pageProgress : undefined}
        nextVideo={scheduler.nextVideo} measure={diagnostics}
        host={hosts[activeSlot]} bind:this={player} ondenied={stage.restoreSoundPlayer} {selection} {soundOn} {rateLocked} rate={rateLocked ? 2 : rate}
        {videoUrl} {current} currentIndex={offset + postIndex} count={offset + catalog.count} {done}
        aspectWidth={current?.width ?? 0}
        aspectHeight={current?.height ?? 0}
        {finePointer} {clean} hidden={chromeOff} controls={dockControls ? playbackControls : undefined}
        onsound={setSound}
        onhold={() => { touch.cancelTouch(); markGesture() }}
        onlock={() => { rateLocked = true; if (!clean) reveal() }}
        onreset={() => { rateLocked = false; rate = 1 }}
        ontogglechrome={view.toggleChrome}
        onbegin={controls.stopIdle}
        onwake={() => wake()} onreveal={reveal} />
    </div>
  {/if}
  </div>

  {#if embedUrl && (lookupFailed || videoError) && !pager.moving}
    {#key current.id}
      <div class="detail-error video-error rm-glass" role="alert">
        <span>{videoError || playback === 'failed' ? '视频加载失败' : '视频不可用，可能已被删除'}</span>
        {#if playback !== 'gone'}
          <div class="retry-actions">
            {@render soundAction(soundOn, toggleSound)}
            <button type="button" class="rm-glass-action" onclick={retryVideo}>重新加载</button>
          </div>
        {/if}
        {#if lookupFailed && playback !== 'failed'}
          <a class="rm-glass-action" href={shareUrl} target="_blank" rel="noopener noreferrer">在 Redgifs 打开</a>
        {/if}
      </div>
    {/key}
  {:else if !embedUrl && photo?.kind === 'error' && !pager.moving}
    {#key current.id}
      <div class="photo-error rm-glass" role="status">
        <span>{photo.message}</span>
        <button class="rm-glass-action" type="button" onclick={() => { startRetry(); retryPhoto(url) }}>重新加载图片</button>
      </div>
    {/key}
  {:else if resumeVideo}
    {#key current.id}
      <div class="resume-video rm-glass">
        <button type="button" class="rm-glass-action" onclick={() => player?.togglePlay()}>点按播放</button>
      </div>
    {/key}
  {:else if spinnerFor && spinnerFor === current?.id && pendingMedia && canSignal}
    <div class="spinner" class:clip-spinner={!!embedUrl} role="status"
      aria-label={!embedUrl ? '正在加载图片' : waitingForFrame ? '正在加载视频' : '正在缓冲'}></div>
  {/if}
  {#if !progressOnTimeline}
    <div class="viewer-footer">
      {@render pageProgress()}
      {#if showCaption}
        <Caption {current} {gallery} number={offset + postIndex + 1} count={offset + catalog.count} {done} zoomed={isZoomed} hidden={chromeOff}
          onpick={picker.open} onreturn={picker.resume} returnLabel={picker.returnLabel} />
      {/if}
    </div>
  {/if}
  <div class="feedback" class:menu-open={moreOpen}>
    {#if diagnostics && tools}
      <tools.Panel {diagnostics} {clipboard} hidden={toolbarHidden || moreOpen} />
    {/if}
    <div class="notices">
      {#if refining && isZoomed && detailView?.status.loading}
        <div class="hint refining rm-glass" role="status">正在加载原图细节</div>
      {:else if hints.text && !isZoomed}
        <div class="hint rm-glass" class:edge-notice={hints.edgeHint} role="status">{hints.text}</div>
      {/if}
      <Toast viewer />
    </div>
  </div>
</div>

{#if picker.mode}
  <Picker {catalog} {seen} {inverse} {currentIndex} {offset} mode={picker.mode} {recent} onchoose={picker.choose} onclose={picker.dismiss} />
{/if}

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
    overflow: clip;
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
  .resume-video {
    --glass-floor: 60%;
    z-index: 5;
    border-radius: 999px;
    color: var(--foreground-color);
    font-size: var(--text-control);
    button { padding-inline: 1.15rem; border-radius: inherit; }
  }
  .photo-error, .spinner, .resume-video {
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
  .detail-error a { display: inline-flex; align-items: center; box-sizing: border-box; text-decoration: none; }
  .detail-error:not(.video-error) {
    position: absolute;
    bottom: 12%;
    inset-inline: 0;
    margin-inline: auto;
    width: fit-content;
    max-width: calc(100% - 2rem);
    box-sizing: border-box;
  }
  // Keep the error near the bottom while reserving the real height of
  // both the measurement panel above it and the pagination ring below it.
  .overlay:has(.video-error) { grid-template-rows: minmax(min-content, 1fr) auto minmax(min-content, 12%); }
  .video-error {
    grid-area: 2 / 1;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
    column-gap: var(--space-s);
    max-width: calc(100% - 2rem);
    box-sizing: border-box;
    margin-block: 4px;
  }
  .retry-actions { display: flex; align-items: center; }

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

    /* The cover hides unpresented video, never the active controls. */
    &.video-controls { z-index: 4; }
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

        &.visible { opacity: 1; background: var(--image-checks, transparent); }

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
    .video-cover img:not(:global(.painted)) { opacity: 0; }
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
    &.clip-spinner { z-index: 5; }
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
    --measure-width: 232px;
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

  .feedback.menu-open .notices,
  .feedback:has(:global(.diagnostics section)) .hint:not(.edge-notice, .refining),
  .has-timeline.chrome-off .hint:not(.edge-notice) { display: none; }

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

  @media (orientation: landscape) and (max-height: 420px) {
    /* The video's title and rail live on its own full-bleed surface.
       Use the space above them, beside an expanded measurement panel. */
    .has-timeline {
      .resume-video, .clip-spinner {
        grid-row: 1 / -1;
        margin-block: 0 calc(2.5 * var(--tap) + env(safe-area-inset-bottom));
      }
      &:has(:global(.diagnostics:not(.hidden) section)) {
        .resume-video, .clip-spinner { margin-inline-start: var(--measure-width); }
      }
      &:has(.resume-video, .clip-spinner) { --title-lines: 1; }
      &:has(.resume-video, .clip-spinner, :global(.dock.active)) .hint:not(.edge-notice, .refining) { display: none; }
      /* The pagination ring belongs above the title. Leave the middle
         free for playback and the left side for the open readout. */
      &:has(.resume-video, .clip-spinner, :global(.diagnostics section)) .video-controls .edge-spinner {
        justify-items: end;
        padding-inline-end: calc(1rem + env(safe-area-inset-right));
      }
    }
    .feedback { --status-offset: calc(var(--tap) + 4px); }
    .notices { gap: 4px; }
    .hint { padding-block: var(--space-xs); }
  }
  @media (orientation: landscape) and (max-height: 360px) {
    .overlay:has(:global(.diagnostics section)) { --title-lines: 1; }
    // Use the space beside retry instead of a fourth row above the album.
    .overlay:has(.photo-error) .viewer-footer {
      position: relative;
      .edge-spinner { position: absolute; bottom: 100%; right: var(--lb-right); }
    }
    .photo-error { max-width: calc(100% - 2 * (var(--lb-right) + var(--icon) + 4px)); }
    .has-timeline:has(:global(.diagnostics:not(.hidden) section)) :global(.story .title) {
      margin-inline-start: var(--measure-width);
    }
  }
  @media (max-height: 600px), (orientation: portrait) and (max-height: 700px) {
    .overlay:has(.photo-error, :global(.diagnostics section)) .viewer-footer {
      --title-lines: 1;
      :global(.caption) {
        padding-block: 4px calc(4px + env(safe-area-inset-bottom));
        padding-inline: calc(min(1rem, 4vw) + max(env(safe-area-inset-left), env(safe-area-inset-right)));
      }
      .edge-spinner { padding-bottom: 2px; }
    }
    .feedback { row-gap: 4px; }
    .photo-error { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; }
    .video-error { max-width: calc(100% - var(--lb-right) - 12px - env(safe-area-inset-left)); }
    .photo-error, .video-error {
      column-gap: var(--space-xs);
      padding: 2px 8px;
      margin-block: 2px;
      .rm-glass-action { padding: 0.2rem 0.4rem; }
    }
    .btn-spinner { width: min(1rem, var(--icon)); height: min(1rem, var(--icon)); }
  }
  @media (orientation: portrait) and (max-height: 700px) {
    .photo-error { max-width: calc(100% - 24px); }
  }
  @media (orientation: landscape) and (max-height: 520px), (hover: hover) and (pointer: fine) {
    .hint.edge-notice {
      font-size: min(0.82rem, 15px);
      padding: 0.3em 0.45em;
      line-height: 1.3;
      border-radius: 1em;
    }
  }
  // The readout and notice share the top row on very short screens.
  // Leave the full row available and place mouse navigation below it.
  @media (orientation: landscape) and (max-height: 520px) {
    .feedback .notices { flex-basis: 0; }
    .overlay:has(:global(.diagnostics section)) {
      // 156px to the panel bottom, then half a button, a gap and one step.
      --nav-center: max(50%, 226px + env(safe-area-inset-top));
      --nav-step: 48px;
    }
  }
  // Keep arrow faces outside the retry panel. The transparent part of
  // the mouse navigation strip must not intercept clicks on feedback.
  @media (hover: hover) and (pointer: fine) {
    .overlay { --nav-space: calc(var(--lb-right) + var(--lb-btn) + 4px); }
    .hint.edge-notice {
      max-width: min(100%, 100vw - 2 * var(--nav-space));
      pointer-events: auto;
    }
    .overlay .photo-error, .overlay .video-error {
      z-index: 10;
      max-width: calc(100% - 2 * var(--nav-space));
    }
    @media (orientation: landscape) and (max-height: 520px) {
      .overlay:has(.photo-error, :global(.diagnostics section)) .viewer-footer :global(.caption) {
        padding-inline: var(--nav-space);
      }
      .photo-error {
        font-size: min(0.875rem, 4.4vw);
        .rm-glass-action { padding-inline: 0.4em; }
      }
      .overlay:has(.photo-error) .viewer-footer .edge-spinner { right: var(--nav-space); }
      .overlay:has(.viewer-footer .edge-spinner) .photo-error {
        // Reserve the ring only on its own side, keeping a single row.
        margin-right: calc(var(--icon) + 8px);
        max-width: calc(100% - 2 * var(--nav-space) - var(--icon) - 8px);
      }
    }
  }
  @media (orientation: portrait) and (max-height: 600px) {
    .has-timeline {
      .resume-video, .clip-spinner { margin-block: 4px calc(2.5 * var(--tap) + env(safe-area-inset-bottom)); }
      &:has(.edge-spinner, :global(.diagnostics section)):has(.resume-video, .clip-spinner) { --title-lines: 1; }
    }
  }

  @keyframes hintIn {
    from { opacity: 0; transform: translateY(-6px); }
  }

  @keyframes enter {
    from { opacity: 0; }
  }
</style>
