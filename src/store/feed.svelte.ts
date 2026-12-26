import { createContext } from 'svelte'
import { createVisits } from './visits'
import { createOrdering } from './ordering.svelte'
import { endGridGuide } from './toast.svelte'
import { createJumpControls } from './jump.svelte'

type Mode = 'idle' | 'search' | 'report' | 'viewer'
type FeedPage = {
  readonly hasPosts: boolean
  readonly returning: boolean
  readonly refreshing: boolean
  refresh(): void
  cancelRefresh(): void
  cancelPendingViewer(): void
}

const [feedControls, setFeedControls] = createContext<ReturnType<typeof createFeedControls>>()
export { feedControls }

export function provideFeedControls() {
  return setFeedControls(createFeedControls())
}

// The layout outlives the current page. Read the mounted page's actual list
// through its getter instead of synchronizing a second flag after each render.
function createFeedControls() {
  let mode = $state<Mode>('idle')
  let page = $state.raw<FeedPage>()

  function enter(next: Exclude<Mode, 'idle'>) {
    if (mode !== 'idle') return false
    endGridGuide()
    page?.cancelRefresh()
    mode = next
    return true
  }

  function dismiss() {
    mode = 'idle'
  }

  function attachPage(next: FeedPage) {
    page = next
    return () => {
      if (page !== next) return
      page = undefined
    }
  }

  return {
    visits: createVisits(),
    ordering: createOrdering(),
    jump: createJumpControls(),
    attachPage,
    get hasPosts() { return page?.hasPosts ?? false },
    get returning() { return page?.returning ?? false },
    get canRefresh() { return !!page },
    get refreshing() { return page?.refreshing ?? false },
    requestRefresh: () => page?.refresh(),
    cancelRefresh: () => page?.cancelRefresh(),
    cancelPendingViewer: () => page?.cancelPendingViewer(),
    get mode() { return mode },
    get modal() { return mode === 'search' || mode === 'report' },
    startReport: () => enter('report'),
    startSearch: () => enter('search'),
    startViewer: () => enter('viewer'),
    endViewer() { if (mode === 'viewer') mode = 'idle' },
    dismiss
  }
}
