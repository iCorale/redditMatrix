import type { DeepVisit } from './deepVisit'
import type { SwitchInput } from './diagnostics'
import { tick } from 'svelte'
import { reducedMotion } from '../motion'
import { finishSwipe } from './transition'
import { swipe, swipeAxis } from './gestures'

type Axis = 'x' | 'y'
type Direction = -1 | 1
type Target = { id: string; delta: number }
type Motion = {
  phase: 'drag' | 'enter' | 'spring' | 'dismiss'
  axis: Axis
  distance: number
  side: Target | null
  sideSign: Direction
  revealing: boolean
}

export interface PagerView {
  readonly visit?: DeepVisit
  readonly photo: boolean
  readonly index: number
  readonly width: number
  readonly height: number
  neighbor(axis: Axis, dir: Direction): number | null
  idAt(index: number): string | null
  go(index: number, animateVideo: boolean, input: SwitchInput): boolean
  close(gesture: 'drag' | 'wheel'): void
  hitEdge(direction: Direction): void
  cancelVideoPress(): void
  markGesture(): void
  settle(axis: Axis, from: number, to: number): Animation[]
}

// One animation owns the track. A successful gesture commits navigation
// before the animation starts, so interruption only cancels visual work.
export function createPager(view: PagerView) {
  let motion = $state.raw<Motion | null>(null)
  let animations: Animation[] = []
  let version = 0
  let neighbors: { prev: Target | null; next: Target | null } | null = null

  function reset() {
    view.visit?.stopAnimation()
    version++
    for (const animation of animations) animation.cancel()
    animations = []
    motion = null
    neighbors = null
  }

  // A prefix may be evicted during a gesture. Relative distances remain
  // valid across eviction and appends. Never substitute a newly arrived ID.
  function target(index: number | null): Target | null {
    if (index == null) return null
    const id = view.idAt(index)
    return id ? { id, delta: index - view.index } : null
  }

  function resolve(item: Target | null) {
    if (!item) return null
    const index = view.index + item.delta
    return view.idAt(index) === item.id ? index : null
  }

  async function animate(next: Motion, gesture?: 'drag' | 'wheel') {
    reset()
    const owner = version
    const finish = () => {
      if (owner !== version) return
      if (gesture) view.close(gesture)
      else reset()
    }
    if (reducedMotion() || (!gesture && Math.abs(next.distance) < 1)) return finish()
    motion = next
    await tick()
    if (owner !== version) return
    // Explicit keyframes start from the release coordinates without
    // waiting for two paints to establish a CSS transition.
    const distance = gesture ? Math.max(next.distance, view.width * 0.65) : 0
    view.visit?.animate()
    animations = view.settle(next.axis, next.distance, distance)
    motion = { ...next, distance }
    await finishSwipe(animations)
    finish()
  }

  function dismiss(distance: number, gesture: 'drag' | 'wheel') {
    void animate({ phase: 'dismiss', axis: 'x', distance, side: null, sideSign: -1, revealing: true }, gesture)
  }

  function move(index: number, axis: Axis, dir: Direction, input: SwitchInput, distance = 0) {
    const from = view.index
    const id = view.idAt(from)
    const size = axis === 'x' ? view.width : view.height
    const remaining = distance + dir * size
    if (!id || !view.go(index, axis === 'y' && Math.abs(remaining) >= 1 && !reducedMotion(), input)) return reset()
    void animate({
      phase: 'enter', axis, distance: remaining,
      side: { id, delta: from - index }, sideSign: dir === 1 ? -1 : 1, revealing: false
    })
  }

  function step(axis: Axis, dir: Direction, input: SwitchInput) {
    const index = view.neighbor(axis, dir)
    if (index != null) move(index, axis, dir, input)
    else if (axis === 'y') view.hitEdge(dir)
    else if (input === 'wheel' && dir < 0) dismiss(0, 'wheel')
  }

  function drag(dx: number, dy: number) {
    if (motion && motion.phase !== 'drag') return
    const axis = motion?.axis ?? swipeAxis(dx, dy)
    if (!axis) return
    if (!motion) {
      // Once the track moves, a spring back must not also tap the clip.
      if (!view.photo) view.cancelVideoPress()
      view.visit?.drag()
    }
    neighbors ??= { prev: target(view.neighbor(axis, -1)), next: target(view.neighbor(axis, 1)) }
    const offset = axis === 'x' ? dx : dy
    const side = offset < 0 ? neighbors.next : neighbors.prev
    const revealing = axis === 'x' && offset > 0 && !side
    // The video sits outside the track. At its left-swipe limit keep
    // both surfaces still, but retain the axis lock for a reversal.
    const edgeDistance = axis === 'x' && !view.photo ? 0 : offset * 0.3
    motion = {
      phase: 'drag', axis, distance: side || revealing ? offset : edgeDistance,
      revealing, side: offset ? side : null, sideSign: offset < 0 ? 1 : -1
    }
  }

  function cancel() {
    if (motion?.phase === 'drag') void animate({ ...motion, phase: 'spring' })
  }

  function release(dx: number, dy: number, elapsed: number) {
    if (motion?.phase !== 'drag' || !neighbors) return
    const { axis, distance } = motion
    const offset = axis === 'x' ? dx : dy
    if (!swipe(dx, dy, elapsed, axis).passed || Math.sign(offset) !== Math.sign(distance)) return cancel()
    const dir = offset < 0 ? 1 : -1
    if (motion.revealing) {
      // A small sideways lead can lock an otherwise vertical swipe. Leaving
      // the viewer requires clear horizontal intent at release as well.
      if (swipeAxis(dx, dy) !== 'x') return cancel()
      if (dx < Math.max(64, view.width * 0.25) && !(dx >= 48 && dx / Math.max(16, elapsed) >= 0.85)) return cancel()
      view.markGesture()
      // Hand the release geometry directly to the card transition.
      motion = { ...motion, phase: 'dismiss' }
      return view.close('drag')
    }
    const index = resolve(motion.side)
    if (index != null) {
      view.markGesture()
      return move(index, axis, dir, 'touch', distance)
    }
    if (axis === 'y' && !motion.side && view.neighbor(axis, dir) == null) view.hitEdge(dir)
    cancel()
  }

  const reveal = $derived(motion?.revealing ? motion.distance / (view.width || 1) : 0)
  function transform(axis: Axis, distance: string) {
    return axis === 'x' ? `translate3d(${distance}, 0, 0)` : `translate3d(0, ${distance}, 0)`
  }

  return {
    reset, cancel, drag, release, step,
    get draggingPost() { return motion?.phase === 'drag' && motion.axis === 'y' },
    get verticalTarget() {
      return motion?.phase === 'drag' && motion.axis === 'y' && Math.abs(motion.distance) >= 32
        ? resolve(motion.side) : null
    },
    get verticalOffset() { return motion?.axis === 'y' ? motion.distance : null },
    get moving() { return !!motion },
    get horizontalSlide() { return motion?.axis === 'x' && (motion.revealing || !!motion.side) },
    get dismissing() { return motion?.phase === 'dismiss' },
    get revealing() { return reveal > 0 },
    get fade() { return Math.max(0, 1 - reveal / 0.55) },
    get springing() { return motion?.phase === 'spring' },
    get entering() { return motion?.phase === 'enter' },
    get side() { return motion && resolve(motion.side) },
    get sideShift() { return motion ? transform(motion.axis, motion.sideSign * 100 + '%') : '' },
    get stageStyle() {
      if (!motion) return ''
      const scale = Math.max(0.72, 1 - reveal / 1.6)
      return `transform: ${transform(motion.axis, motion.distance + 'px')} scale(${scale})`
    }
  }
}
