import type { VideoSelection } from './clipQueue'
import type { Attempt } from './diagnostics'
import { bufferAt, type Playback } from './playback'

export type VideoPhase = 'loading' | 'waiting' | 'playing' | 'buffering' | 'manual' | 'paused' | 'seeking'
export type Interruption = 'pause' | 'seek' | 'background' | 'closed' | 'switch' | 'failed' | 'manual'
export type Prompt = 'permission' | 'interrupted' | 'unknown'
export type Origin = VideoSelection['origin'] | 'new'
export type SelectionState = { target: number; locked: boolean; sound: boolean }

type Progress = { at: number; kind: 'frame' | 'clock'; origin: Origin; segment: number }
type Segment = SelectionState & {
  origin: Origin
  at: number
  frame?: number
  frameSource?: Attempt['frameSource']
  revealed?: number
  advance?: Progress
  buffer?: { media: number; playable: number; loop: boolean }
  actual: number
  appliedAt: number
  muted: boolean
  output: 'native' | 'muted' | 'independent'
  soundAtStart: boolean
  initialTarget: number
  initialLock: boolean
  dropped?: number
  presented?: number
  prepare?: number
  ready?: number
  takeover?: number
  fallback?: string
  audibleDenied?: number
  silentDenied?: number
}

// Value-only snapshots. Even repeated sound toggles, manual play commands
// and replacements keep only the first and the last source of this attempt.
export type VideoTrace = {
  count: number
  first?: Segment
  last?: Segment
  advance?: Progress
  interrupted?: Interruption
  prompt?: Prompt
  manual?: number
  mutedFallbacks?: number
  replacements?: number
}

export function interrupted(trace: VideoTrace, reason: Interruption): VideoTrace {
  return trace.advance || trace.interrupted ? trace : { ...trace, interrupted: reason }
}

function output(node: HTMLVideoElement, independent: boolean) {
  return independent ? 'independent' : node.muted ? 'muted' : 'native'
}

function buffered(node: HTMLVideoElement) {
  const buffer = bufferAt(node)
  if (!buffer || !(node.playbackRate > 0)) return
  return { ...buffer, playable: buffer.media / node.playbackRate }
}

export function recordSegment(node: HTMLVideoElement, media: Playback, origin: Origin,
  initial: SelectionState, prior: VideoTrace, start: number, signal: AbortSignal,
  changed: (trace: VideoTrace) => void) {
  const elapsed = () => Math.round(performance.now() - start)
  const count = prior.count + 1
  const frames = typeof node.requestVideoFrameCallback === 'function'
  let previous: number | undefined
  let visible = !document.hidden
  let independent = false
  let last: Segment = {
    ...initial, origin, at: elapsed(), buffer: buffered(node), actual: node.playbackRate, appliedAt: elapsed(),
    muted: node.muted, output: output(node, false), soundAtStart: initial.sound,
    initialTarget: initial.target, initialLock: initial.locked
  }
  let trace: VideoTrace = { ...prior, count, first: prior.first ?? last, last }
  if (origin === 'authorized' && count > 1) trace.replacements = (trace.replacements ?? 0) + 1
  changed(trace)

  function patch(fields: Partial<Segment>, summary?: Partial<VideoTrace>) {
    if (signal.aborted) return
    last = { ...last, ...fields }
    trace = { ...trace, ...summary, last, first: count === 1 ? last : trace.first }
    changed(trace)
  }

  function interrupt(reason: Interruption) {
    previous = undefined
    if (!trace.advance && !trace.interrupted) patch({}, { interrupted: reason })
  }

  // Motion must be observed twice in this binding. A position sampled on
  // attachment, a jump during a seek or the first frame of a loop cannot win.
  function step(time: number) {
    if (last.advance || signal.aborted) return
    if (!visible || document.hidden || !media.playing || node.readyState < 2 || !Number.isFinite(time)) {
      previous = undefined
      return
    }
    const before = previous
    previous = time
    if (before === undefined || time <= before) return
    const advance: Progress = { at: elapsed(), origin, segment: count, kind: frames ? 'frame' : 'clock' }
    patch({ advance }, { advance: trace.advance ?? advance })
  }

  function sync() {
    const actual = node.playbackRate, muted = node.muted
    const next = output(node, independent)
    if (last.actual === actual && last.muted === muted && last.output === next) return
    patch({ muted, output: next, ...last.actual === actual ? {} : { actual, appliedAt: elapsed() } })
  }

  media.subscribe(event => {
    if (event === 'ratechange') sync()
    if (last.advance) return
    if (event === 'timeupdate' && !frames && last.frame !== undefined) step(node.currentTime)
    if (event === 'waiting' || event === 'seeking' || event === 'seeked' || event === 'ended' ||
      event === 'emptied' || event === 'pause') previous = undefined
  }, signal)
  node.addEventListener('volumechange', sync, { signal })

  return {
    frame: frames ? step : undefined,
    present(ms: number, frameSource: Attempt['frameSource']) {
      if (last.frame === undefined) patch({ frame: ms, frameSource })
    },
    reveal(ms: number) { if (last.revealed === undefined) patch({ revealed: ms }) },
    interrupt, sync,
    restartSound() {
      independent = false
      patch({ prepare: undefined, ready: undefined, takeover: undefined, fallback: undefined })
      sync()
    },
    visibility(hidden: boolean) {
      visible = !hidden
      previous = undefined
      if (hidden) interrupt('background')
    },
    selection({ target, locked, sound }: SelectionState) {
      if (!sound) independent = false
      sync()
      if (target !== last.target || locked !== last.locked || sound !== last.sound)
        patch({ target, locked, sound })
    },
    sound(event: 'prepare' | 'ready' | 'takeover' | 'failure', reason?: string) {
      if (event === 'takeover' || event === 'failure') independent = event === 'takeover'
      if (event === 'prepare') patch({ prepare: elapsed(), ready: undefined })
      else if (event === 'failure') patch({ fallback: reason })
      else patch({ [event]: elapsed() })
      sync()
    },
    denied(reason: Prompt) {
      interrupt('manual')
      patch({}, { prompt: reason })
    },
    refused(audible: boolean) {
      if (audible) patch({ audibleDenied: (last.audibleDenied ?? 0) + 1 })
      else patch({ silentDenied: (last.silentDenied ?? 0) + 1 })
    },
    manual() { patch({}, { manual: (trace.manual ?? 0) + 1 }) },
    muted() {
      independent = false
      patch({ muted: node.muted, output: output(node, false) }, { mutedFallbacks: (trace.mutedFallbacks ?? 0) + 1 })
    },
    quality(quality: Partial<Attempt>, baseline: Partial<Attempt>) {
      if (quality.presented === undefined) return trace
      const segment = { ...last, presented: quality.presented - (baseline.presented ?? 0),
        dropped: (quality.dropped ?? 0) - (baseline.dropped ?? 0) }
      return { ...trace, last: segment, first: count === 1 ? segment : trace.first }
    }
  }
}
