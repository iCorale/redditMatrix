// One observer per foreground source. Attach before play(), even when the
// scheduler, quality counters or the user enabling sound will join later.
export type Playback = ReturnType<typeof observeMedia>

type Listener = (event: string) => void

// A slide or user intervention cancels the whole interval. A transition
// between lookup, first frame and buffering keeps the existing timer.
export function delayFeedback(show: () => void) {
  const timer = setTimeout(show, 220)
  return () => clearTimeout(timer)
}

// Unknown ranges are different from a known gap. Only a continuous range
// that covers the entire loop counts as unbounded playable time.
export function bufferAt(node: HTMLVideoElement) {
  try {
    const ranges = node.buffered
    const at = node.currentTime
    if (!ranges.length) return
    for (let i = 0; i < ranges.length; i++) {
      const end = ranges.end(i), start = ranges.start(i)
      if (start <= at && at <= end)
        return { media: end - at, loop: start < 0.05 && end >= node.duration - 0.05 }
    }
    return { media: 0, loop: false }
  } catch { /* Some players discard their ranges during a source change. */ }
}

export function playableSeconds(node: HTMLVideoElement, buffer = bufferAt(node)) {
  if (node.readyState < 2 || node.seeking || !buffer) return 0
  return buffer.loop ? Infinity : buffer.media / node.playbackRate
}

export function observeMedia(node: HTMLVideoElement, signal: AbortSignal) {
  const listeners = new Set<Listener>()
  let clock = node.currentTime
  let previousFrame: number | undefined
  let seeking = node.seeking
  let moving = false
  let since: number | undefined
  let outputHeld = false
  let downloadsHeld = false
  const playing = () => !node.paused && !node.seeking && !seeking && !node.ended

  function reset() {
    clock = node.currentTime
    previousFrame = undefined
    moving = false
  }

  function wait() {
    since ??= performance.now()
    outputHeld = downloadsHeld = true
  }

  function advance() {
    // Even an unreadable TimeRanges must not put a spinner over real motion.
    // A new download, however, needs stronger evidence than the current sound.
    const started = !moving || since !== undefined
    moving = true
    since = undefined
    if ((!outputHeld && !downloadsHeld) || node.readyState < 3) return started
    const buffer = bufferAt(node)
    if (buffer && !buffer.loop && buffer.media <= 0) return started
    const resumed = outputHeld || (!!buffer && downloadsHeld)
    outputHeld = false
    if (buffer) downloadsHeld = false
    return started || resumed
  }

  function publish(event: string) {
    for (const listen of listeners) listen(event)
  }

  function update({ type }: Event) {
    if (type === 'pause' && !node.paused) return
    if (type === 'seeking') seeking = true
    if (type === 'seeked' || type === 'emptied') seeking = false
    if (type === 'emptied') {
      reset()
      since = undefined
      outputHeld = downloadsHeld = false
    } else if (type === 'waiting') {
      reset()
      // Chromium fires waiting even for a fully local loop seek. Do not
      // tear down the next clips for a decode-only gap, or clear a real
      // stall that preceded the seek.
      if (!((seeking || node.seeking) && node.loop && bufferAt(node)?.loop)) wait()
      // Seeking owns the UI, but an actual stall still gates background
      // work. A seeked position by itself cannot lift that gate.
      if (!playing()) since = undefined
    } else if (!playing() || type === 'seeked' || type === 'ended') {
      reset()
      // An old waiting survives a seek for download purposes. The UI and
      // stall meter end the episode as soon as the user intervenes.
      since = undefined
    } else if (type === 'loadeddata' && !node.requestVideoFrameCallback && node.readyState !== 2) {
      // The data-ready path has no presentation callback to finish startup.
      // It does not give background work permission to spend bandwidth.
      since = undefined
    } else if (type === 'playing' && node.readyState >= 3) {
      since = undefined
      outputHeld = downloadsHeld = false
    } else if (type === 'timeupdate') {
      if (node.currentTime > clock) advance()
      else if (node.currentTime < clock) reset()
      clock = node.currentTime
    }
    if (playing() && !moving && node.readyState === 2 && type !== 'seeking') waitForData()
    publish(type)
  }

  function waitForData() {
    // HAVE_CURRENT_DATA alone can display a poster frame. Don't hold the
    // normal preload budget forever if no native waiting event followed.
    since ??= performance.now()
  }

  for (const type of ['play', 'playing', 'waiting', 'pause', 'ended', 'seeking', 'seeked', 'emptied',
    'loadedmetadata', 'loadeddata', 'progress', 'ratechange', 'timeupdate'])
    node.addEventListener(type, update, { signal })
  signal.addEventListener('abort', () => listeners.clear(), { once: true })

  return {
    get buffer() { return bufferAt(node) },
    get playing() { return playing() },
    get seeking() { return seeking || node.seeking },
    get since() { return since },
    get moving() { return moving },
    get blocked() { return downloadsHeld },
    get running() { return playing() && !outputHeld && node.readyState >= 3 },
    subscribe(listener: Listener, until: AbortSignal) {
      if (signal.aborted || until.aborted) return
      listeners.add(listener)
      if (signal !== until) until.addEventListener('abort', () => listeners.delete(listener), { once: true })
    },
    // Use the player's existing frame loop. No extra subscription or
    // scheduling work on the steady-state path.
    frame(time: number) {
      if (!playing() || !Number.isFinite(time) || node.readyState < 2) {
        previousFrame = undefined
        return
      }
      const last = previousFrame
      previousFrame = time
      if (last !== undefined && time < last) return reset()
      if (moving && !outputHeld && !downloadsHeld) return
      if (last !== undefined && time > last) {
        if (advance()) publish('advance')
      } else if (!moving && since === undefined && node.readyState === 2) {
        waitForData()
        publish('frame')
      }
    }
  }
}
