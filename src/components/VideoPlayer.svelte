<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import { fade } from 'svelte/transition'
  import { reducedMotion } from '@utils/motion'
  import SpeedFeedback from './lightbox/SpeedFeedback.svelte'
  import type { Post } from '@utils/feed/model'
  import { watchSeekFrame } from '@utils/seekFrame'
  import { createVideoHold } from '@utils/viewer/videoHold.svelte'
  import type { DeepVisit } from '@utils/viewer/deepVisit'
  import type { AudioSession } from '@utils/viewer/audioSession'
  import type { VideoSelection } from '@utils/viewer/clipQueue'
  import { observeMedia, type Playback } from '@utils/viewer/playback'
  import { createSoundtrack } from '@utils/viewer/soundtrack'
  import type { ViewerDiagnostics } from './lightbox/measurement.svelte'
  import { createRateSwitch, mediaRate, safari } from '@utils/viewer/playbackRate'
  import { fittedPixels } from '@utils/viewer/zoom'
  import VideoTimeline from './VideoTimeline.svelte'

  interface Props {
    current: Post
    currentIndex: number
    count: number
    done: boolean
    selection?: VideoSelection
    videoUrl: string
    host: HTMLDivElement
    aspectWidth?: number
    aspectHeight?: number
    finePointer: boolean
    hidden: boolean
    clean: boolean
    controls?: Snippet
    pageProgress?: Snippet
    visit?: DeepVisit
    audio: AudioSession
    nextVideo: () => HTMLVideoElement | undefined
    measure?: Pick<ViewerDiagnostics, 'soundFor' | 'playbackError' | 'seeking' | 'detach'>
    onretry: () => void
    soundOn: boolean
    rate: number
    rateLocked: boolean
    onreset: () => void
    ondenied: (node: HTMLVideoElement) => boolean
    onsound: (enabled: boolean) => void
    onhold: () => void
    onlock: () => void
    ontogglechrome: () => void
    onbegin: () => void
    onwake: () => void
    onreveal: () => void
  }

  let {
    current, currentIndex, count, done, selection, videoUrl, host, aspectWidth = 0, aspectHeight = 0,
    finePointer, hidden, clean, pageProgress,
    controls, visit, audio, nextVideo, measure, onretry, soundOn, rate, rateLocked, onreset, ondenied, onsound, onhold, onlock, ontogglechrome, onbegin, onwake, onreveal
  }: Props = $props()
  let timeline = $state.raw<ReturnType<typeof VideoTimeline>>()
  const departures = new WeakSet<HTMLVideoElement>()
  const videoEl = $derived(selection?.node ?? document.createElement('video'))
  let playAttempt = 0
  let playback = $state.raw<Playback>()
  let blocked = $state(false)
  let followTarget: number | null = null
  let followIssued = -1
  let scrubFrom = 0
  // The rail pauses the element on drag. Keyboard seeks leave it running.
  // Keep one intent across both interactions until the last frame settles.
  let ended = false
  let seekIntent: 'play' | 'pause' | undefined
  let seekAttempts = 0
  // Playing a looping clip from its exact end restarts it at the first frame.
  const END_GAP = 0.1

  let draggingTimeline = $state(false)
  let failedId = $state<string>()
  const videoError = $derived(failedId === current.id)
  let metadataId = $state<string>()
  // Buffer scheduling can resume before the native surface is presented.
  let decodedId = $state<string>()
  let readyId = $state<string>()
  const ready = $derived(readyId === current.id)
  export const status = {
    get ready() { return ready },
    get paused() { return paused },
    get decoded() { return decodedId === current.id },
    get playback() { return playback },
    get metadata() { return metadataId === current.id },
    get boosting() { return hold.active },
    get lockProgress() { return hold.progress },
    get dragging() { return draggingTimeline },
    get blocked() { return blocked },
    get failed() { return videoError }
  }

  let paused = $state(true)
  let started = $state(false)
  let currentTime = $state(0)
  let duration = $state(0)
  let seekTarget = $state<number | null>(null)
  let seekDelayed = $state(false)
  let cancelSeekWatch: (() => void) | undefined
  const timelineActive = $derived(draggingTimeline || seekTarget !== null)
  const displayTime = $derived(seekTarget ?? currentTime)

  function tapVideo() {
    if (clean || (!finePointer && hidden)) onreveal()
    else togglePlay()
  }

  // Long presses cover the entire stage, but taps in the letterbox still
  // show or hide controls rather than interrupting playback.
  const hold = createVideoHold(
    () => {
      if (timelineActive || videoError) return
      if (rateLocked) return 'reset'
      if (!paused && rate !== 2) return 'boost'
    },
    () => onhold(), () => onlock(), () => onreset(),
    ({ clientX, clientY }) => {
      if (clean) return onreveal()
      const r = videoEl?.getBoundingClientRect()
      if (!r) return
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) tapVideo()
      else if (!finePointer) ontogglechrome()
    }
  )
  const { gestures } = hold

  // Loading a source resets playbackRate to the default. Changing the default
  // during playback would send an extra ratechange to the buffer scheduler.
  function prepareLoad(node: HTMLVideoElement) {
    const value = mediaRate(rate)
    if (node.defaultPlaybackRate !== value) node.defaultPlaybackRate = value
  }
  const speed = createRateSwitch()

  let soundtrack: ReturnType<typeof createSoundtrack> | undefined

  function releaseSound(node: HTMLVideoElement) {
    if (soundtrack) soundtrack.dispose(true)
    else {
      node.pause()
      speed.settle()
    }
    soundtrack = undefined
  }

  function applySound(node: HTMLVideoElement, enabled = soundOn && !blocked) {
    if (soundtrack) {
      if (enabled) return
      soundtrack.dispose(false)
      soundtrack = undefined
      speed.set(node, hold.active ? 2 : rate)
    }
    const muted = !enabled
    node.defaultMuted = muted
    node.muted = muted
    if (muted) node.setAttribute('muted', '')
    else node.removeAttribute('muted')
    if (safari && enabled && !videoError) {
      soundtrack = createSoundtrack(node, audio, speed, nextVideo, measure?.soundFor(current.id), playback)
    }
  }

  export function toggleSound() {
    const enabled = blocked || !soundOn
    blocked = false
    playAttempt++
    if (enabled) audio.activate()
    onsound(enabled)
    if (!videoEl) return
    const playing = !videoEl.paused
    applySound(videoEl, enabled)
    if (playing) start(videoEl)
  }

  /** Without a recent tap the browser refuses sound; play muted rather than not at all. */
  function start(node: HTMLVideoElement) {
    const attempt = ++playAttempt
    node.play().catch((err) => {
      if ((err as DOMException)?.name !== 'NotAllowedError' || node.muted) return
      if (node !== videoEl || attempt !== playAttempt) return
      if (ondenied(node)) return
      // Only this clip lost autoplay. The next source still gets the user's preference.
      blocked = true
      applySound(node, false)
      node.play().catch(() => {})
    })
  }

  export function togglePlay() {
    const video = videoEl
    if (!video) return
    // The play button remains available when a paused clip's toolbar is hidden.
    if (!finePointer && hidden && !clean) onreveal()
    if (seekIntent) {
      // Pause immediately. Play must wait for the requested frame.
      if (seekIntent === 'play') pause()
      else seekIntent = 'play'
      return
    }
    if (video.paused) {
      if (blocked) toggleSound()
      start(video)
    } else {
      pause()
    }
  }

  function onPlay() { paused = false; started = true }
  function onPause() { paused = true; hold.cancel() }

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
    // WebKit wraps an exact-end seek to zero even on a paused loop.
    // Stay inside the last frame when paused, leave headroom while playing.
    if (!video?.loop || !(duration > END_GAP)) return safe
    return Math.min(safe, duration - (video.paused ? 0.01 : END_GAP))
  }

  function atMediaTime(video: HTMLVideoElement, time: number) {
    return !video.seeking && Math.abs(video.currentTime - time) < 0.08
  }

  function settleSeek(video: HTMLVideoElement, time: number) {
    measure?.seeking(video, false)
    currentTime = video.currentTime
    const play = seekIntent === 'play'
    seekIntent = undefined
    seekTarget = null
    seekDelayed = false
    if (play && video.paused && atMediaTime(video, time)) start(video)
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
      settleSeek(video, time)
    })
  }

  // Commit once, so decoding a new keyframe is never interrupted by a pointermove.
  // Playback waits until that frame is the one on screen.
  function seekTo(target: number, committed = true) {
    const video = videoEl
    if (!video || !Number.isFinite(target)) return
    const time = mediaTime(target)
    clearSeekFeedback()
    measure?.seeking(video, committed)
    seekIntent ??= video.paused ? 'pause' : 'play'
    seekAttempts = 0
    if (atMediaTime(video, time)) return settleSeek(video, time)
    armSeek(video, time)
  }

  function beginTimelineDrag() {
    if (!videoEl) return
    hold.cancel()
    measure?.seeking(videoEl, false)
    draggingTimeline = true
    followTarget = null
    followIssued = -1
    seekIntent ??= videoEl.paused ? 'pause' : 'play'
    scrubFrom = videoEl.currentTime
    playAttempt++
    videoEl.pause()
    clearSeekFeedback()
    onbegin()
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
    if (!videoUrl || ended) return
    measure?.playbackError(current.id)
    hold.cancel()
    seekIntent = undefined
    playAttempt++
    releaseSound(videoEl)
    failedId = current.id
    if (clean) onreveal()
    timeline?.cancel()
    clearSeekFeedback()
  }

  function retryVideo() {
    if (!videoEl || ended) return
    onretry()
    decodedId = readyId = undefined
    failedId = undefined
    if (soundOn && !blocked) audio.activate()
    prepareLoad(videoEl)
    videoEl.load()
    applySound(videoEl)
    start(videoEl)
  }

  function finishScrub(target: number | null) {
    followTarget = null
    followIssued = -1
    if (draggingTimeline) {
      draggingTimeline = false
      onreveal()
    }
    if (ended || !videoEl || videoError) return
    // Only releasing at the loop tail chooses pause. Cancellation restores
    // the original position even if the clip was about to loop.
    if (target === null) return seekTo(scrubFrom, false)
    if (videoEl.loop && videoEl.duration > END_GAP && target >= videoEl.duration - END_GAP) seekIntent = 'pause'
    seekTo(target)
  }

  // Listed size wins over the file. Learning the file's size later must not resize a box already on screen.
  let measured = $state<{ id: string; width: number; height: number } | null>(null)
  let viewW = $state(typeof window === 'undefined' ? 0 : window.innerWidth)
  let viewH = $state(typeof window === 'undefined' ? 0 : window.innerHeight)
  const clipAspect = $derived.by(() => {
    if (aspectWidth > 0 && aspectHeight > 0) return { width: aspectWidth, height: aspectHeight }
    if (measured && measured.id === current.id) return { width: measured.width, height: measured.height }
    return null
  })
  const videoBox = $derived(clipAspect ? fittedPixels(clipAspect.width, clipAspect.height, viewW, viewH) : null)

  function noteVideoSize() {
    const video = videoEl
    if (!video) return
    if (video.readyState >= 1) metadataId = current.id
    if (video.duration > 0) duration = video.duration
    if (aspectWidth > 0 && aspectHeight > 0) return
    if (video.videoWidth > 0 && video.videoHeight > 0 && measured?.id !== current.id)
      measured = { id: current.id, width: video.videoWidth, height: video.videoHeight }
  }

  function markDecoded(node: HTMLVideoElement) {
    decodedId = current.id
    if (typeof node.requestVideoFrameCallback !== 'function') readyId = current.id
  }

  function syncViewport() {
    viewW = innerWidth
    viewH = innerHeight
  }

  $effect(() => {
    const node = videoEl
    node.className = 'rg-player'
    node.playsInline = node.loop = true
    node.preload = 'auto'
    host.prepend(node)
    if (visit) visit.summary.videos++
    const controller = new AbortController()
    const options = { signal: controller.signal }
    const decoded = () => { if (node === videoEl) markDecoded(node) }
    if (visit) {
      const trace = visit
      if (typeof node.requestVideoFrameCallback !== 'function') trace.summary.noFrameSignal = true
      node.addEventListener('ratechange', () => trace.rate(node), options)
      for (const event of ['seeking', 'seeked', 'pause', 'emptied'])
        node.addEventListener(event, visit.resetFrames, options)
    }
    node.addEventListener('loadedmetadata', noteVideoSize, options)
    node.addEventListener('loadeddata', decoded, options)
    node.addEventListener('playing', decoded, options)
    node.addEventListener('play', onPlay, options)
    node.addEventListener('pause', onPause, options)
    node.addEventListener('error', onVideoError, options)
    node.addEventListener('timeupdate', onTime, options)
    node.addEventListener('seeked', onFollowSettled, options)
    node.addEventListener('click', tapVideo, options)
    node.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) togglePlay()
    }, options)
    return () => {
      controller.abort()
      measure?.detach(node)
      visit?.resetFrames()
      if (!departures.has(node)) {
        node.remove()
        if (visit) visit.summary.releasedVideos++
      }
    }
  })

  $effect(() => {
    videoEl.classList.toggle('sized', !!videoBox)
    videoEl.style.width = videoBox ? videoBox.width + 'px' : ''
    videoEl.style.height = videoBox ? videoBox.height + 'px' : ''
  })

  // Reuse the element that was unmuted by the user. Reset only per-clip
  // state, even when two different posts point at the same file.
  const clipId = $derived(current.id)
  $effect(() => {
    const node = videoEl, src = videoUrl
    if (ended || !node || !clipId) return
    const source = new AbortController()
    untrack(() => {
      draggingTimeline = false
      seekIntent = undefined
      followTarget = null
      currentTime = duration = 0
      blocked = started = false
      failedId = metadataId = decodedId = readyId = undefined
      paused = true
      if (!src) return
      if (selection?.origin !== 'preload' || selection.src !== src || node.src !== src) {
        prepareLoad(node)
        node.src = src
      }
      playback = observeMedia(node, source.signal)
      applySound(node)
      speed.set(node, rate)
      if (node.readyState >= 2) markDecoded(node)
      noteVideoSize()
      start(node)
    })
    return () => {
      source.abort()
      playAttempt++
      hold.cancel()
      clearSeekFeedback()
      releaseSound(node)
      if (departures.has(node)) return
      node.removeAttribute('src')
      node.load()
    }
  })

  $effect(() => {
    const node = videoEl, target = hold.active ? 2 : rate
    if (soundtrack) soundtrack.set(target)
    else speed.set(node, target)
  })

  // Data availability can precede the first composited frame. Scope the
  // callback to this source even when Safari reuses an authorized element.
  $effect(() => {
    const node = videoEl, id = clipId, src = videoUrl
    if (!src || videoError || typeof node.requestVideoFrameCallback !== 'function') return
    let active = true
    let frameId = node.requestVideoFrameCallback(trackFrame)
    function trackFrame(_now: number, metadata: VideoFrameCallbackMetadata) {
      if (!active || node !== videoEl || id !== clipId || src !== videoUrl) return
      if (metadata) playback?.frame(metadata.mediaTime)
      if (visit && metadata && !draggingTimeline) visit.frame(node, metadata.mediaTime)
      if (node.readyState >= 2) decodedId = readyId = id
      if (!node.paused && !node.seeking && !draggingTimeline) currentTime = node.currentTime
      frameId = node.requestVideoFrameCallback(trackFrame)
    }
    return () => {
      active = false
      node.cancelVideoFrameCallback(frameId)
    }
  })

  export function surface() { return videoEl }
  export function releaseSurface() {
    departures.add(videoEl)
    releaseSound(videoEl)
    videoEl.muted = true
    return videoEl
  }
  export function cancelDrag() { timeline?.cancel() }
  export function endSession() {
    // Cancel the seek without replaying the pre-drag position on exit.
    ended = true
    timeline?.cancel()
    pause()
    clearSeekFeedback()
    seekIntent = undefined
    releaseSound(videoEl)
  }

  function pause() {
    playAttempt++
    hold.cancel()
    if (seekIntent) seekIntent = 'pause'
    videoEl?.pause()
  }
