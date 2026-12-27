import type { ClipCounts } from './clipQueue'
import type { Interruption } from './videoTrace'

// A visit spans the grid, the overlay and the return to the grid. The saved
// data is bounded and never contains a post, a DOM reference or a URL.
export type VisitSummary = ClipCounts & {
  number: number
  start: 'tap' | 'history'
  kind: 'image' | 'video'
  viewport: string
  warm: boolean
  state: 'opening' | 'active' | 'closing' | 'returned' | 'cancelled' | 'interrupted' | 'failed'
  moduleMs?: number
  firstMs?: number
  fallback?: boolean
  firstFailureMs?: number
  noFrameSignal?: boolean
  cancelMs?: number
  returnMs?: number
  drift?: number
  background?: boolean
  drags: number
  dragMs?: number
  animations: number
  gap?: number
  rates: number
  backstep?: { ms: number; from: number; to: number; fromRate: number; toRate: number }
  photos: number
  releasedPhotos: number
  videos: number
  distinctVideos: number
  replacements: number
  mutedFallbacks: number
  manual: number
  videoSwitches: number
  frameAdvances: number
  clockAdvances: number
  interrupted: Partial<Record<Interruption, number>>
  releasedVideos: number
}

export type VisitStart = Pick<VisitSummary, 'start' | 'kind' | 'warm'>

let serial = 0

function viewport() {
  return `${innerWidth}×${innerHeight}@${devicePixelRatio}`
}

export function createVisit(info: VisitStart) {
  const at = performance.now()
  const summary: VisitSummary = {
    ...info, viewport: viewport(), number: ++serial, state: 'opening',
    drags: 0, animations: 0, rates: 0, created: 0, taken: 0, ready: 0, unused: 0,
    photos: 0, releasedPhotos: 0, videos: 0, releasedVideos: 0,
    distinctVideos: 0, replacements: 0, mutedFallbacks: 0, manual: 0,
    videoSwitches: 0, frameAdvances: 0, clockAdvances: 0, interrupted: {}
  }
  const seen = new WeakSet<HTMLVideoElement>()
  const elapsed = () => Math.round(performance.now() - at)
  let origin: number | undefined
  let closing = 0
  let dragFrame = 0, animationFrame = 0
  let animationVersion = 0, dragVersion = 0
  let first = true
  let previousTime: number | undefined
  let previousRate: number | undefined
  let change: { at: number; fromRate: number; toRate: number } | undefined

  function stopDrag() {
    dragVersion++
    cancelAnimationFrame(dragFrame)
    dragFrame = 0
  }

  function stopAnimation() {
    animationVersion++
    cancelAnimationFrame(animationFrame)
    animationFrame = 0
  }

  function resetFrames() {
    previousTime = undefined
    previousRate = undefined
    change = undefined
  }

  function stop() {
    first = false
    stopDrag()
    stopAnimation()
    resetFrames()
  }

  function visibility() {
    resetFrames()
    if (!document.hidden) return
    summary.background = true
    stopAnimation()
    stopDrag()
  }
  // The module may still be loading, or the overlay may already be gone.
  document.addEventListener('visibilitychange', visibility)
  visibility()

  function finish() {
    stop()
    document.removeEventListener('visibilitychange', visibility)
  }

  function interrupt() {
    finish()
    if (summary.state === 'opening') {
      summary.state = 'cancelled'
      summary.cancelMs = elapsed()
    } else if (summary.state === 'active' || summary.state === 'closing') summary.state = 'interrupted'
  }

  function returned(card: HTMLElement, original: boolean) {
    if (summary.state !== 'closing') return
    const bounds = card.getBoundingClientRect()
    if (!card.contains(document.activeElement) || bounds.top >= innerHeight || bounds.bottom <= 0) return interrupt()
    finish()
    summary.state = 'returned'
    summary.returnMs = Math.round(performance.now() - closing)
    if (original && origin !== undefined && summary.viewport === viewport())
      summary.drift = Math.round(Math.abs(bounds.top - origin) * 10) / 10
  }

  function drag() {
    if (document.hidden || summary.state !== 'active') return
    summary.drags++
    const start = performance.now()
    stopDrag()
    const owner = dragVersion
    dragFrame = requestAnimationFrame(() => {
      if (owner === dragVersion && !document.hidden) summary.dragMs = Math.max(summary.dragMs ?? 0, Math.round(performance.now() - start))
    })
  }

  function animate() {
    stopAnimation()
    if (document.hidden || summary.state !== 'active') return
    const owner = animationVersion
    summary.animations++
    let last = performance.now()
    function step(now: number) {
      if (owner !== animationVersion || document.hidden) return
      summary.gap = Math.max(summary.gap ?? 0, Math.round(now - last))
      last = Math.max(last, now)
      animationFrame = requestAnimationFrame(step)
    }
    animationFrame = requestAnimationFrame(step)
  }

  // An event and a decoded frame can arrive in either order. Remember the
  // actual change so a backstep several frames later still has both rates.
  function rate(node: HTMLVideoElement) {
    if (summary.state !== 'active' || document.hidden || node.paused || node.seeking) return resetFrames()
    const next = node.playbackRate
    if (previousRate !== undefined && next !== previousRate) {
      change = { at: performance.now(), fromRate: previousRate, toRate: next }
      summary.rates++
    }
    previousRate = next
  }

  function frame(node: HTMLVideoElement, time: number) {
    if (!Number.isFinite(time)) return resetFrames()
    rate(node)
    if (previousRate === undefined) return
    if (previousTime !== undefined && change) {
      const delta = Math.round((previousTime - time) * 1000)
      const edge = Math.min(0.5, node.duration / 4)
      const loop = node.loop && delta > 0 && previousTime > node.duration - edge && time < edge
      if (loop || performance.now() - change.at > 1000) change = undefined
      else if (delta > (summary.backstep?.ms ?? 0))
        summary.backstep = { ms: delta, from: previousTime, to: time, fromRate: change.fromRate, toRate: change.toRate }
    }
    previousTime = time
  }

  return {
    summary, drag, animate, stopAnimation, rate, frame, resetFrames, returned, interrupt,
    mountedVideo(node: HTMLVideoElement) {
      summary.videos++
      if (seen.has(node)) return
      seen.add(node)
      summary.distinctVideos++
    },
    loaded() { if (summary.state === 'opening') summary.moduleMs = elapsed() },
    failed() { finish(); summary.state = 'failed' },
    mounted(top?: number) {
      if (summary.state !== 'opening') return
      origin = top
      summary.state = 'active'
    },
    firstFrame(failed: boolean, fallback: boolean) {
      if (!first || summary.state !== 'active') return
      first = false
      if (failed) { summary.firstFailureMs = elapsed(); return }
      summary.firstMs = elapsed()
      summary.fallback = fallback
    },
    switched() { first = false; resetFrames() },
    closing() {
      if (summary.state !== 'active') return
      stop()
      closing = performance.now()
      summary.state = 'closing'
    }
  }
}

export type DeepVisit = ReturnType<typeof createVisit>
