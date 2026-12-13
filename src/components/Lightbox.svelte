<script lang="ts">
  import { onDestroy, onMount, untrack } from 'svelte'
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
  import Caption from './lightbox/Caption.svelte'

  import { getRedgifsMedia, peekRedgifsMedia, redgifsSlug, sharpCover } from '@utils/api'
  import type { Post } from '@utils/feed/model'
  import { releaseImage } from '@utils/actions'
  import { readPreference, writePreference } from '@utils/preferences'
  import VideoPlayer from './VideoPlayer.svelte'
  import { viewerEdge, type PagePhase, type RequestKind } from '@utils/feed/paging'
  import { createWheel } from '@utils/viewer/wheel'
  import { viewerShortcut } from '@utils/viewer/keyboard'
  import { createViewerTouch } from '@utils/viewer/touch.svelte'
  import { lockViewer } from '@utils/viewer/modal'
  import { createPhotoZoom } from '@utils/viewer/photoZoom.svelte'
  import { videoSource } from '@utils/videoSource'
  import { drawOverview, intrinsicWidth, intrinsicHeight, type PhotoSurface } from '@utils/photo/browser'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { watchPhoto, retryPhoto, photoDisplayError } from '@utils/photo/photos'
  import PhotoDetail from './PhotoDetail.svelte'
  import { showToast } from '@store/toast'

  interface Props {
    posts: Post[]
    currentIndex: number
    onindexchange: (index: number) => boolean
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

  let ignoreClickUntil = 0
  let viewW = $state(0)
  let viewH = $state(0)

  const wheel = createWheel({ markGesture, next, prev, close })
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
    touch.resetTap()
    // A closing session can reject a move. Its keyed image then stays
    // mounted and will never fire another load event.
    if (!onindexchange(index)) return
    if (!finePointer && posts[index]?.embedUrl) chromeHidden = false
    imgLoaded = false
    smallPhoto = false
    zoomOut()
  }

  let imgLoaded = $state(false)
  let pixelRatio = $state(1)
  let scrollContainer = $state.raw<HTMLDivElement>()
  let imgEl = $state.raw<PhotoSurface>()
  const view = {
    get image() { return imgEl },
    get box() { return photoBox },
    get viewport() { return scrollContainer },
    get large() { return large },
    get loaded() { return imgLoaded },
    get width() { return viewW },
    get height() { return viewH },
    get ratio() { return pixelRatio },
    clearFailure() { detailFailed = false },
    markGesture,
    get photo() { return !embedUrl },
    get count() { return posts.length },
    get index() { return currentIndex },
    go, close, hitEdge,
    toggleChrome() { chromeHidden = !chromeHidden },
    recordSwipe() {
      if (swipedOnce) return
      swipedOnce = true
      writeFlag(SWIPED_KEY, true)
    }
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
  const { swipeStart, swipeMove, swipeEnd, cancelTouch } = touch

  export function isRevealingGrid() {
    return touch.revealing
  }

  function close(gesture?: 'wheel' | 'drag') {
    if (gesture !== 'drag') touch.interrupt()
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

  const chromeOff = $derived(chromeHidden || touch.revealing)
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
    touch.interrupt()
    if (currentIndex > 0) go(currentIndex - 1)
    else hitEdge(-1)
  }

  function next() {
    touch.interrupt()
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
  style={touch.fade < 1 ? `background: rgb(0 0 0 / ${touch.fade})` : ''}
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
      style={touch.fade < 1 ? `opacity: ${touch.fade}` : ''}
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
    class:panning={zoom.panning}
    class:settling={touch.settling}
    style={touch.stageStyle}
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
    <Caption {posts} {currentIndex} {done} zoomed={isZoomed} hidden={chromeOff}
      cornerArrows={!useZones && !arrowsHidden} />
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

  @keyframes enter {
    from { opacity: 0; }
  }
</style>
