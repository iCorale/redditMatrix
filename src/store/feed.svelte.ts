import { createContext } from 'svelte'
import { createVisits } from './visits'
import { createOrdering } from './ordering.svelte'
import { createSelection, type Choice } from './selection'
import { createJumpControls } from './jump.svelte'

type Mode = 'idle' | 'selection' | 'search' | 'report' | 'viewer'
type FeedPage = {
  readonly hasPosts: boolean
  readonly refreshing: boolean
  refresh(): void
  cancelRefresh(): void
}

const [feedControls, setFeedControls] = createContext<ReturnType<typeof createFeedControls>>()
export { feedControls }

export function provideFeedControls() {
  return setFeedControls(createFeedControls())
}

// The layout outlives the current page. Read the mounted page's actual list
// through its getter instead of synchronizing a second flag after each render.
function createFeedControls() {
  const selection = createSelection()
  let mode = $state<Mode>('idle')
  const selecting = $derived(mode === 'selection')
  let page = $state.raw<FeedPage>()

  function enter(next: Exclude<Mode, 'idle'>) {
    if (mode !== 'idle') return false
    page?.cancelRefresh()
    mode = next
    return true
  }

  function dismiss() {
    if (selecting) selection.clear()
    mode = 'idle'
  }

  function attachPage(next: FeedPage) {
    page = next
    return () => {
      if (page !== next) return
      page = undefined
    }
  }

  function toggleSelection(id: string, choice: Choice) {
    if (!selecting && !enter('selection')) return
    if (!selection.toggle(id, choice)) mode = 'idle'
  }

  async function copySelection() {
    const result = await selection.copy()
    if (result.unchanged && mode === 'selection') dismiss()
    return result
  }

  return {
    visits: createVisits(),
    ordering: createOrdering(),
    jump: createJumpControls(),
    attachPage,
    get hasPosts() { return page?.hasPosts ?? false },
    get canRefresh() { return !!page },
    get refreshing() { return page?.refreshing ?? false },
    requestRefresh: () => page?.refresh(),
    cancelRefresh: () => page?.cancelRefresh(),
    get mode() { return mode },
    get selecting() { return selecting },
    get modal() { return mode === 'search' || mode === 'report' },
    startReport: () => enter('report'),
    startSearch: () => enter('search'),
    startSelection: () => enter('selection'),
    startViewer: () => enter('viewer'),
    endViewer() { if (mode === 'viewer') mode = 'idle' },
    dismiss,
    isSelected: selection.has,
    syncGalleries: selection.syncGalleries,
    get selectedCount() { return selection.size },
    get selectedImages() { return selection.imageCount },
    toggleSelection,
    copySelection
  }
}
