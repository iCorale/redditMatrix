import { writable } from 'svelte/store'
import { canLoadPage, type PageIntent, type PagePhase, type RequestKind } from '../utils/feed/paging'
import type { Post, SortType, TopRange } from '@utils/feed/model'

export type FeedSource = {
  subreddit: string
  query: string
  sort: SortType
  range?: TopRange
}

export type Listing = {
  posts: Post[]
  // Absolute rank of the first retained card. Older snapshots start at zero.
  offset?: number
  cursor: string
  // A failed refresh can leave a valid list, but must not start another fetch.
  phase: PagePhase
}
type ReadPage = (source: FeedSource, cursor: string, signal: AbortSignal) => Promise<Post[] | false>

// Allow a slow upstream request to finish, but a hung transport must not
// own the feed forever, even if its reader ignores the abort signal.
export const PAGE_TIMEOUT_MS = 50_000

async function readWithTimeout(
  readPage: ReadPage, source: FeedSource, cursor: string, controller: AbortController
): Promise<Post[] | false> {
  const { signal } = controller
  if (signal.aborted) return false
  const timer = setTimeout(() => controller.abort(), PAGE_TIMEOUT_MS)
  let finish: () => void
  const cancelled = new Promise<false>(resolve => {
    finish = () => resolve(false)
    signal.addEventListener('abort', finish, { once: true })
  })
  try {
    return await Promise.race([readPage(source, cursor, signal), cancelled])
  } catch {
    return false
  } finally {
    clearTimeout(timer)
    signal.removeEventListener('abort', finish!)
  }
}

export const MAX_ACTIVE_POSTS = 50_000
const RETAIN_POSTS = 40_000

// Drop an old prefix in batches. Never split a gallery, trim a page that
// just arrived, or discard the viewport if the reader has scrolled back.
function trimCount(posts: Post[], incoming: number) {
  if (!incoming || posts.length + incoming <= MAX_ACTIVE_POSTS) return 0
  let count = posts.length - RETAIN_POSTS
  if (count <= 0) return 0
  while (count < posts.length && posts[count].postName === posts[count - 1].postName) count++
  return count === posts.length ? 0 : count
}

export function createListing(
  readPage: ReadPage, onRefresh?: () => void, prepareTrim?: (count: number) => boolean
) {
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
    ids = new Set()
    for (const post of list.posts) ids.add(post.id)
    state.set({ list, busy })
  }

  async function load(intent: PageIntent) {
    if (!source || !canLoadPage(list.phase, busy, intent)) return
    const refresh = intent === 'refresh'
    if (refresh) abort()

    const after = refresh ? '' : list.cursor
    const controller = new AbortController()
    request = controller
    busy = refresh ? 'refresh' : 'next'
    state.set({ list, busy })

    const page = await readWithTimeout(readPage, source, after, controller)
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
    let retained = list.posts
    let offset = refresh ? 0 : list.offset ?? 0
    const count = refresh ? 0 : trimCount(retained, fresh.length)
    if (count && (!prepareTrim || prepareTrim(count))) {
      for (let i = 0; i < count; i++) ids.delete(retained[i].id)
      retained = retained.slice(count)
      offset += count
    }
    list = {
      posts: refresh ? fresh : fresh.length ? retained.concat(fresh) : retained,
      ...(offset ? { offset } : {}),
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
