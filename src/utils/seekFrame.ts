// On a replacement element WebKit can submit frame zero even after seeking
// clears. Trust a matching frame immediately (it may be the only paused
// frame), and allow sparse frames or a real loop wrap after the seek.
export function isResumeFrame(video: HTMLVideoElement, target: number, mediaTime: number) {
  if (Math.abs(mediaTime - target) < 0.08) return true
  if (video.seeking) return false
  return mediaTime !== 0 || video.currentTime + 0.08 < target
}

type SeekVideo = HTMLVideoElement & { videoTracks?: ArrayLike<{ selected: boolean }> }

export function atMediaTime(video: HTMLVideoElement, time: number) {
  return !video.seeking && Math.abs(video.currentTime - time) < 0.08
}

// A 1 fps clip at 5.25s presents the frame stamped 5s. Allow that lag
// on a clear jump, but not when it overlaps the position we came from.
export function isSeekFrame(target: number, mediaTime: number, from = target) {
  const lag = target - mediaTime
  return Math.abs(lag) < 0.08 || (lag > 0 && lag < 1 && lag * 2 < Math.abs(target - from))
}

/** Observe one committed seek. The caller can replace or cancel it without seeking again. */
export function watchSeekFrame(video: SeekVideo, target: number, onSlow: () => void, onDone: (landed: boolean) => void,
  recovery?: { from: number; available?: () => boolean }) {
  const events = new AbortController()
  const options = { signal: events.signal }
  const slowTimer = setTimeout(() => {
    onSlow()
    if (stalled()) refreshTimer = setTimeout(refreshTrack, 600)
    else releaseTrack()
  }, 300)
  let frameId: number | undefined
  let paintId: number | undefined
  let seekedAt = Infinity
  const started = performance.now()
  const playing = !video.paused
  let peakRate = video.playbackRate
  let targetFrame = false
  let landed = false
  const canObserveFrames = typeof video.requestVideoFrameCallback === 'function'

  // A paused WebKit decoder can stay in seeking with the entire clip local.
  // Rewriting currentTime may emit seeked but leave the old picture on screen.
  // Reselect only the original video track, without changing the clock,
  // audio or play intent. The original frame watch still decides completion.
  let refreshTimer: ReturnType<typeof setTimeout> | undefined
  let track = recovery?.available && video.paused && video.videoTracks?.length === 1 &&
    !video.ownerDocument.hidden && video.videoTracks[0].selected ? video.videoTracks[0] : undefined
  if (track) {
    video.ownerDocument.addEventListener('visibilitychange', releaseTrack, options)
    video.addEventListener('play', releaseTrack, options)
    video.addEventListener('ended', releaseTrack, options)
  }

  function stopRefresh() {
    track = undefined
    clearTimeout(refreshTimer)
  }

  function stalled() {
    return track?.selected && video.videoTracks?.length === 1 && video.videoTracks[0] === track &&
      video.isConnected && !video.ownerDocument.hidden && video.paused && !video.ended && !video.error &&
      (video.seeking || (canObserveFrames && isFinite(seekedAt))) &&
      video.readyState === 4 && Math.abs(video.currentTime - target) < 0.08 && recovery?.available?.()
  }

  function releaseTrack() {
    if (!track) return
    stopRefresh()
    if (isFinite(seekedAt)) afterSeek()
  }

  function refreshTrack() {
    if (!track || !stalled()) return releaseTrack()
    const original = track
    const pending = video.seeking
    original.selected = false
    original.selected = true
    // At most once during native seeking and once if it then ends without
    // presenting. Keep a bounded paint fallback for sparse or same frames.
    refreshTimer = setTimeout(() => {
      if (pending && !video.seeking) refreshTrack()
      else releaseTrack()
    }, 600)
  }

  function cancel() {
    events.abort()
    stopRefresh()
    clearTimeout(slowTimer)
    if (frameId !== undefined) video.cancelVideoFrameCallback(frameId)
    if (paintId !== undefined) cancelAnimationFrame(paintId)
  }

  function finish() {
    if (events.signal.aborted) return
    cancel()
    onDone(landed)
  }

  // Dispatch can be delayed past a pause, rate change or even the end of
  // the loop. Only count travel possible since this playing seek began.
  // A return to zero needs a fresh target frame as evidence of the wrap.
  function reachedWhilePlaying(now: number) {
    if (!playing || video.seeking) return false
    if (atMediaTime(video, target)) return true
    let ahead = video.currentTime - target
    if (ahead < 0 && targetFrame && video.loop && video.duration > target) ahead += video.duration
    const travel = (now - started) * Math.max(peakRate, video.playbackRate) / 1000
    return ahead >= 0 && ahead <= travel + 0.08
  }

  function onFrame(_now: number, frame: VideoFrameCallbackMetadata) {
    if (events.signal.aborted) return
    frameId = undefined
    // A queued pre-seek frame can arrive first. A paused target frame can
    // also arrive before the browser dispatches its seeked event.
    const matching = isSeekFrame(target, frame.mediaTime, recovery?.from)
    if (matching) stopRefresh()
    if (matching && frame.presentationTime >= started) {
      targetFrame = true
      if (reachedWhilePlaying(performance.now())) landed = true
    }
    if (!video.seeking && (matching || (frame.presentationTime >= seekedAt && !stalled()))) finish()
    else frameId = video.requestVideoFrameCallback(onFrame)
  }

  function afterSeek() {
    if (video.seeking || video.readyState < video.HAVE_CURRENT_DATA) return
    seekedAt = Math.min(seekedAt, performance.now())
    // Keyboard seeks keep playing. A later frame can be hundreds of ms
    // beyond a correct landing. Don't rewind to revalidate the same seek.
    if (reachedWhilePlaying(seekedAt)) {
      landed = true
      if (targetFrame) return finish()
    }
    if (stalled()) return
    stopRefresh()
    // A paused video need not present another frame (e.g. a seek within the
    // same frame). Give the decoded position a paint before releasing the UI.
    if ((!canObserveFrames || video.paused || video.ended) && paintId === undefined) {
      paintId = requestAnimationFrame(() => { paintId = requestAnimationFrame(finish) })
    }
  }

  if (playing) video.addEventListener('ratechange', () => { peakRate = Math.max(peakRate, video.playbackRate) }, options)
  video.addEventListener('seeked', afterSeek, options)
  video.addEventListener('loadeddata', afterSeek, options)
  video.addEventListener('pause', afterSeek, options)
  video.addEventListener('ended', afterSeek, options)
  video.addEventListener('error', finish, options)
  video.addEventListener('emptied', finish, options)
  if (canObserveFrames) frameId = video.requestVideoFrameCallback(onFrame)
  if (!video.seeking) afterSeek()
  return cancel
}
