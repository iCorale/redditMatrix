import type { Attempt } from './diagnostics'
import type { Playback } from './playback'

type Counters = { dropped: number; total: number }
export type SeekPhase = 'preview' | 'commit' | 'settled'

function read(node: HTMLVideoElement): Counters | undefined {
  try {
    const value = node.getVideoPlaybackQuality?.()
    if (!value) return
    const { droppedVideoFrames: dropped, totalVideoFrames: total } = value
    if (dropped >= 0 && total >= dropped && Number.isFinite(total)) return { dropped, total }
  } catch { /* Optional browser counters can be unavailable on a released element. */ }
}

// Keep only positive deltas between consecutive observations of one source.
// A reset starts a fresh segment even if the next reading passes the old high.
// Reading again at the same counter values never adds the same frames twice.
export function observePlayback(node: HTMLVideoElement, media: Playback,
  changed: (patch: Partial<Attempt>) => void, prior?: Attempt) {
  const controller = new AbortController()
  const { signal } = controller
  let visible = !document.hidden
  let started = false, onTop = false, positioning = false
  let suspended = !visible
  let last: Counters | undefined
  let dropped = prior?.dropped ?? 0, presented = prior?.presented ?? 0
  let measured = prior?.presented !== undefined, reset = prior?.qualityReset ?? false
  let measuredHere = false
  let stalls = prior?.stalls ?? 0, stallMs = prior?.stallMs ?? 0
  let frameWaits = prior?.frameWaits ?? 0, frameWaitMs = prior?.frameWaitMs ?? 0
  let seeks = prior?.seeks ?? 0, seekMs = prior?.seekMs ?? 0
  let waitAt: number | undefined, seekAt: number | undefined

  function quality() {
    const now = started && visible ? read(node) : undefined
    if (last && now) {
      const lost = now.dropped - last.dropped, total = now.total - last.total
      if (lost >= 0 && total >= lost) {
        dropped += lost
        presented += total
        measuredHere = measured = true
      } else reset = true
    }
    last = now
    return { ...measured ? { dropped, presented } : {}, ...reset ? { qualityReset: true } : {} }
  }

  function snapshot(now = performance.now()) {
    const pending = waitAt === undefined ? 0 : Math.max(0, now - waitAt)
    return {
      ...quality(), stalls, seeks,
      frameWaits, frameWaitMs: Math.round(frameWaitMs + (onTop ? 0 : pending)),
      stallMs: Math.round(stallMs + (onTop ? pending : 0)),
      seekMs: Math.round(seekMs + (seekAt === undefined ? 0 : Math.max(0, now - seekAt)))
    }
  }

  function endWait(now = performance.now()) {
    if (waitAt === undefined) return
    const ms = Math.max(0, now - waitAt)
    waitAt = undefined
    if (onTop) {
      stallMs += ms
      changed({ stallMs: Math.round(stallMs) })
    } else {
      frameWaitMs += ms
      changed({ frameWaitMs: Math.round(frameWaitMs) })
    }
  }

  function checkWait() {
    if (!started || !visible || suspended || positioning || media.since === undefined || !media.playing) {
      if (waitAt !== undefined) endWait()
      return
    }
    if (waitAt !== undefined) return
    // Never include time before the first valid presentation, the latest
    // foreground interval or a user seek, even if waiting started earlier.
    waitAt = performance.now()
    changed(onTop ? { stalls: ++stalls } : { frameWaits: ++frameWaits })
  }

  // Controls can commit a seek as soon as metadata arrives. Start quality
  // and waiting separately, only on this binding's first usable frame.
  function present() {
    if (started) return
    started = true
    if (visible) last = read(node)
    checkWait()
  }

  function reveal() {
    if (onTop) return
    endWait()
    onTop = true
    checkWait()
  }

  function endSeek() {
    if (seekAt === undefined) return
    seekMs += Math.max(0, performance.now() - seekAt)
    seekAt = undefined
    changed({ seekMs: Math.round(seekMs) })
  }

  // Native seeking also fires for loop wraparound, drag previews and
  // keyframe retries. Only the timeline knows when a user commits a seek.
  function seek(phase: SeekPhase) {
    endSeek()
    positioning = phase !== 'settled'
    // The target frame can arrive while the player still needs data. The
    // subsequent stall starts now, even if the next event is already playing.
    if (!positioning) return checkWait()
    endWait()
    if (!visible || phase !== 'commit') return
    seekAt = performance.now()
    changed({ seeks: ++seeks })
  }

  media.subscribe(event => {
    // Returning to the tab alone is not evidence of another stall.
    if (visible && (event === 'waiting' || media.since === undefined)) suspended = false
    if (!started) return
    if (event === 'emptied') {
      last = undefined
      reset = true
      endSeek()
    }
    checkWait()
  }, signal)

  function visibility(hidden: boolean) {
    if (visible === !hidden) return
    if (hidden) {
      suspended = true
      endWait()
      endSeek()
      quality()
    }
    visible = !hidden
    last = started && visible ? read(node) : undefined
    if (visible && media.since === undefined) suspended = false
  }

  return {
    snapshot, visibility, seek, endWait, present, reveal,
    get measured() { return measuredHere },
    get revealed() { return onTop },
    stop(until?: number) {
      controller.abort()
      return snapshot(until)
    }
  }
}
