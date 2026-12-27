import type { VisitSummary } from '@utils/viewer/deepVisit'
import { untrack } from 'svelte'
import type { SoundEvent } from '@utils/viewer/soundtrack'
import { LONG_FRAME_MS, photoHandover, type Attempt, type DetailSample, type PhotoStages, type Sample, type SwitchContext } from '@utils/viewer/diagnostics'
import { observePlayback } from '@utils/viewer/videoMetrics'

type Mark = 'content' | 'frame' | 'revealed' | 'spinner' | 'failed' | 'unavailable'
export type Handover = Pick<Attempt, 'kind' | 'prepared' | 'known' | 'cover' | 'lookup' | 'waited' | 'ready'> & {
  visible: boolean
  node?: HTMLVideoElement
  photo?: PhotoStages
}

export const KEEP = 40
const VISIT_LIMIT = 20
let sequence = 0
let samples = $state.raw<Sample[]>([])
let removed = $state.raw<Sample[]>([])
let visits = $state.raw<VisitSummary[]>([])
let removedVisits = $state.raw<VisitSummary[]>([])
let timer: ReturnType<typeof setTimeout>

export const records = {
  get visits() { return visits },
  addVisit(summary: VisitSummary) {
    visits = [...visits, summary].slice(-VISIT_LIMIT)
  },
  get removed() { return removed.length + removedVisits.length },
  snapshot(viewer?: ViewerDiagnostics) {
    const live = viewer?.snapshot()
    return live ? [...samples, live].slice(-KEEP) : samples
  },
  clear(viewer?: ViewerDiagnostics) {
    viewer?.finish()
    removed = samples
    samples = []
    // Detach the saved snapshots. Late events from a cleared visit can
    // neither repopulate history nor mutate an entry restored by undo.
    removedVisits = visits.map(v => ({ ...v,
      state: ['active', 'opening', 'closing'].includes(v.state) ? 'interrupted' : v.state }))
    visits = []
    clearTimeout(timer)
    timer = setTimeout(() => { removed = []; removedVisits = [] }, 6000)
  },
  undo() {
    clearTimeout(timer)
    samples = [...removed, ...samples].slice(-KEEP)
    removed = []
    visits = [...removedVisits, ...visits].slice(-VISIT_LIMIT)
    removedVisits = []
  }
}

function empty(kind: Attempt['kind'], prepared = false): Attempt {
  return { kind, prepared, spinner: false, longFrames: 0, worstFrame: 0, stalls: 0 }
}

function bufferAhead(node: HTMLVideoElement) {
  try {
    const { buffered, currentTime } = node
    for (let i = 0; i < buffered.length; i++) {
      if (buffered.start(i) <= currentTime && currentTime <= buffered.end(i))
        return Math.round((buffered.end(i) - currentTime) * 10) / 10
    }
    return 0
  } catch { /* The media element may have discarded its ranges. */ }
}

