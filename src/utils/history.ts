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

  function read(): Visit {
    const route = parseRoute(new URL(location.href), base)
    if (route.kind !== 'feed') return { ...route, entry: '' }
    const saved = history.state?.rmFeed
    if (typeof saved === 'string' && saved) return { ...route, entry: saved }
    const entry = newEntry()
    try {
      history.replaceState({ ...history.state, rmFeed: entry }, '')
    } catch {
      // Keep the in-memory ID when the browser throttles history writes.
    }
    return { ...route, entry }
  }

  function push(active: Visit, path: AppPath): Visit | undefined {
    const url = new URL(base.slice(0, -1) + path, location.href)
    const next = parseRoute(url, base)
    if (sameRoute(next, active)) return
    const entry = next.kind === 'feed' ? newEntry() : ''
    try {
      history.pushState(entry ? { rmFeed: entry } : {}, '', url)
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
        else history.pushState(state, '')
      } catch {
        // A throttled history write should not prevent viewing a picture.
      }
    }
    return { current, open, sameFeed, close() { if (current()) history.back() } }
  }

  return { read, push, viewer }
}
