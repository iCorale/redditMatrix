import { createContext, onDestroy, onMount } from 'svelte'
import { parseRoute, type AppPath, type Route } from './routes'

const [useNavigation, setNavigation] = createContext<ReturnType<typeof createNavigation>>()
export { useNavigation }

export function provideNavigation() {
  return setNavigation(createNavigation())
}

function sameRoute(a: Route, b: Route) {
  return a.kind === b.kind && a.subreddit === b.subreddit && a.q === b.q
}

function createNavigation() {
  const base = import.meta.env.BASE_URL
  let sequence = 0
  const newEntry = () => Date.now() + '-' + ++sequence

  // A direct visit has no app state yet. Allocate its identity before either
  // the toolbar or the asynchronously loaded grid can react to navigation.
  function readLocation() {
    const next = parseRoute(new URL(location.href), base)
    let entry: string = ''
    if (next.kind === 'feed') {
      entry = history.state?.rmFeed
      if (!entry) {
        entry = newEntry()
        try {
          history.replaceState({ ...history.state, rmFeed: entry }, '')
        } catch {
          // The current visit can still use its in-memory ID if writes are throttled.
        }
      }
    }
    return { ...next, entry }
  }

  let route = $state.raw(readLocation())
  const listeners = new Set<() => void>()

  function beforeNavigate(callback: () => void) {
    listeners.add(callback)
    onDestroy(() => listeners.delete(callback))
  }

  function sync() {
    const next = readLocation()
    // Only the viewer shares a visit ID. A history jump can return to a
    // different list, sort and anchor at exactly the same URL.
    if (sameRoute(next, route) && next.entry === route.entry) return
    for (const capture of listeners) capture()
    route = next
    if (next.kind === 'settings' || next.kind === 'missing') window.scrollTo(0, 0)
  }

  function navigate(path: AppPath) {
    const url = new URL(base.slice(0, -1) + path, location.href)
    const next = parseRoute(url, base)
    // Trailing slashes and equivalent query encodings do not start a visit.
    if (sameRoute(next, route)) return
    history.pushState(next.kind === 'feed' ? { rmFeed: newEntry() } : {}, '', url)
    sync()
  }

  onMount(() => {
    const previous = history.scrollRestoration
    history.scrollRestoration = 'manual'
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      history.scrollRestoration = previous
    }
  })

  return { get route() { return route }, navigate, beforeNavigate }
}
