export type JumpDir = 'up' | 'down'
type JumpTarget = 'start' | 'end' | 'wait'
type JumpStatus = 'idle' | 'preparing' | 'leaping' | 'ended'
type Move = (target: 'start' | 'end', signal: AbortSignal) => Promise<boolean>

export function jumpTarget(dir: JumpDir, remaining: number): JumpTarget {
  if (dir === 'up') return 'start'
  return remaining > 1 ? 'end' : 'wait'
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
      return target
    } finally {
      motion = undefined
      status = ended ? 'ended' : 'idle'
    }
  }

  return {
    get status() { return status },
    get moving() { return !!motion },
    get paused() { return paused },
    pause() { paused = true },
    run,
    finishRequest() {
      if (status === 'preparing') status = 'idle'
    },
    syncEnd(atBottom: boolean) {
      if (status === 'idle' || status === 'ended') status = atBottom ? 'ended' : 'idle'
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
