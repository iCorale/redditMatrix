import { getContext, setContext } from 'svelte'
import { writable } from 'svelte/store'
import { createOrdering } from './app'
import { createSelection } from './selection'
import { createJumpControls } from './jump'

const key = Symbol('feed controls')

// The layout owns the toolbar and dock. Only expose what they need, never a
// second copy of the route's list, cursor or request.
export function provideFeedControls() {
  const selection = createSelection()
  const hasPosts = writable(false)
  const relatedSubreddits = writable<string[]>([])
  let refresh: (() => void) | undefined
  function bindRefresh(handler: () => void) {
    refresh = handler
    return () => { if (refresh === handler) refresh = undefined }
  }

  return setContext(key, {
    ...createOrdering(),
    ...createJumpControls(),
    relatedSubreddits, selection, hasPosts,
    bindRefresh, requestRefresh: () => refresh?.()
  })
}

export function feedControls() {
  return getContext<ReturnType<typeof provideFeedControls>>(key)
}
