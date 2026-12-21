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

  let resumeVisit: 'viewer' | 'feed' | undefined
  let resumeTries = 0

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

  // Search and selection are in-page layers. Back should close them without
  // discarding a forward lightbox entry, so this restores the current visit.
  function holdLayerBack(callback: () => boolean) {
    holdBack = callback
    onDestroy(() => {
      if (holdBack === callback) holdBack = undefined
    })
  }

  function activate(next: Visit) {
    for (const capture of listeners) capture(next)
    route = next
    if (next.kind === 'settings' || next.kind === 'missing') window.scrollTo(0, 0)
  }

  function sync() {
    const next = browser.read()
    if (resumeVisit) {
      if (sameVisit(next, route)) {
        const wasViewer = resumeVisit === 'viewer'
        resumeVisit = undefined
        resumeTries = 0
        if (!wasViewer) viewerChanged?.()
        return
      }
      // A second Back can land further away before the restore finishes.
      if (resumeTries < 3) {
        resumeTries++
        history.forward()
        return
      }
      resumeVisit = undefined
      resumeTries = 0
    }
    // Back from a report (or its copy dialog) dismisses only the top layer.
    // Forward to an existing viewer still takes precedence over the toolbar.
    const same = sameVisit(next, route)
    const dismiss = dialogs.at(-1)
    if (same && (!dismiss || browser.viewer().current())) viewerChanged?.()
    else if (dismiss || holdBack?.()) {
      dismiss?.()
      resumeVisit = same ? 'viewer' : 'feed'
      resumeTries = 1
      history.forward()
    } else activate(next)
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
