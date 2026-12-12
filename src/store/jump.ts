import { readonly, writable, type Readable } from 'svelte/store'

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
  const status = writable<JumpStatus>('idle')
  let motion: AbortController | undefined
  let paused = false

  async function run(target: JumpTarget, pending: boolean) {
    if (motion) return
    if (target === 'wait') {
      if (!pending) return 'short'
      status.set('preparing')
      return
    }
    const current = new AbortController()
    motion = current
    status.set('leaping')
    let ended = false
    try {
      const arrived = await move(target, current.signal)
      if (!arrived || current.signal.aborted) return
      paused = true
      ended = target === 'end'
      if (ended) return 'end'
    } finally {
      motion = undefined
      status.set(ended ? 'ended' : 'idle')
    }
  }

  return {
    status: readonly(status),
    get moving() { return !!motion },
    get paused() { return paused },
    run,
    finishRequest() {
      status.update(state => state === 'preparing' ? 'idle' : state)
    },
    leaveEnd() {
      status.update(state => state === 'ended' ? 'idle' : state)
    },
    resume() { paused = false },
    cancel() { motion?.abort() }
  }
}

// The navigation bar and dock observe only the mounted grid. Unbinding a
// previous grid after a route change must not disconnect its replacement.
export function createJumpControls() {
  const status = writable<JumpStatus | 'unbound'>('unbound')
  let request: ((direction: JumpDir) => void) | undefined
  let unsubscribe: (() => void) | undefined

  function bindFeedJump(handler: (direction: JumpDir) => void, source: Readable<JumpStatus>) {
    unsubscribe?.()
    request = handler
    const detach = source.subscribe(status.set)
    unsubscribe = detach
    return () => {
      if (unsubscribe !== detach) return
      detach()
      request = undefined
      unsubscribe = undefined
      status.set('unbound')
    }
  }

  return {
    jumpStatus: readonly(status),
    bindFeedJump,
    requestFeedJump: (direction: JumpDir) => request?.(direction)
  }
}
