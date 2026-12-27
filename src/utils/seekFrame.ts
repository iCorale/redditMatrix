// On a replacement element WebKit can submit frame zero even after seeking
// clears. Trust a matching frame immediately (it may be the only paused
// frame), and allow sparse frames or a real loop wrap after the seek.
export function isResumeFrame(video: HTMLVideoElement, target: number, mediaTime: number) {
  if (Math.abs(mediaTime - target) < 0.08) return true
  if (video.seeking) return false
  return mediaTime !== 0 || video.currentTime + 0.08 < target
}

/** Observe one committed seek. The caller can replace or cancel it without seeking again. */
export function watchSeekFrame(video: HTMLVideoElement, target: number, onSlow: () => void, onDone: () => void) {
  const events = new AbortController()
  const options = { signal: events.signal }
  const slowTimer = setTimeout(onSlow, 300)
  let frameId: number | undefined
  let paintId: number | undefined
  let seekedAt = Infinity
  const canObserveFrames = typeof video.requestVideoFrameCallback === 'function'

  function cancel() {
    events.abort()
    clearTimeout(slowTimer)
    if (frameId !== undefined) video.cancelVideoFrameCallback(frameId)
    if (paintId !== undefined) cancelAnimationFrame(paintId)
  }

  function finish() {
    if (events.signal.aborted) return
    cancel()
    onDone()
  }

  function onFrame(_now: number, frame: VideoFrameCallbackMetadata) {
    if (events.signal.aborted) return
    frameId = undefined
    // A queued pre-seek frame can arrive first. A paused target frame can
    // also arrive before the browser dispatches its seeked event.
    if (!video.seeking && (frame.presentationTime >= seekedAt || Math.abs(frame.mediaTime - target) < 0.08)) finish()
    else frameId = video.requestVideoFrameCallback(onFrame)
  }

  function afterSeek() {
    if (video.seeking || video.readyState < video.HAVE_CURRENT_DATA) return
    seekedAt = Math.min(seekedAt, performance.now())
    // A paused video need not present another frame (e.g. a seek within the
    // same frame). Give the decoded position a paint before releasing the UI.
    if ((!canObserveFrames || video.paused || video.ended) && paintId === undefined) {
      paintId = requestAnimationFrame(() => { paintId = requestAnimationFrame(finish) })
    }
  }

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
