<script lang="ts">
  import { untrack, type Snippet } from 'svelte'
  import { fade } from 'svelte/transition'
  import { reducedMotion } from '@utils/motion'
  import SpeedFeedback from './lightbox/SpeedFeedback.svelte'
  import type { Post } from '@utils/feed/model'
  import { isResumeFrame, isSeekFrame, watchSeekFrame } from '@utils/seekFrame'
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
    measure?: Pick<ViewerDiagnostics, 'soundFor' | 'playbackError' | 'detach' | 'bind'>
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
  let source: { node: HTMLVideoElement; events: AbortController; resumeAt: number; firstFrameAfter: number } | undefined
  let playback = $state.raw<Playback>()
  let meter = $state.raw<ReturnType<ViewerDiagnostics['bind']>>()
  let mounted = false
  let blocked = $state(false)
  let wantsPlay = $state(true)
  let starved = $state(false)
  let prompt = $state<'permission' | 'interrupted' | 'unknown'>()
  let followTarget: number | null = null
  let followIssued = -1
  let pendingFrame: { time: number; from: number } | null = null
  let scrubFrom = 0
  // The rail pauses the element on drag. Keyboard seeks leave it running.
  // Keep one intent across both interactions until the last frame settles.
  let ended = false
  let seekIntent = $state<'play' | 'resume' | 'pause'>()
  let seekAttempts = 0
  // Playing a looping clip from its exact end restarts it at the first frame.
  const END_GAP = 0.1

  let draggingTimeline = $state(false)
  let failedId = $state<string>()
  const videoError = $derived(failedId === current.id)
  let metadataId = $state<string>()
  // Buffer scheduling can resume before the native surface is presented.
  let decodedId = $state<string>()
  // A failed attempt can already have presented a frame. Keep that result
  // until rebind, but stopBinding revokes playback and decoded immediately.
  let firstFrameId = $state<string>()
  const hasFirstFrame = $derived(firstFrameId === current.id)
  export const status = {
    get hasFirstFrame() { return hasFirstFrame },
    get paused() { return paused },
    get decoded() { return decodedId === current.id },
    get playback() { return playback },
    get metadata() { return metadataId === current.id },
    get boosting() { return hold.active },
    get lockProgress() { return hold.progress },
    get dragging() { return draggingTimeline },
    get blocked() { return blocked },
    get waiting() { return wantsPlay && !timelineActive && (!hasFirstFrame || starved) },
    get prompt() { return !timelineActive && (!!prompt || (!hasFirstFrame && !wantsPlay)) },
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

  function selectSound(enabled: boolean) {
    blocked = false
    playAttempt++
    if (enabled && source) audio.activate()
    onsound(enabled)
    if (source) applySound(videoEl, enabled)
  }

  export function toggleSound() {
    if (ended || (!source && !videoError)) return
    selectSound(blocked || !soundOn)
    if (source && wantsPlay && !timelineActive) start(videoEl)
  }

  // Each request belongs to this binding and this user intent. A browser
  // may reject even the last, muted fallback, or reject a superseded play.
  function start(node: HTMLVideoElement) {
    if (ended || !source || videoError) return
    const attempt = ++playAttempt, owner = source
    const audible = !node.muted
    wantsPlay = true
    prompt = undefined
    paused = false
    function failed(error: unknown) {
      if (owner !== source || node !== videoEl || attempt !== playAttempt || ended || !wantsPlay) return
      const name = (error as DOMException | null)?.name
      if (node.error || name === 'NotSupportedError' || name === 'EncodingError') return onVideoError()
      if (name === 'AbortError' && !node.paused) return
      if (name === 'NotAllowedError') meter?.refused(audible)
      if (name === 'NotAllowedError' && audible && !soundtrack?.active) {
        if (ondenied(node)) {
          if (visit) visit.summary.replacements++
          return
        }
        // Preserve the preference for every subsequent post.
        blocked = true
        applySound(node, false)
        meter?.muted()
        if (visit) visit.summary.mutedFallbacks++
        return start(node)
      }
      prompt = name === 'NotAllowedError' ? 'permission' : name === 'AbortError' ? 'interrupted' : 'unknown'
      meter?.denied(prompt)
      pause()
    }
    try { void node.play().catch(failed) }
    catch (error) { failed(error) }
  }

  function resume() {
    if (prompt) {
      meter?.manual()
      if (visit) visit.summary.manual++
    }
    if (blocked) selectSound(true)
    start(videoEl)
  }

  export function togglePlay() {
    if (!source || ended || videoError) return
    // The play button remains available when a paused clip's toolbar is hidden.
    if (!finePointer && hidden && !clean) onreveal()
    if (seekIntent) {
      // Pause immediately. Play must wait for the requested frame.
      if (seekIntent !== 'pause') pause()
      else {
        if (blocked && soundOn) audio.activate()
        seekIntent = 'resume'
      }
      return
    }
    if (!wantsPlay || paused) resume()
    else pause()
  }

  function onPlay() {
    if (!wantsPlay || seekIntent === 'pause') return videoEl.pause()
    paused = false
    started = true
  }
  function onPause() {
    if (!videoEl.paused) return
    paused = true
    hold.cancel()
    if (!timelineActive && started && wantsPlay) {
      meter?.interrupt('pause')
      wantsPlay = false
    }
  }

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
    meter?.seeking('settled')
    pendingFrame = null
    currentTime = video.currentTime
    const intent = seekIntent
    wantsPlay = intent === 'play' || intent === 'resume'
    seekIntent = undefined
    seekTarget = null
    seekDelayed = false
    if (wantsPlay && video.paused && atMediaTime(video, time)) {
      if (intent === 'resume') resume()
      else start(video)
    }
  }

  // A preview may have moved the clock but not yet supplied its frame when
  // the finger lifts. Keep the original write across preview and commit.
  function requestPosition(video: HTMLVideoElement, time: number) {
    // An unfinished seek already changed the clock. Do not use that clock
    // to justify a sparse frame when the user immediately reverses course.
    const from = pendingFrame || video.seeking ? time : video.currentTime
    pendingFrame = safari && video.readyState >= 2 ? { time, from } : null
    // Before the first visible frame, a seek replaces the resume position.
    // A callback for an earlier submission must not uncover this position.
    if (!hasFirstFrame && source?.node === video) {
      source.resumeAt = 0
      source.firstFrameAfter = performance.now()
    }
    video.currentTime = time
  }

  function armSeek(video: HTMLVideoElement, time: number) {
    if (videoEl !== video) return
    seekTarget = time
    if (Math.abs(video.currentTime - time) >= 0.08) requestPosition(video, time)
    cancelSeekWatch?.()
    const pending = pendingFrame
    const recovery = pending && !seekAttempts ? {
      from: pending.from,
      available: () => pendingFrame === pending && source?.node === video && video.parentNode === host && !!playback?.buffer?.loop
    } : undefined
    cancelSeekWatch = watchSeekFrame(video, time, () => { seekDelayed = true }, () => {
      if (videoEl !== video) return
      cancelSeekWatch = undefined
      if (!atMediaTime(video, time) && seekAttempts < 2 && !video.seeking) {
        seekAttempts += 1
        armSeek(video, time)
        return
      }
      settleSeek(video, time)
    }, recovery)
  }

  // Commit once, so decoding a new keyframe is never interrupted by a pointermove.
  // Playback waits until that frame is the one on screen.
  function seekTo(target: number, committed = true) {
    const video = videoEl
    if (!source || !Number.isFinite(target)) return
    meter?.interrupt('seek')
    playAttempt++
    const time = mediaTime(target)
    clearSeekFeedback()
    meter?.seeking(committed ? 'commit' : 'preview')
    // A pending play can leave the native element paused until data arrives.
    seekIntent ??= wantsPlay ? 'play' : 'pause'
    seekAttempts = 0
    const awaitingFrame = pendingFrame && Math.abs(pendingFrame.time - time) < 0.08
    if (!awaitingFrame && atMediaTime(video, time)) return settleSeek(video, time)
    armSeek(video, time)
  }

  function beginTimelineDrag() {
    if (!source) return
    meter?.interrupt('seek')
    hold.cancel()
    meter?.seeking('preview')
    draggingTimeline = true
    followTarget = null
    followIssued = -1
    seekIntent ??= wantsPlay ? 'play' : 'pause'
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
    requestPosition(video, time)
  }

  function onFollowSettled() {
    const video = videoEl
    if (!video || followTarget === null || !draggingTimeline || video.seeking) return
    if (Math.abs(followTarget - followIssued) >= 0.08) followFrame(followTarget)
  }

  function onVideoError() {
    if (!videoUrl || ended || !source || videoError) return
    measure?.playbackError(current.id)
    failedId = current.id
    blocked = false
    stopBinding()
    if (clean) onreveal()
  }

  function retryVideo() {
    if (!videoError || ended) return
    onretry()
    if (soundOn) audio.activate()
    bindSource(videoEl, clipId, videoUrl, true)
  }

  function finishScrub(target: number | null) {
    followTarget = null
    followIssued = -1
    if (draggingTimeline) {
      draggingTimeline = false
      onreveal()
    }
    if (ended || !source || videoError) return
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
    if (typeof node.requestVideoFrameCallback !== 'function' && firstFrameId !== current.id) {
      firstFrameId = current.id
      meter?.present('data')
    }
  }

  function syncViewport() {
    viewW = innerWidth
    viewH = innerHeight
  }

  // Mounting a surface and binding a file have different lifetimes. The
  // authorized element may stay mounted across several posts and retries.
  $effect(() => {
    const node = videoEl
    departures.delete(node)
    node.className = 'rg-player'
    node.playsInline = node.loop = true
    node.preload = 'auto'
    host.prepend(node)
    mounted = true
    visit?.mountedVideo(node)
    return () => {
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

  const clipId = $derived(current.id)
  function stopBinding(until?: number) {
    if (!source) return
    const { node, events } = source
    measure?.detach(node, until)
    meter = undefined
    events.abort()
    source = undefined
    playback = undefined
    decodedId = undefined
    playAttempt++
    hold.cancel()
    clearSeekFeedback()
    pendingFrame = null
    seekIntent = undefined
    timeline?.cancel()
    visit?.resetFrames()
    releaseSound(node)
  }

  function bindSource(node: HTMLVideoElement, id: string, src: string, retry = false) {
    draggingTimeline = false
    followTarget = null
    currentTime = duration = 0
    blocked = started = starved = false
    wantsPlay = true
    failedId = metadataId = decodedId = firstFrameId = prompt = undefined
    paused = true
    if (!src || ended) return

    const events = new AbortController()
    const owner = source = { node, events, resumeAt: 0, firstFrameAfter: 0 }
    const options = { signal: events.signal }
    const currentBinding = () => source === owner && node === videoEl && id === clipId && src === videoUrl
    const frames = typeof node.requestVideoFrameCallback === 'function'
    const decoded = () => {
      if (!currentBinding() || (node.readyState < 2 && frames)) return
      if (!frames && owner.resumeAt) {
        if (node.seeking || node.readyState < 2) return
        owner.resumeAt = 0
      }
      markDecoded(node)
    }
    node.addEventListener('loadedmetadata', noteVideoSize, options)
    node.addEventListener('loadeddata', decoded, options)
    node.addEventListener('playing', decoded, options)
    node.addEventListener('play', onPlay, options)
    node.addEventListener('pause', onPause, options)
    node.addEventListener('error', event => {
      if (currentBinding() && (node.error || !event.isTrusted)) onVideoError()
    }, options)
    node.addEventListener('timeupdate', onTime, options)
    node.addEventListener('seeked', onFollowSettled, options)
    node.addEventListener('click', tapVideo, options)
    node.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      event.stopPropagation()
      if (!event.repeat) togglePlay()
    }, options)
    if (visit) {
      const trace = visit
      if (!frames) trace.summary.noFrameSignal = true
      node.addEventListener('ratechange', () => trace.rate(node), options)
      for (const event of ['seeking', 'seeked', 'pause', 'emptied'])
        node.addEventListener(event, trace.resetFrames, options)
    }

    if (retry || selection?.origin !== 'preload' || selection.src !== src || node.src !== src) {
      prepareLoad(node)
      if (retry && node.src === src) node.load()
      else node.src = src
      if (!retry && selection?.origin === 'authorized' && selection.resumeAt && isFinite(selection.resumeAt)) {
        owner.resumeAt = currentTime = node.currentTime = selection.resumeAt
        if (!frames) node.addEventListener('seeked', decoded, options)
      }
    }
    const media = playback = observeMedia(node, events.signal)
    media.subscribe(() => { starved = media.since !== undefined }, events.signal)
    applySound(node)
    speed.set(node, rate)
    meter = measure?.bind(id, node, media, retry || !mounted ? 'current' : selection?.origin ?? 'new',
      { target: rate, locked: rateLocked, sound: soundOn })
    mounted = false
    if (node.readyState >= 2) decoded()
    noteVideoSize()
    if (frames) {
      let frameId = node.requestVideoFrameCallback(trackFrame)
      events.signal.addEventListener('abort', () => node.cancelVideoFrameCallback(frameId), { once: true })
      function trackFrame(now: number, metadata: VideoFrameCallbackMetadata) {
        if (!currentBinding()) return
        if (node.readyState >= 2 &&
          (!owner.firstFrameAfter || (metadata?.presentationTime ?? now) >= owner.firstFrameAfter) &&
          (!owner.resumeAt || (metadata && isResumeFrame(node, owner.resumeAt, metadata.mediaTime)))) {
          if (metadata && pendingFrame && isSeekFrame(pendingFrame.time, metadata.mediaTime, pendingFrame.from)) pendingFrame = null
          if (firstFrameId !== id) {
            owner.firstFrameAfter = owner.resumeAt = 0
            meter?.present('presented')
          }
          if (metadata && !draggingTimeline) {
            visit?.frame(node, metadata.mediaTime)
            media.frame(metadata.mediaTime)
            if (wantsPlay && !timelineActive) meter?.frame?.(metadata.mediaTime)
          }
          decodedId = firstFrameId = id
          if (!node.paused && !node.seeking && !draggingTimeline) currentTime = node.currentTime
        }
        frameId = node.requestVideoFrameCallback(trackFrame)
      }
    }
    start(node)
  }

  function clearSource(node: HTMLVideoElement) {
    if (!node.hasAttribute('src')) return
    node.removeAttribute('src')
    node.load()
  }

  $effect(() => {
    const node = videoEl, id = clipId, src = videoUrl
    if (ended || !id) return
    untrack(() => bindSource(node, id, src))
    return () => {
      stopBinding()
      if (!departures.has(node)) clearSource(node)
    }
  })

  $effect(() => {
    const node = videoEl, target = hold.active ? 2 : rate
    if (!source) return
    if (soundtrack) soundtrack.set(target)
    else speed.set(node, target)
  })

  $effect(() => {
    const active = meter
    if (!active) return
    const phase = timelineActive ? 'seeking' : prompt ? 'manual' : !wantsPlay ? 'paused'
      : !hasFirstFrame ? 'loading' : starved ? 'buffering' : 'waiting'
    const selected = { target: hold.active ? 2 : rate, locked: rateLocked, sound: soundOn }
    const muted = blocked
    untrack(() => active.state(phase, selected, muted))
  })

  export function surface() { return videoEl }
  export function retire(keep: boolean, until?: number) {
    const node = videoEl
    stopBinding(until)
    if (keep) {
      departures.add(node)
      node.muted = true
      return node
    }
    clearSource(node)
  }
  export function cancelDrag() { timeline?.cancel() }
  export function endSession() {
    ended = true
    stopBinding()
  }

  function pause() {
    meter?.interrupt('pause')
    playAttempt++
    wantsPlay = false
    paused = true
    hold.cancel()
    if (seekIntent) seekIntent = 'pause'
    videoEl.pause()
  }
</script>

<svelte:window onresize={syncViewport} />

<!-- End both the hold and its native click when the selected item changes,
     even without a binding. The playing element can still be reused. -->
{#key current.id}
  <div class="video-gestures" aria-hidden="true" use:gestures></div>
{/key}
{#if started && paused && !prompt && hasFirstFrame && !timelineActive && !clean}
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
      index={currentIndex} {count} {done} time={displayTime} {duration}
      paused={seekIntent ? seekIntent === 'pause' : paused}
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