</script>

<svelte:window onresize={syncViewport} />

<div class="video-gestures" aria-hidden="true" use:gestures></div>
{#if started && paused && !timelineActive && !clean}
  <div class="paused-mark rm-glass" aria-hidden="true">
    <svg viewBox="0 0 24 24"><path d="M8 5.14v14l11-7-11-7z" /></svg>
  </div>
{/if}
{#if hold.active || hold.resetting || (hold.confirmed && rate === 2)}
  <div class="speed-feedback" out:fade={{ duration: reducedMotion() ? 0 : 160 }}>
    <SpeedFeedback resetting={hold.resetting} confirmed={hold.confirmed} progress={hold.progress} />
  </div>
{/if}
{#if videoUrl && videoError}
  <div class="detail-error rm-glass" role="alert">视频加载失败
    <button class="rm-glass-action" type="button" onclick={retryVideo}>重新加载</button>
  </div>
{:else if videoUrl}
  {#key current.id}
    <VideoTimeline {controls} {clean} {pageProgress} bind:this={timeline} {current}
      index={currentIndex} {count} {done} time={displayTime} {duration} {paused}
      {hidden} seeking={seekTarget !== null} waiting={seekDelayed}
      onbegin={beginTimelineDrag} onfollow={followFrame}
      onend={finishScrub}
      onseek={seekTo} ontoggle={togglePlay} {onwake} />
  {/key}
{/if}

<style lang="scss">
  .speed-feedback {
    position: fixed;
    top: calc(var(--lb-top) + var(--face-inset));
    left: 50%;
    transform: translateX(-50%);
    pointer-events: none;
    z-index: 2;
  }
  .video-gestures {
    position: fixed;
    inset: 0;
    cursor: pointer;
    touch-action: none;
    -webkit-tap-highlight-color: transparent;
    -webkit-touch-callout: none;
    -webkit-user-select: none;
    user-select: none;
  }
  .paused-mark {
    position: absolute;
    left: 50%;
    top: 50%;
    width: var(--float-face);
    height: var(--float-face);
    transform: translate(-50%, -50%);
    border-radius: 50%;
    color: var(--foreground-color);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;

    svg {
      width: var(--icon-small);
      height: var(--icon-small);
      margin-left: 0.15rem;
      fill: currentColor;
    }
  }

  .detail-error {
    color: var(--foreground-color);
    text-align: center;
    z-index: 5;
  }
  // Same shape as the photo and Redgifs notices in Lightbox.
  .detail-error { position: absolute; bottom: 12%; --glass-floor: 60%; padding: 0.75rem; border-radius: 0.8rem; font-size: 0.875rem; }
</style>
