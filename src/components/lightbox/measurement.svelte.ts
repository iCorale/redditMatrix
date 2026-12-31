import type { VisitSummary } from '@utils/viewer/deepVisit'
import { untrack } from 'svelte'
import type { SoundEvent } from '@utils/viewer/soundtrack'
import type { Playback } from '@utils/viewer/playback'
import { interrupted, recordSegment, type Interruption, type Origin, type Prompt, type SelectionState, type VideoPhase } from '@utils/viewer/videoTrace'
import { LONG_FRAME_MS, photoHandover, type Attempt, type DetailSample, type PhotoStages, type Sample, type SwitchContext } from '@utils/viewer/diagnostics'
import { observePlayback, type SeekPhase } from '@utils/viewer/videoMetrics'

type Mark = 'content' | 'frame' | 'revealed' | 'spinner' | 'failed' | 'unavailable' | 'lookup'
export type Handover = Pick<Attempt, 'kind' | 'prepared' | 'known' | 'cover' | 'lookup' | 'waited' | 'ready' | 'ahead'> & {
  visible: boolean
  photo?: PhotoStages
  readStages?: (retryAt?: number) => Partial<Attempt>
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

function empty(kind: Attempt['kind'], deep: boolean): Attempt {
  return {
    kind, prepared: false, spinner: false, longFrames: 0, worstFrame: 0, stalls: 0,
    ...deep && kind !== 'image' ? { trace: { count: 0, ...document.hidden ? { interrupted: 'background' as const } : {} } } : {}
  }
}

// Keep one record per accepted switch. A manual retry owns a separate
// clock and can never overwrite the first attempt's timings or outcome.
export function createViewerDiagnostics(depth: VisitSummary | boolean = false) {
  const deep = !!depth
  const visit = typeof depth === 'object' ? depth : undefined
  let live = $state.raw<Sample>()
  // Only the active switch may consult the live transfer. Never put the
  // reader (or its source key) in a snapshot, history or undo record.
  let readStages: Handover['readStages']
  let id = ''
  let at = 0
  let raf = 0
  let generation = 0
  let soundOwner = 0
  let crossedBackground = false
  let video: ReturnType<typeof observePlayback> | undefined
  let binding: { node: HTMLVideoElement; controller: AbortController; baseline: Partial<Attempt> } | undefined
  let segment: ReturnType<typeof recordSegment> | undefined
  const current = () => live?.retry ?? live

  function withPatch(sample: Sample, patch: Partial<Attempt>) {
    return sample.retry ? { ...sample, retry: { ...sample.retry, ...patch } } : { ...sample, ...patch }
  }

  function update(patch: Partial<Attempt>) {
    if (!live) return
    // Count the first outcome once, even if the row later falls out of
    // the 40-entry window or playback resumes after the interruption.
    if (visit && patch.trace && !live.retry && !live.trace?.advance && !live.trace?.interrupted) {
      const { interrupted: why, advance } = patch.trace
      if (why) visit.interrupted = { ...visit.interrupted, [why]: (visit.interrupted[why] ?? 0) + 1 }
      else if (advance?.kind === 'frame') visit.frameAdvances++
      else if (advance) visit.clockAdvances++
    }
    live = withPatch(live, patch)
  }

  function quality(patch: Partial<Attempt>) {
    return binding && segment && video?.measured ? { ...patch, trace: segment.quality(patch, binding.baseline) } : patch
  }

  function completedStages(active: Attempt) {
    if (active.kind === 'image' || active.known === false) return readStages?.(live?.retry ? at : undefined)
  }

  function snapshot(until = performance.now()) {
    if (!live) return
    const active = current()
    const patch = video && quality(video.snapshot(until))
    if (active && active.frame === undefined && !active.outcome)
      return withPatch(live, { ...patch, ...completedStages(active), loadingMs: Math.round(until - at) })
    return patch ? withPatch(live, patch) : live
  }

  function stopVideo(until?: number) {
    segment?.sync()
    if (video) update(quality(video.stop(until)))
    binding?.controller.abort()
    soundOwner++
    binding = segment = undefined
    video = undefined
  }

  function stopAttempt(until?: number) {
    generation++
    crossedBackground = document.hidden
    cancelAnimationFrame(raf)
    stopVideo(until)
  }

  function interrupt(reason: Interruption) {
    if (segment) return segment.interrupt(reason)
    const trace = current()?.trace
    if (trace && !trace.advance && !trace.interrupted) update({ trace: interrupted(trace, reason) })
  }

  function finish(until?: number, reason: Interruption = 'closed') {
    interrupt(reason)
    stopAttempt(until)
    const finished = snapshot(until)
    readStages = undefined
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
    segment?.visibility(hidden)
    if (hidden && !segment) interrupt('background')
    if (!hidden || !live || crossedBackground) return
    crossedBackground = true
    cancelAnimationFrame(raf)
    const active = current()
    if (active && active.frame === undefined && !active.outcome)
      update({ background: true, visibleThrough: active.content === undefined ? 'handoff' : 'content' })
  }

  function begin(next: string, start: number, context: SwitchContext, { visible, ahead, photo, readStages: read, ...handover }: Handover) {
    const handoff = Math.round(performance.now() - start)
    finish(start, 'switch')
    id = next
    readStages = read
    at = start
    live = {
      ...empty(handover.kind, deep), ...handover, sequence: ++sequence, context, handoff,
      ...document.hidden ? { background: true } : {},
      ...visible ? { content: 0 } : {},
      ...ahead === undefined ? {} : { ahead: Math.round(ahead * 10) / 10 },
      ...handover.kind === 'image' ? photoHandover(photo, at) : {}
    }
    if (visit && live.trace) {
      visit.videoSwitches++
      if (live.trace.interrupted === 'background')
        visit.interrupted = { ...visit.interrupted, background: (visit.interrupted.background ?? 0) + 1 }
    }
    watchFrames()
  }

  function retry(target: string, visible = false, lookup = false) {
    if (!live || target !== id) return false
    stopAttempt()
    at = performance.now()
    const retry: Attempt = {
      ...empty(live.kind, deep),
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
    if (event === 'spinner') {
      if (active.frame === undefined) return update({ spinner: true })
      if (video?.revealed) return update({ bufferSpinners: (active.bufferSpinners ?? 0) + 1 })
      return update({ frameSpinners: (active.frameSpinners ?? 0) + 1 })
    }
    // A silent recheck replaces the shared lookup clock. Save the last
    // completed response on this attempt before that can happen.
    if (active.frame === undefined && (event === 'lookup' || event === 'failed' || event === 'unavailable' || event === 'frame')) {
      const stages = completedStages(active)
      if (stages) update(stages)
    }
    if (event === 'lookup') return
    if (event === 'failed' || event === 'unavailable') {
      interrupt('failed')
      stopAttempt()
      return update({ outcome: event, loadingMs: elapsed })
    }
    if (event === 'revealed') {
      segment?.reveal(elapsed)
      video?.reveal()
    }
    // The player has moved above its cover. A late image load behind it
    // cannot prove a first visible picture, even on the data-ready path.
    if (event === 'content' && active.frame !== undefined) return
    if (event === 'frame') segment?.present(elapsed, frameSource)
    if (active[event] !== undefined) return
    if (event === 'frame' && live.retry) live = { ...live, recoveries: (live.recoveries ?? 0) + 1 }
    update({
      [event]: elapsed,
      ...frameSource ? { frameSource } : {},
      ...event === 'revealed' && crossedBackground ? { revealBackground: true } : {},
      ...event === 'frame' && frameSource !== 'data' && active.content === undefined ? { content: elapsed } : {}
    })
  }

  // Called only for the measured switch. The binding is shorter lived than
  // an attempt: authorization can swap elements after a presented preview.
  function bind(target: string, node: HTMLVideoElement, media: Playback, origin: Origin, initial: SelectionState) {
    if (id !== target) return
    if (binding) stopVideo()
    const active = current()
    if (!active || active.outcome || active.playbackFailed) return
    const controller = new AbortController()
    const { signal } = controller
    const baseline = { presented: active.presented, dropped: active.dropped }
    binding = { node, controller, baseline }
    video = observePlayback(node, media, update, active)
    if (active.trace)
      segment = recordSegment(node, media, origin, initial, active.trace, at, signal, trace => update({ trace }))
    let phase: VideoPhase = 'loading'
    function syncPhase() {
      const next = phase === 'waiting' && media.moving ? 'playing' : phase
      if (current()?.phase !== next) update({ phase: next })
    }
    function intervene(reason: 'pause' | 'seek' | 'manual') {
      const attempt = current()
      if (attempt && attempt.frame === undefined && !attempt.intervention)
        update({ intervention: { reason, beforeContent: attempt.content === undefined } })
    }
    media.subscribe(() => { if (phase === 'waiting') syncPhase() }, signal)
    return {
      frame: segment?.frame,
      present(source: NonNullable<Attempt['frameSource']>) {
        if (signal.aborted) return
        mark(target, 'frame', source)
        video?.present()
      },
      seeking(phase: SeekPhase) {
        if (signal.aborted) return
        video?.seek(phase)
      },
      state(next: VideoPhase, selected: SelectionState, muted: boolean) {
        if (signal.aborted) return
        phase = next
        syncPhase()
        if (current()?.mutedFallback !== muted) update({ mutedFallback: muted })
        segment?.selection(selected)
      },
      interrupt(reason: 'pause' | 'seek') {
        if (signal.aborted) return
        intervene(reason)
        video?.endWait()
        interrupt(reason)
      },
      denied(reason: Prompt) {
        if (signal.aborted) return
        intervene('manual')
        segment?.denied(reason)
      },
      refused(audible: boolean) { if (!signal.aborted) segment?.refused(audible) },
      muted() { if (!signal.aborted) segment?.muted() },
      manual() {
        if (signal.aborted) return
        update({ manual: (current()?.manual ?? 0) + 1 })
        segment?.manual()
      }
    }
  }

  function detach(node: HTMLVideoElement, until?: number) {
    if (binding?.node === node) stopVideo(until)
  }

  function playbackError(target: string) {
    if (!live || target !== id || current()?.frame === undefined) return
    interrupt('failed')
    stopAttempt()
    update({ playbackFailed: true })
  }

  // The audio track can finish preparing after a retry or an A → B → A.
  function soundFor(target: string) {
    if (target !== id || !live) return
    const owner = ++soundOwner
    const previous = current()?.sound
    if (previous) {
      // A new track may spend seconds waiting for the nearest prediction
      // before prepare. Keep totals, never pair the two tracks' times.
      segment?.restartSound()
      update({ sound: {
        ...previous, prepare: undefined, ready: undefined, takeover: undefined, failure: undefined,
        failedAt: undefined, background: undefined
      } })
    }
    return (event: SoundEvent) => untrack(() => {
      const active = current()
      if (!active || target !== id || owner !== soundOwner) return
      if (event.type === 'off') {
        soundOwner++
        return
      }
      const stats: NonNullable<Attempt['sound']> = { changes: 0, jumps: 0, fallback: {}, ...active.sound }
      const elapsed = Math.round(performance.now() - at)
      if (event.type !== 'change' && event.type !== 'jump') segment?.sound(event.type, event.reason)
      if (event.type === 'prepare') {
        stats.prepare = elapsed
        stats.ready = undefined
        stats.background = undefined
      }
      if (event.type === 'ready') {
        stats.ready = elapsed
        stats.background = crossedBackground
      }
      if (event.type === 'takeover') {
        stats.takeover = elapsed
        stats.takeovers = (stats.takeovers ?? 0) + 1
      }
      if (event.type === 'failure' && event.reason) {
        stats.failure = event.reason
        stats.failedAt = elapsed
        stats.failures = { ...stats.failures, [event.reason]: (stats.failures?.[event.reason] ?? 0) + 1 }
      }
      if (event.type === 'change') {
        stats.changes++
        const reason = event.reason
        if (reason) stats.fallback = { ...stats.fallback, [reason]: (stats.fallback[reason] ?? 0) + 1 }
      }
      if (event.type === 'jump') {
        stats.jumps++
        if (event.following) stats.following = (stats.following ?? 0) + 1
      }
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
    begin, mark, bind, detach, retry, playbackError, soundFor, detail, finish, snapshot, visibility
  }
}

export type ViewerDiagnostics = ReturnType<typeof createViewerDiagnostics>
