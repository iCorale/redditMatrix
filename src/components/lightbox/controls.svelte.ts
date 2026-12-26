import { onDestroy } from 'svelte'
import { viewerShortcut, type ShortcutContext } from '@utils/viewer/keyboard'
import { isViewerControl } from '@utils/viewer/touch.svelte'

type Mode = 'visible' | 'hidden' | 'clean' | 'menu'

interface Viewer {
  readonly root: HTMLElement
  readonly finePointer: boolean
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
      if (mode !== 'visible') return
      const focus = document.activeElement
      if (focus?.matches(':focus-visible') && focus.closest('.chrome, .diagnostics')) return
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

  function press(target: EventTarget | null) {
    if (!(target instanceof Element)) return
    if (isViewerControl(target)) view.resetTap()
    // Let an outside press choose its own focus destination.
    if (mode === 'menu' && !target.closest('.more-menu, .more-btn')) reveal()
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
