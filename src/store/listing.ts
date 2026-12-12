import { writable } from 'svelte/store'
import type { Post, SortType, TopRange } from '@utils/api'

export type FeedSource = {
  subreddit: string
  query: string
  sort: SortType
  range?: TopRange
}

export type PageIntent = 'auto' | 'gesture' | 'edge' | 'refresh'
export type Listing = {
  posts: Post[]
  cursor: string
  // A failed refresh can leave a valid list, but must not start another fetch.
  phase: 'ready' | 'failed' | 'repeated' | 'ended' | 'paused'
}
type RequestKind = 'next' | 'refresh' | null
type ReadPage = (source: FeedSource, cursor: string, signal: AbortSignal) => Promise<Post[] | false>

export function createListing(readPage: ReadPage, onRefresh?: () => void) {
  let list: Listing = { posts: [], cursor: '', phase: 'ready' }
  let ids = new Set<string>()
  let source: FeedSource | undefined
  let request: AbortController | undefined
  let busy: RequestKind = null
  const state = writable<{ list: Listing; busy: RequestKind }>({ list, busy })

  function abort() {
    request?.abort()
    request = undefined
    busy = null
  }

  function reset(next: FeedSource, saved?: Listing) {
    abort()
    source = next
    list = saved ?? { posts: [], cursor: '', phase: 'ready' }
    ids = new Set(list.posts.map(post => post.id))
    state.set({ list, busy })
  }

  async function load(intent: PageIntent) {
    if (!source) return
    const refresh = intent === 'refresh'
    if (refresh) {
      if (busy === 'refresh') return
      abort()
    } else if (busy || list.phase === 'ended' || (intent === 'auto' && list.phase !== 'ready')) {
      return
    }

    const after = refresh ? '' : list.cursor
    const controller = new AbortController()
    request = controller
    busy = refresh ? 'refresh' : 'next'
    state.set({ list, busy })

    let page: Post[] | false
    try {
      page = await readPage(source, after, controller.signal)
    } catch {
      page = false
    }
    if (controller !== request) return
    busy = null
    request = undefined

    if (page === false) {
      const kept = refresh && list.posts.length > 0
      const phase = kept ? (list.phase === 'ready' ? 'paused' : list.phase) : 'failed'
      list = { ...list, phase }
      state.set({ list, busy })
      return { kept, refreshed: false, first: false }
    }

    if (refresh) ids.clear()
    const fresh = page.filter(post => {
      if (ids.has(post.id)) return false
      ids.add(post.id)
      return true
    })
    list = {
      posts: refresh ? fresh : fresh.length ? list.posts.concat(fresh) : list.posts,
      // The final post's name advances pagination even if the UI already has it.
      cursor: page.at(-1)?.postName ?? after,
      phase: !page.length ? 'ended' : fresh.length ? 'ready' : 'repeated'
    }
    // Replace the grid and its data in the same render, including a shorter refresh.
    if (refresh) onRefresh?.()
    state.set({ list, busy })
    return { kept: false, refreshed: refresh, first: !after && !!fresh.length }
  }

  function cancel() {
    abort()
    state.set({ list, busy })
  }

  return { subscribe: state.subscribe, reset, load, cancel }
}