// Keep one record per accepted switch. A manual retry owns a separate
// clock and can never overwrite the first attempt's timings or outcome.
export function createViewerDiagnostics(deep = false) {
  let live = $state.raw<Sample>()
  let id = ''
  let at = 0
  let raf = 0
  let generation = 0
  let soundOwner = 0
  let crossedBackground = false
  let video: ReturnType<typeof observePlayback> | undefined
  const current = () => live?.retry ?? live

  function withPatch(sample: Sample, patch: Partial<Attempt>) {
    return sample.retry ? { ...sample, retry: { ...sample.retry, ...patch } } : { ...sample, ...patch }
  }

  function update(patch: Partial<Attempt>) {
    if (live) live = withPatch(live, patch)
  }

  function snapshot(until = performance.now()) {
    if (!live) return
    if (video) return withPatch(live, video.snapshot(until))
    const active = current()
    if (active && active.frame === undefined && !active.outcome)
      return withPatch(live, { loadingMs: Math.round(until - at) })
    return live
  }

  function stopVideo(until?: number) {
    if (video) update(video.stop(until))
    video = undefined
  }

  function stopAttempt(until?: number) {
    generation++
    soundOwner++
    crossedBackground = document.hidden
    cancelAnimationFrame(raf)
    stopVideo(until)
  }

  function finish(until?: number) {
    stopAttempt(until)
    const finished = snapshot(until)
    if (!finished) return
    samples = [...samples, { ...finished, ended: true }].slice(-KEEP)
    live = undefined
    id = ''
  }

  function watchFrames() {
    if (document.hidden) return
    const owner = generation
    let last = at, longFrames = 0, worstFrame = 0
    function step(now: number) {
      if (owner !== generation || crossedBackground || document.hidden) return
      const gap = now - last
      last = Math.max(last, now)
      if (gap > LONG_FRAME_MS) {
        longFrames++
        worstFrame = Math.max(worstFrame, Math.round(gap))
        update({ longFrames, worstFrame })
      }
      if (now - at < 1000) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
  }

  function visibility(hidden: boolean) {
    video?.visibility(hidden)
    if (!hidden || !live || crossedBackground) return
    crossedBackground = true
    cancelAnimationFrame(raf)
    const active = current()
    if (active && active.frame === undefined && !active.outcome)
      update({ background: true, visibleThrough: active.content === undefined ? 'handoff' : 'content' })
  }

  function begin(next: string, start: number, context: SwitchContext, { visible, node, photo, ...handover }: Handover) {
    const handoff = Math.round(performance.now() - start)
    finish(start)
    id = next
    at = start
    live = {
      ...empty(handover.kind), ...handover, sequence: ++sequence, context, handoff,
      ...document.hidden ? { background: true } : {},
      ...visible ? { content: 0 } : {},
      ...node ? { ready: handover.ready ?? node.readyState, ahead: bufferAhead(node) } : {},
      ...handover.kind === 'image' ? photoHandover(photo, at) : {}
    }
    watchFrames()
  }

  function retry(target: string, visible = false, lookup = false) {
    if (!live || target !== id) return false
    stopAttempt()
    at = performance.now()
    const retry: Attempt = {
      ...empty(live.kind),
      ...visible ? { content: 0 } : {},
      ...lookup ? { known: false } : {},
      ...document.hidden ? { background: true } : {}
    }
    live = { ...live, retries: (live.retries ?? 0) + 1, retry }
    watchFrames()
    return true
  }

  function mark(target: string | undefined, event: Mark, frameSource?: Attempt['frameSource']) {
    const active = current()
    if (!live || !active || !target || target !== id || active.outcome || active.playbackFailed) return
    const elapsed = Math.round(performance.now() - at)
    if (event === 'spinner') return update({ spinner: true })
    if (event === 'failed' || event === 'unavailable') {
      stopAttempt()
      return update({ outcome: event, loadingMs: elapsed })
    }
    // The player has moved above its cover. A late image load behind it
    // cannot prove a first visible picture, even on the data-ready path.
    if (event === 'content' && active.frame !== undefined) return
    if (active[event] !== undefined) return
    if (event === 'frame' && live.retry) live = { ...live, recoveries: (live.recoveries ?? 0) + 1 }
    update({
      [event]: elapsed,
      ...frameSource ? { frameSource } : {},
      ...event === 'revealed' && crossedBackground ? { revealBackground: true } : {},
      ...event === 'frame' && frameSource !== 'data' && active.content === undefined ? { content: elapsed } : {}
    })
  }

  function watch(target: string, node: HTMLVideoElement) {
    const active = current()
    if (target !== id || video?.node === node || active?.frame === undefined || active.playbackFailed) return
    stopVideo()
    video = observePlayback(node, () => current()?.revealed !== undefined, update, current())
  }

  function detach(node: HTMLVideoElement, until?: number) {
    if (video?.node === node) stopVideo(until)
  }

  function seeking(node: HTMLVideoElement, active: boolean) {
    if (video?.node !== node) return
    if (active) video.seek()
    else video.endSeek()
  }

  function playbackError(target: string) {
    if (!live || target !== id || current()?.frame === undefined) return
    stopAttempt()
    update({ playbackFailed: true })
  }

  function note(target: string, patch: Partial<Attempt>) {
    if (!live || target !== id) return
    if (patch.lookupTime !== undefined && current()?.known !== false) return
    update(patch)
  }

  // The audio track can finish preparing after a retry or an A → B → A.
  function soundFor(target: string) {
    const owner = ++soundOwner
    return (event: SoundEvent) => untrack(() => {
      const active = current()
      if (!active || target !== id || owner !== soundOwner) return
      const stats: NonNullable<Attempt['sound']> = { changes: 0, jumps: 0, fallback: {}, ...active.sound }
      if (event.type === 'prepare') {
        stats.ready = undefined
        stats.background = undefined
      }
      if (event.type === 'ready') {
        stats.ready = Math.round(performance.now() - at)
        stats.background = crossedBackground
      }
      if (event.type === 'change') {
        stats.changes++
        const reason = event.reason
        if (reason) stats.fallback = { ...stats.fallback, [reason]: (stats.fallback[reason] ?? 0) + 1 }
      }
      if (event.type === 'jump') stats.jumps++
      update({ sound: stats })
    })
  }

  function detail(target: string, sample: DetailSample) {
    const active = current()
    if (!active || target !== id) return
    const count = (active.detailCount ?? 0) + 1
    const details = [...active.details ?? [], { ...sample, ordinal: count }]
    if (details.length > (deep ? 64 : 16)) details.splice(1, 1)
    update({ details, detailCount: count, slowestDetail: Math.max(sample.ms, active.slowestDetail ?? 0) })
  }

  return {
    get live() { return live },
    begin, mark, watch, detach, seeking, note, retry, playbackError, soundFor, detail, finish, snapshot, visibility
  }
}

export type ViewerDiagnostics = ReturnType<typeof createViewerDiagnostics>
