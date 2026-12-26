import { parseRoute, type AppPath, type Route } from './routes'

export type Visit = Route & { readonly entry: string }

function sameRoute(a: Route, b: Route) {
  return a.kind === b.kind && a.subreddit === b.subreddit && a.q === b.q
}

export function sameVisit(a: Visit, b: Visit) {
  return a.entry === b.entry && sameRoute(a, b)
}

// Only this adapter writes browser history. A route owns a visit ID, while
// the viewer may add one more entry with that same ID and a photo ID.
export function createAppHistory({ history, location }: Pick<Window, 'history' | 'location'>, base: string) {
  let sequence = 0
  const newEntry = () => Date.now() + '-' + ++sequence
  // A visit ID identifies a cached feed. This position orders entries,
  // including home, settings and a viewer sharing the underlying visit ID.
  let position = 0

  function read(): Visit {
    const route = parseRoute(new URL(location.href), base)
    const state = history.state
    const saved = state?.rmFeed
    const entry = route.kind !== 'feed' ? '' : typeof saved === 'string' && saved ? saved : newEntry()
    if (Number.isSafeInteger(state?.rmPosition)) position = state.rmPosition
    if (state?.rmPosition !== position || (entry && entry !== saved)) {
      try {
        history.replaceState({ ...state, rmPosition: position, ...(entry && { rmFeed: entry }) }, '')
      } catch {
        // Keep the in-memory ID when the browser throttles history writes.
      }
    }
    return { ...route, entry }
  }

  function append(state: object, url?: URL) {
    history.pushState({ ...state, rmPosition: position + 1 }, '', url)
    position++
  }

  function traversal() {
    const from = position
    const next = read()
    return { next, from, to: position }
  }

  function push(active: Visit, path: AppPath): Visit | undefined {
    const url = new URL(base.slice(0, -1) + path, location.href)
    const next = parseRoute(url, base)
    if (sameRoute(next, active)) return
    const entry = next.kind === 'feed' ? newEntry() : ''
    try {
      append(entry ? { rmFeed: entry } : {}, url)
    } catch {
      // A browser may temporarily throttle History API writes. Let a normal
      // navigation load the target without activating a nonexistent visit.
      location.assign(url.href)
      return
    }
    return { ...next, entry }
  }

  function viewer() {
    const entry = history.state?.rmFeed
    const url = location.href
    function sameFeed() {
      return entry ? history.state?.rmFeed === entry : location.href === url
    }
    function current(): string | undefined {
      const id = history.state?.rmLightbox
      return sameFeed() && typeof id === 'string' ? id : undefined
    }
    function open(id: string) {
      if (!sameFeed()) return
      const previous = current()
      if (previous === id) return
      const state = { ...history.state, rmLightbox: id }
      try {
        if (previous) history.replaceState(state, '')
        else append(state)
      } catch {
        // A throttled history write should not prevent viewing a picture.
      }
    }
    return { current, open, sameFeed, close() { if (current()) history.back() } }
  }

  return { read, push, viewer, traversal }
}
