import type { Attempt } from './diagnostics'

type Counters = { dropped: number; total: number }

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
export function observePlayback(node: HTMLVideoElement, revealed: () => boolean,
  changed: (patch: Partial<Attempt>) => void, prior?: Attempt) {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let visible = !document.hidden
  let last = visible ? read(node) : undefined
  let dropped = prior?.dropped ?? 0, presented = prior?.presented ?? 0
  let measured = prior?.presented !== undefined, reset = prior?.qualityReset ?? false
  let stalls = prior?.stalls ?? 0, stallMs = prior?.stallMs ?? 0
  let seeks = prior?.seeks ?? 0, seekMs = prior?.seekMs ?? 0
  let stallAt: number | undefined, seekAt: number | undefined
  let stalledPosition = 0

  function quality() {
    const now = visible ? read(node) : undefined
    if (last && now) {
      const lost = now.dropped - last.dropped, total = now.total - last.total
      if (lost >= 0 && total >= lost) {
        dropped += lost
        presented += total
        measured = true
      } else reset = true
    }
    last = now
    return { ...measured ? { dropped, presented } : {}, ...reset ? { qualityReset: true } : {} }
  }

  function snapshot(now = performance.now()) {
    return {
      ...quality(), stalls, seeks,
      stallMs: Math.round(stallMs + (stallAt === undefined ? 0 : now - stallAt)),
      seekMs: Math.round(seekMs + (seekAt === undefined ? 0 : now - seekAt))
    }
  }

  function endWait() {
    if (stallAt === undefined) return
    stallMs += performance.now() - stallAt
    stallAt = undefined
    changed({ stallMs: Math.round(stallMs) })
  }

  function endSeek() {
    if (seekAt === undefined) return
    seekMs += performance.now() - seekAt
    seekAt = undefined
    changed({ seekMs: Math.round(seekMs) })
  }

  // Native seeking also fires for loop wraparound, drag previews and
  // keyframe retries. Only the timeline knows when a user commits a seek.
  function seek() {
    endWait()
    endSeek()
    if (!visible) return
    seekAt = performance.now()
    changed({ seeks: ++seeks })
  }

  node.addEventListener('waiting', () => {
    if (!visible || node.paused || node.seeking || seekAt !== undefined || stallAt !== undefined || !revealed()) return
    stalledPosition = node.currentTime
    stallAt = performance.now()
    changed({ stalls: ++stalls })
  }, options)
  for (const event of ['playing', 'pause', 'ended', 'seeking']) node.addEventListener(event, endWait, options)
  node.addEventListener('timeupdate', () => {
    // WebKit can recover without emitting playing.
    if (stallAt !== undefined && !node.seeking && node.readyState >= 3 && node.currentTime > stalledPosition) endWait()
  }, options)
  node.addEventListener('emptied', () => {
    last = undefined
    reset = true
    endWait()
    endSeek()
  }, options)

  function visibility(hidden: boolean) {
    if (visible === !hidden) return
    if (hidden) {
      endWait()
      endSeek()
      quality()
    }
    visible = !hidden
    last = visible ? read(node) : undefined
  }

  return {
    node, snapshot, visibility, seek, endSeek,
    stop(until?: number) {
      controller.abort()
      return snapshot(until)
    }
  }
}
