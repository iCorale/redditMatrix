export type JumpDir = 'up' | 'down'
type JumpTarget = number | 'end' | 'wait'
type JumpStatus = 'idle' | 'preparing' | 'leaping' | 'ended'
type Move = (distance: number | 'end', signal: AbortSignal) => Promise<boolean>

export const LEAP_SCREENS = 6

// Both values are measured from the top of the viewport, in CSS pixels.
export function jumpTarget(dir: JumpDir, bottom: number | null, vh: number, done: boolean): JumpTarget {
  if (dir === 'up') return -vh * LEAP_SCREENS
  if (bottom === null || bottom < vh * (LEAP_SCREENS + 1)) return done ? 'end' : 'wait'
  return vh * LEAP_SCREENS
}

// One instance per grid. Waiting can only change the button's appearance.
// There is no fetch callback and no destination retained for a future page.
export function createJump(move: Move) {
  let status = $state<JumpStatus>('idle')
  let motion: AbortController | undefined
  let paused = false

  async function run(target: JumpTarget, pending: boolean) {
    if (motion) return
    if (target === 'wait') {
      if (!pending) return 'short'
      status = 'preparing'
      return
    }
    const current = new AbortController()
    motion = current
    status = 'leaping'
    let ended = false
    try {
      const arrived = await move(target, current.signal)
      if (!arrived || current.signal.aborted) return
      paused = true
      ended = target === 'end'
      if (ended) return 'end'
    } finally {
      motion = undefined
      status = ended ? 'ended' : 'idle'
    }
  }

  return {
    get status() { return status },
    get moving() { return !!motion },
    get paused() { return paused },
    run,
    finishRequest() {
      if (status === 'preparing') status = 'idle'
    },
    leaveEnd() {
      if (status === 'ended') status = 'idle'
    },
    resume() { paused = false },
    cancel() { motion?.abort() }
  }
}

// The navigation bar and dock observe only the mounted grid. Unbinding a
// previous grid after a route change must not disconnect its replacement.
export function createJumpControls() {
  type Binding = { request: (direction: JumpDir) => void; source: { readonly status: JumpStatus } }
  let active = $state.raw<Binding>()

  function bind(request: Binding['request'], source: Binding['source']) {
    const binding = { request, source }
    active = binding
    return () => {
      if (active === binding) active = undefined
    }
  }

  return {
    get status() { return active?.source.status ?? 'unbound' },
    bind,
    request: (direction: JumpDir) => active?.request(direction)
  }
}
