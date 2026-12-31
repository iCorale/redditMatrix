import { onDestroy, tick } from 'svelte'
import { viewerShortcut, type ShortcutContext } from '@utils/viewer/keyboard'
import { isViewerControl } from '@utils/viewer/touch.svelte'

type Mode = 'visible' | 'hidden' | 'clean' | 'menu'

interface Viewer {
  readonly root: HTMLElement
  readonly finePointer: boolean
  readonly docked: boolean
  readonly mediaId: string
  readonly draggingTimeline: boolean
  readonly videoError: boolean
  readonly obscured: boolean
  resetTap(): void
}

// One owner for the toolbar, menu and explicit clean mode. A moving surface
// can briefly obscure the tools without changing the user's choice.
export function createViewerControls(view: Viewer) {
  let mode = $state<Mode>('visible')
  let idleTimer: ReturnType<typeof setTimeout> | undefined
  const menu = $derived(mode === 'menu' && !view.obscured && !view.draggingTimeline)
  const stopIdle = () => clearTimeout(idleTimer)
  onDestroy(stopIdle)

  function wake(event?: MouseEvent) {
    if (!view.finePointer || mode === 'clean' || mode === 'menu') return
    mode = 'visible'
    stopIdle()
    const target = event?.target
    if (view.draggingTimeline || (target instanceof Element &&
        target.closest('button:not(.nav-zone), select, a, .caption, .scrub'))) return
    idleTimer = setTimeout(() => {
      // The modal temporarily owns focus. Hiding its trigger can tear down
      // a manual copy (including the selection) or lose the return target.
      if (mode !== 'visible' || document.querySelector('dialog:modal')) return
      const focus = document.activeElement
      if (focus?.matches(':focus-visible') && focus.closest('.chrome, .diagnostics, .playback-tools')) return
      mode = 'hidden'
    }, 2800)
  }

  function reveal() {
    mode = 'visible'
    wake()
  }

  function toggle() {
    if (mode === 'menu') return
    if (mode !== 'visible') return reveal()
    stopIdle()
    mode = 'hidden'
  }

  function toggleClean() {
    if (mode === 'clean') return reveal()
    if (view.draggingTimeline || view.videoError) return
    stopIdle()
    view.root.focus({ preventScroll: true })
    mode = 'clean'
  }

  function focus(selector: string) {
    view.root.querySelector<HTMLElement>(selector)?.focus({ preventScroll: true })
  }

  // The same playback snippet moves between the timeline and the toolbar.
  // Capture before the old element disappears, then restore only lost focus.
  let placement: { mediaId: string; docked: boolean } | undefined
  $effect.pre(() => {
    const { mediaId, docked } = view
    const moving = placement?.mediaId === mediaId && placement.docked !== docked
    placement = { mediaId, docked }
    if (!moving) return
    const previous = document.activeElement
    if (!(previous instanceof HTMLElement) || !previous.dataset.playbackAction) return
    const root = view.root
    if (!root?.contains(previous)) return
    const action = previous.dataset.playbackAction
    void tick().then(() => {
      if (!root.isConnected || root.inert || previous.isConnected || document.activeElement !== document.body) return
      if (view.docked !== docked || view.mediaId !== mediaId || mode !== 'visible' || view.draggingTimeline) return
      focus(`[data-playback-action="${action}"]`)
    })
  })

  function closeMore() {
    if (mode !== 'menu') return
    reveal()
    focus('.more-btn')
  }

  function toggleMore() {
    if (mode === 'menu') return closeMore()
    if (view.obscured || view.draggingTimeline) return
    view.resetTap()
    stopIdle()
    mode = 'menu'
  }

  function menuMounted(node: HTMLElement) {
    node.querySelector<HTMLElement>('[role=menuitem]')?.focus({ preventScroll: true })
  }

  // A named control is an explicit choice. The first press on the
  // underlying media only dismisses the menu, but can still start a swipe.
  function press(target: EventTarget | null) {
    if (!(target instanceof Element)) return false
    const control = isViewerControl(target)
    if (control) view.resetTap()
    if (mode !== 'menu' || target.closest('.more-menu, .more-btn')) return false
    reveal()
    return !control
  }

  function menuKey(event: KeyboardEvent) {
    const items = [...view.root.querySelectorAll<HTMLElement>('[role=menuitem]')]
    const active = items.findIndex(item => item === document.activeElement)
    const count = items.length
    let index: number
    switch (event.key) {
      case 'Escape':
      case 'Tab':
        event.preventDefault()
        reveal()
        focus(event.key === 'Tab' && !event.shiftKey ? '.close-btn' : '.more-btn')
        return
      case 'ArrowLeft':
      case 'ArrowRight':
        event.preventDefault()
        return
      case 'Home': index = 0; break
      case 'End': index = count - 1; break
      case 'ArrowUp': index = (active + count - 1) % count; break
      case 'ArrowDown': index = (active + 1) % count; break
      case ' ':
        event.preventDefault()
        if (!event.repeat) items[active]?.click()
        return
      default: return // Native Enter activates the focused item.
    }
    event.preventDefault()
    items[index]?.focus({ preventScroll: true })
  }

  function shortcut(event: KeyboardEvent, context: Omit<ShortcutContext, 'draggingTimeline'>) {
    if (event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey) return
    if (menu) {
      menuKey(event)
      return
    }
    if (event.target instanceof HTMLSelectElement && !['Escape', 'm', 'M'].includes(event.key)) return
    const action = viewerShortcut(event, { ...context, draggingTimeline: view.draggingTimeline })
    if (action && !view.draggingTimeline) {
      view.resetTap()
      if (mode === 'hidden') mode = 'visible'
      wake()
    }
    return action
  }

  function changed(video: boolean) {
    view.resetTap()
    // A selection retires the old photo's zoom and caption controls.
    const active = document.activeElement
    if (active === document.body || (active?.matches('[data-zoom-action], .caption button') && view.root.contains(active)))
      view.root.focus({ preventScroll: true })
    if (mode === 'menu' || mode === 'clean' || (!view.finePointer && video)) reveal()
  }

  return {
    get menu() { return menu },
    get clean() { return mode === 'clean' },
    get idle() { return mode === 'hidden' && view.finePointer },
    get hidden() { return mode === 'hidden' || mode === 'clean' || view.obscured },
    wake, stopIdle, reveal, toggle, toggleClean, toggleMore, closeMore, press, menuMounted, shortcut, changed
  }
}
