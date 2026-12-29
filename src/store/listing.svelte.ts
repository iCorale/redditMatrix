import { canLoadPage, type PageIntent, type PagePhase, type RequestKind } from '../utils/feed/paging'
import type { SearchPage } from '@utils/api'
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
  postOffset?: number
  cursor: string
  searchRef?: string
  // A failed refresh can leave a valid list, but must not start another fetch.
  phase: PagePhase
}
type ReadPage = (source: FeedSource, cursor: string, signal: AbortSignal, search?: SearchPage) => Promise<Post[] | false>

// Allow a slow upstream request to finish, but a hung transport must not
// own the feed forever, even if its reader ignores the abort signal.
export const PAGE_TIMEOUT_MS = 50_000

async function readWithTimeout(
  readPage: ReadPage, source: FeedSource, cursor: string, controller: AbortController, search?: SearchPage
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
    return await Promise.race([readPage(source, cursor, signal, search), cancelled])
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
function trimCount(posts: Post[], incoming: Post[]) {
  if (!incoming.length || posts.length + incoming.length <= MAX_ACTIVE_POSTS) return 0
  let count = posts.length - RETAIN_POSTS
  if (count <= 0) return 0
  while (count < posts.length && posts[count].postName === posts[count - 1].postName) count++
  if (count === posts.length) return 0
  // An overlapping page may have filled in a gallery far past its cover.
  // Back up to a boundary that keeps every retained post intact.
  const retained = new Set(incoming.map(post => post.postName))
  for (let i = count; i < posts.length; i++) retained.add(posts[i].postName)
  for (let i = count - 1; i >= 0; i--) {
    if (!retained.has(posts[i].postName)) continue
    while (count > i) retained.add(posts[--count].postName)
  }
  return count
}

export function createListing(
  readPage: ReadPage, onRefresh?: () => void, prepareTrim?: (count: number) => boolean
) {
  // Visits retain immutable snapshots. Loading a page must not proxy its posts
  // or invalidate consumers that only read the previous list.
  let list = $state.raw<Listing>({ posts: [], cursor: '', phase: 'ready' })
  let busy = $state<RequestKind>(null)
  let ids = new Set<string>()
  let source: FeedSource | undefined
  let request: AbortController | undefined

  function cancel() {
    request?.abort()
    request = undefined
    busy = null
  }

  // Removing the busy flag must not immediately trigger a page request
  // underneath the interaction that interrupted the refresh.
  function pausePaging() {
    if (list.posts.length && list.phase === 'ready') list = { ...list, phase: 'paused' }
  }

  function cancelRefresh() {
    if (busy !== 'refresh') return
    cancel()
    pausePaging()
  }

  function reset(next: FeedSource, saved?: Listing) {
    cancel()
    source = next
    list = saved ?? { posts: [], cursor: '', phase: 'ready' }
    ids = new Set()
    for (const post of list.posts) ids.add(post.id)
  }

  async function load(intent: PageIntent) {
    if (!source || !canLoadPage(list.phase, busy, intent)) return
    const refresh = intent === 'refresh'
    if (refresh) cancel()

    const after = refresh ? '' : list.cursor
    // Keep the response reference private to this request until its posts win.
    const search: SearchPage | undefined = source.query ? { ref: refresh ? undefined : list.searchRef } : undefined
    const controller = new AbortController()
    request = controller
    busy = refresh ? 'refresh' : 'next'

    const page = await readWithTimeout(readPage, source, after, controller, search)
    if (controller !== request) return
    busy = null
    request = undefined

    if (page === false) {
      const kept = refresh && list.posts.length > 0
      if (kept) pausePaging()
      else list = { ...list, phase: 'failed' }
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
    let postOffset = refresh ? 0 : list.postOffset ?? 0
    const count = refresh ? 0 : trimCount(retained, fresh)
    if (count && (!prepareTrim || prepareTrim(count))) {
      const removed = new Set<string>()
      for (let i = 0; i < count; i++) {
        ids.delete(retained[i].id)
        removed.add(retained[i].postName)
      }
      postOffset += removed.size
      retained = retained.slice(count)
      offset += count
    }
    list = {
      posts: refresh ? fresh : fresh.length ? retained.concat(fresh) : retained,
      ...(offset ? { offset, postOffset } : {}),
      // The final post's name advances pagination even if the UI already has it.
      cursor: page.at(-1)?.postName ?? after,
      ...(search?.next ? { searchRef: search.next } : {}),
      phase: !page.length ? 'ended' : fresh.length ? 'ready' : 'repeated'
    }
    // Replace the grid and its data in the same render, including a shorter refresh.
    if (refresh) onRefresh?.()
    return { kept: false, refreshed: refresh, first: !after && !!fresh.length }
  }

  return {
    get list() { return list },
    get busy() { return busy },
    reset, load, cancel, cancelRefresh
  }
}
