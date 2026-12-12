<script lang="ts">
  import { createEventDispatcher, onDestroy } from 'svelte'
  import type { Post } from '@utils/api'
  import { watchSeekFrame } from '@utils/seekFrame'
  import VideoTimeline from './VideoTimeline.svelte'

  export let current: Post
  export let currentIndex: number
  export let count: number
  export let done: boolean
  export let videoUrl: string
  export let posterUrl: string
  export let finePointer: boolean
  export let hidden: boolean
  export let soundOn: boolean
  export let draggingTimeline = false
  export let videoError = false

  const dispatch = createEventDispatcher()
  let timeline: VideoTimeline
  let videoEl: HTMLVideoElement | undefined
  let followTarget: number | null = null
  let followIssued = -1
  let scrubFrom = 0
  let resumeAfterSeek = false
  let seekAttempts = 0
  // Playing a looping clip from its exact end restarts it at the first frame.
  const END_GAP = 0.1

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

  function applySound(node: HTMLVideoElement) {
    const muted = !soundOn
    node.defaultMuted = muted
    node.muted = muted
    if (muted) node.setAttribute('muted', '')
    else node.removeAttribute('muted')
  }

  export function toggleSound() {
    soundOn = !soundOn
    dispatch('sound', soundOn)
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

  export function togglePlay() {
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
    dispatch('begin')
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
      dispatch('reveal')
    }
    if (!videoEl || videoError) return
    // Esc and a cancelled drag put the clip back where the gesture started.
    seekTo(target === null ? scrubFrom : target, resume)
  }

  export function enterFullscreen() {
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

  export function cancelDrag() { timeline?.cancel() }
  export function pause() { videoEl?.pause() }
  onDestroy(clearSeekFeedback)
</script>

<svelte:window on:resize={fitVideoBox} on:fullscreenchange={onFullscreenChange} />

<div class="player">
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
      if (!finePointer && hidden) dispatch('reveal')
      else togglePlay()
    }}
  ></video>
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
  <VideoTimeline bind:this={timeline} title={current.title} author={current.author}
    index={currentIndex} {count} {done} time={displayTime} {duration} {paused}
    {hidden} seeking={seekTarget !== null} waiting={seekDelayed}
    on:begin={beginTimelineDrag} on:follow={(e) => followFrame(e.detail)}
    on:end={(e) => finishScrub(e.detail)}
    on:seek={(e) => seekTo(e.detail)} on:toggle={togglePlay} on:wake />
{/if}

<style lang="scss">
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

  .detail-error {
    color: #fff;
    text-align: center;
    z-index: 5;
  }
  .detail-error button { min-height: 44px; color: inherit; padding: 0.5rem 0.8rem; background: none; border: 0; cursor: pointer; }
  .detail-error { position: absolute; bottom: 12%; background: #222; padding: 0.5rem; border-radius: 0.5rem; }
</style>
