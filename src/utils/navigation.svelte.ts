import { createContext, onDestroy, onMount } from 'svelte'
import { createAppHistory, sameVisit, type Visit } from './history'
import type { AppPath } from './routes'

const [useNavigation, setNavigation] = createContext<ReturnType<typeof createNavigation>>()
export { useNavigation }

export function provideNavigation() {
  return setNavigation(createNavigation())
}

function createNavigation() {
  const browser = createAppHistory(window, import.meta.env.BASE_URL)
  let route = $state.raw(browser.read())
  const listeners = new Set<(next: Visit) => void>()
  let viewerChanged: (() => void) | undefined

  function beforeNavigate(callback: (next: Visit) => void) {
    listeners.add(callback)
    onDestroy(() => listeners.delete(callback))
  }

  function viewerHistory(callback: () => void) {
    viewerChanged = callback
    onDestroy(() => {
      if (viewerChanged === callback) viewerChanged = undefined
    })
    return browser.viewer()
  }

  function activate(next: Visit) {
    for (const capture of listeners) capture(next)
    route = next
    if (next.kind === 'settings' || next.kind === 'missing') window.scrollTo(0, 0)
  }

  function sync() {
    const next = browser.read()
    if (sameVisit(next, route)) viewerChanged?.()
    else activate(next)
  }

  function navigate(path: AppPath) {
    const next = browser.push(route, path)
    if (next) activate(next)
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

  return { get route() { return route }, navigate, beforeNavigate, viewerHistory }
}
