import { tick } from 'svelte'
import { reducedMotion } from '../motion'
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
  readonly index: number
  readonly width: number
  readonly height: number
  neighbor(axis: Axis, dir: Direction): number | null
  idAt(index: number): string | null
  go(index: number): boolean
  close(gesture: 'drag' | 'wheel'): void
  hitEdge(direction: Direction): void
  markGesture(): void
}

// One animation owns the track. A successful gesture commits navigation
// before the animation starts, so interruption only cancels visual work.
export function createPager(view: PagerView) {
  let motion = $state.raw<Motion | null>(null)
  let settling = $state(false)
  let frame = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let version = 0
  let neighbors: { prev: Target | null; next: Target | null } | null = null

  function reset() {
    version++
    cancelAnimationFrame(frame)
    clearTimeout(timer)
    motion = null
    neighbors = null
    settling = false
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
    // Paint the new current page at the finger's release position first.
    frame = requestAnimationFrame(() => {
      if (owner !== version) return
      frame = requestAnimationFrame(() => {
        if (owner !== version) return
        settling = true
        const distance = gesture ? Math.max(next.distance, view.width * 0.65) : 0
        motion = { ...next, distance }
        timer = setTimeout(finish, 240)
      })
    })
  }

  function dismiss(distance: number, gesture: 'drag' | 'wheel') {
    void animate({ phase: 'dismiss', axis: 'x', distance, side: null, sideSign: -1, revealing: true }, gesture)
  }

  function move(index: number, axis: Axis, dir: Direction, distance = 0) {
    const from = view.index
    const id = view.idAt(from)
    if (!id || !view.go(index)) return reset()
    const size = axis === 'x' ? view.width : view.height
    void animate({
      phase: 'enter', axis, distance: distance + dir * size,
      side: { id, delta: from - index }, sideSign: dir === 1 ? -1 : 1, revealing: false
    })
  }

  function step(axis: Axis, dir: Direction, wheel = false) {
    const index = view.neighbor(axis, dir)
    if (index != null) move(index, axis, dir)
    else if (axis === 'y') view.hitEdge(dir)
    else if (wheel && dir < 0) dismiss(0, 'wheel')
  }

  function drag(dx: number, dy: number) {
    if (motion && motion.phase !== 'drag') return
    const axis = motion?.axis ?? swipeAxis(dx, dy)
    if (!axis) return
    neighbors ??= { prev: target(view.neighbor(axis, -1)), next: target(view.neighbor(axis, 1)) }
    const offset = axis === 'x' ? dx : dy
    const side = offset < 0 ? neighbors.next : neighbors.prev
    const revealing = axis === 'x' && offset > 0 && !side
    motion = {
      phase: 'drag', axis, distance: side || revealing ? offset : offset * 0.3,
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
      return dismiss(distance, 'drag')
    }
    const index = resolve(motion.side)
    if (index != null) {
      view.markGesture()
      return move(index, axis, dir, distance)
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
    get moving() { return !!motion },
    get dismissing() { return motion?.phase === 'dismiss' },
    get revealing() { return reveal > 0 },
    get fade() { return Math.max(0, 1 - reveal / 0.55) },
    get settling() { return settling },
    get side() { return motion && resolve(motion.side) },
    get sideShift() { return motion ? transform(motion.axis, motion.sideSign * 100 + '%') : '' },
    get stageStyle() {
      if (!motion) return ''
      const scale = Math.max(0.72, 1 - reveal / 1.6)
      return `transform: ${transform(motion.axis, motion.distance + 'px')} scale(${scale})`
    }
  }
}
