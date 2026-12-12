import { getContext, setContext } from 'svelte'
import { writable } from 'svelte/store'
import { createOrdering } from './app'
import { createSelection } from './selection'

export type FeedPhase = 'idle' | 'preparing' | 'ended'
export type JumpDir = 'up' | 'down'

const key = Symbol('feed controls')

// The layout owns the toolbar and dock. Only expose what they need, never a
// second copy of the route's list, cursor or request.
export function provideFeedControls() {
  const feedPhase = writable<FeedPhase>('idle')
  const feedBound = writable(false)
  const feedLeaping = writable(false)
  const selection = createSelection()
  const hasPosts = writable(false)
  const relatedSubreddits = writable<string[]>([])
  let refresh: (() => void) | undefined
  function bindRefresh(handler: () => void) {
    refresh = handler
    return () => { if (refresh === handler) refresh = undefined }
  }

  let jump: ((dir: JumpDir) => void) | undefined

  function bindFeedJump(handler: (dir: JumpDir) => void) {
    jump = handler
    feedBound.set(true)
    feedPhase.set('idle')
    feedLeaping.set(false)
    return () => {
      if (jump !== handler) return
      jump = undefined
      feedBound.set(false)
      feedPhase.set('idle')
      feedLeaping.set(false)
    }
  }

  return setContext(key, {
    ...createOrdering(),
    feedPhase, feedBound, feedLeaping, relatedSubreddits, selection, hasPosts,
    bindRefresh, requestRefresh: () => refresh?.(),
    bindFeedJump, requestFeedJump: (direction: JumpDir) => jump?.(direction)
  })
}

export function feedControls() {
  return getContext<ReturnType<typeof provideFeedControls>>(key)
}
