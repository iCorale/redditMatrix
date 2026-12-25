import type { SoundEvent } from '@utils/viewer/soundtrack'
import { onDestroy, untrack } from 'svelte'
import { LONG_FRAME_MS, photoHandover, type DetailSample, type PhotoStages, type Sample } from '@utils/viewer/diagnostics'

type Mark = 'content' | 'frame' | 'revealed' | 'spinner' | 'stall' | 'failed' | 'unavailable'
/** What the switch had in hand when it committed. */
export type Handover = Pick<Sample, 'kind' | 'prepared' | 'known' | 'cover' | 'lookup' | 'waited'> & {
  visible: boolean
  node?: HTMLVideoElement
  photo?: PhotoStages
}
export const KEEP = 40

// Kept across lightbox openings until the tab closes or the list is cleared.
let samples = $state.raw<Sample[]>([])

let removed = $state.raw<Sample[]>([])
let timer: ReturnType<typeof setTimeout>

export const records = {
  get samples() { return samples },
  get removed() { return removed.length },
  snapshot(live?: Sample) {
    return live ? [...samples, live].slice(-KEEP) : samples
  },
  clear(viewer?: ViewerDiagnostics) {
    viewer?.finish()
    removed = samples
    samples = []
    clearTimeout(timer)
    timer = setTimeout(() => { removed = [] }, 6000)
  },
  undo() {
    clearTimeout(timer)
    samples = [...removed, ...samples].slice(-KEEP)
    removed = []
  }
}

// Post ids stay inside the recorder to match late events to their switch.
export function createViewerDiagnostics() {
  let live = $state.raw<Sample>()
  let id = ''
  let at = 0
  let raf = 0
  let quality: { node: HTMLVideoElement; dropped: number; total: number } | undefined

  function update(patch: Partial<Sample>) {
    if (live) live = { ...live, ...patch }
  }

  function readQuality(node: HTMLVideoElement) {
    const value = node.getVideoPlaybackQuality?.()
    return value && { dropped: value.droppedVideoFrames, total: value.totalVideoFrames }
  }

  function finish() {
    cancelAnimationFrame(raf)
    if (!live) return
    if (quality) {
      const now = readQuality(quality.node)
      if (now) update({ dropped: now.dropped - quality.dropped, presented: now.total - quality.total })
    }
    samples = [...samples, live].slice(-KEEP)
    live = undefined
    quality = undefined
    id = ''
  }

  function watchFrames() {
    let last = performance.now()
    const start = last
    let longFrames = 0
    let worstFrame = 0
    const step = (now: number) => {
      const gap = now - last
      last = now
      if (gap > LONG_FRAME_MS) {
        longFrames++
        worstFrame = Math.max(worstFrame, Math.round(gap))
        update({ longFrames, worstFrame })
      }
      if (now - start < 1000) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }

  // Seconds buffered past the playhead, to one decimal.
  function bufferAhead(node: HTMLVideoElement) {
    const { buffered, currentTime } = node
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime + 0.05 && currentTime <= buffered.end(i))
        return Math.round((buffered.end(i) - currentTime) * 10) / 10
    }
    return 0
  }

  function begin(next: string, { visible, node, photo, ...handover }: Handover) {
    finish()
    id = next
    at = performance.now()
    live = {
      ...handover, spinner: false, longFrames: 0, worstFrame: 0, stalls: 0,
      ...visible ? { content: 0 } : {},
      ...node ? { ready: node.readyState, ahead: bufferAhead(node) } : {},
      ...handover.kind === 'image' ? photoHandover(photo, at) : {}
    }
    watchFrames()
  }

  function mark(target: string | undefined, event: Mark) {
    if (!live || !target || target !== id) return
    const elapsed = Math.round(performance.now() - at)
    if (event === 'spinner') return update({ spinner: true })
    // Waiting before the cover leaves is the start-up delay, already in `revealed`.
    if (event === 'stall') return live.revealed === undefined ? undefined : update({ stalls: live.stalls + 1 })
    if (event === 'failed' || event === 'unavailable') return update({ outcome: event })
    if (live[event] !== undefined) return
    update(event === 'revealed' || live.content !== undefined ? { [event]: elapsed } : { [event]: elapsed, content: elapsed })
  }

  /** Count dropped frames from the first presented frame of this switch. */
  function watch(target: string | undefined, node: HTMLVideoElement) {
    if (!live || target !== id || quality) return
    const value = readQuality(node)
    if (value) quality = { node, ...value }
  }

  /** Details known once the post shows, such as file size or lookup time. */
  function note(target: string | undefined, patch: Partial<Sample>) {
    if (live && target === id) update(patch)
  }

  function sound(target: string, event: SoundEvent) {
    const sample = untrack(() => live)
    if (!sample || target !== id) return
    const stats: NonNullable<Sample['sound']> = { changes: 0, jumps: 0, fallback: {}, ...sample.sound }
    if (event.type === 'prepare') stats.ready = undefined
    if (event.type === 'ready') stats.ready = Math.round(performance.now() - at)
    if (event.type === 'change') {
      stats.changes++
      const reason = event.reason
      if (reason) stats.fallback = { ...stats.fallback, [reason]: (stats.fallback[reason] ?? 0) + 1 }
    }
    if (event.type === 'jump') stats.jumps++
    live = { ...sample, sound: stats }
  }

  /** One zoomed detail patch drawn while this post is current. */
  function detail(target: string, sample: DetailSample) {
    if (live && target === id) update({ details: [...live.details ?? [], sample] })
  }

  onDestroy(finish)

  return {
    get live() { return live },
    begin, mark, watch, note, sound, detail, finish
  }
}

export type ViewerDiagnostics = ReturnType<typeof createViewerDiagnostics>
