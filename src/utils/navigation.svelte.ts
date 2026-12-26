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
  let holdBack: (() => boolean) | undefined
  const dialogs: (() => void)[] = []
  function registerDialog(close: () => void) {
    dialogs.push(close)
    onDestroy(() => dialogs.splice(dialogs.indexOf(close), 1))
  }

  let restoring: number | undefined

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

  // Search and reports are in-page layers. Back should close them without
  // discarding a forward lightbox entry, so this restores the current visit.
  function holdLayerBack(callback: () => boolean) {
    holdBack = callback
    onDestroy(() => {
      if (holdBack === callback) holdBack = undefined
    })
  }

  function activate(next: Visit) {
    restoring = undefined
    for (const capture of listeners) capture(next)
    route = next
    if (next.kind === 'settings' || next.kind === 'missing') window.scrollTo(0, 0)
  }

  function sync() {
    const { next, from, to } = browser.traversal()
    const same = sameVisit(next, route)
    const returning = restoring === to && same
    restoring = undefined
    if (returning) return

    // Only Back is consumed by a temporary layer. Forward always activates
    // its target, even when it is the very last entry in browser history.
    const dismiss = dialogs.at(-1)
    if (to < from && (dismiss || (!same && holdBack?.()))) {
      dismiss?.()
      restoring = from
      history.go(from - to)
    } else if (same) viewerChanged?.()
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

  return { get route() { return route }, navigate, beforeNavigate, viewerHistory, holdLayerBack, registerDialog }
}
