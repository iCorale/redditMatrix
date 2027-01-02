import { onDestroy, tick, untrack } from 'svelte'
import type { DeepVisit } from '@utils/viewer/deepVisit'
import { measurement } from '@store/diagnostics.svelte'
import { feedControls } from '@store/feed.svelte'
import { showToast } from '@store/toast.svelte'
import { useNavigation } from '@utils/navigation.svelte'
import { createAudioSession, SOUND_KEY } from '@utils/viewer/audioSession'
import { readPreference } from '@utils/preferences'
import { galleryName, type PostIndex } from '@utils/viewer/posts'
import type { PagePhase } from '@utils/feed/paging'
import type { Layout } from '@utils/photo/window'
import { createReturnAnchor, focusCard, scrollToCard } from '@utils/feed/return'
import { inViewport, returnPosition } from '@utils/feed/position'
import { waitForScreen } from '@utils/feed/landing'
import { holdWheelUntilQuiet } from '@utils/feed/scroll'
import { canMorph, finishSwipe, morphPhoto, returnDraggedPhoto } from '@utils/viewer/transition'
import { createClipboardSession } from './clipboard'
import { createOpeningInput } from './openingInput'

export type Viewer = typeof import('@components/Lightbox.svelte').default

interface ViewerGrid {
  readonly catalog: PostIndex
  readonly opened: Map<string, string>
  readonly recent?: readonly string[]
  readonly phase: PagePhase
  readonly top: number
  layout(): Layout | null
  refresh(index?: number | null, revealing?: boolean, returning?: number | null): void
  schedule(): void
  cancelJump(): void
  resetMotion(): void
  endSession(): void
}

// Each keyed grid owns one session. The grid supplies geometry and window
// planning, while the session owns pending imports, history, focus and motion.
export function createViewerSession(grid: ViewerGrid) {
  const feed = feedControls()
  const recent = grid.recent?.slice() ?? []
  let localSelection = $state(false)
  const audio = createAudioSession()
  const returnAnchor = createReturnAnchor()
  let highlighted = $state<string>()
  let flashTimer: ReturnType<typeof setTimeout> | undefined

  // Start the ring after the transition or scroll. Bind it to the grid
  // card's ID so a gallery returns to its cover even from a later image.
  function highlight(index?: number) {
    clearTimeout(flashTimer)
    highlighted = index === undefined ? undefined : grid.catalog.cards[index]?.id
    if (highlighted) flashTimer = setTimeout(() => { highlighted = undefined }, 950)
  }

  let returningTo = $state<number | null>(null)
  let Lightbox = $state.raw<Viewer>()
  let tools = $state.raw<typeof import('./diagnosticTools')>()
  let trace = $state.raw<DeepVisit>()
  let pending = $state.raw<ReturnType<typeof createOpeningInput>>()
  let notice: ReturnType<typeof setTimeout> | undefined
  let openingMessage = $state('')
  let lightboxIndex = $state<number | null>(null)
  let opened = $state.raw<{ origin?: string }>()
  const clipboard = createClipboardSession(() => !!opened)
  let viewVersion = 0
  let returning: Animation[] = []
  function cancelReturn() {
    for (const animation of returning) animation.cancel()
    returning = []
  }
  const viewer = useNavigation().viewerHistory(onHistoryChange)
  let restoreId = $state(viewer.current())

  // A view transition can still owe a highlight after positioning has
  // finished. Do not keep the bar and jump direction frozen for that wait.
  let returnOwner: number | undefined
  function focusReturn(idx: number, version: number) {
    returnOwner = version
    focusCard(idx)
    if (version !== viewVersion) return false
    if (returnOwner === version) return true
    // A focus listener can synchronously hand control back to the reader.
    trace?.interrupt()
    grid.schedule()
    return false
  }

  function releaseReturn() {
    returnOwner = undefined
    returnAnchor.release()
    if (lightboxIndex === null) returningTo = null
  }

  function remember(index: number) {
    const item = grid.catalog.media[index]
    const name = galleryName(item)
    if (name) grid.opened.set(name, item.id)
  }

  // Only an explicit viewer action should change the history entry.
  function changePhoto(index: number, local = false) {
    if (!opened || index === lightboxIndex || !grid.catalog.media[index]) return false
    // A picker jump and any album steps after it stay local. Resume edge
    // prediction only when the reader actually changes posts again.
    if (local || lightboxIndex === null || grid.catalog.postOf[index] !== grid.catalog.postOf[lightboxIndex])
      localSelection = local
    clipboard.cancel()
    remember(index)
    lightboxIndex = index
    if (viewer.current()) viewer.open(grid.catalog.media[index].id)
    return true
  }

  // A rebuilt feed may no longer contain this post. Never fall back to its old index.
  $effect(() => {
    if (!restoreId || (!grid.catalog.media.length && grid.phase !== 'ended' && grid.phase !== 'failed')) return
    const index = grid.catalog.media.findIndex(post => post.id === restoreId)
    restoreId = undefined
    if (index !== -1) untrack(() => void openLightbox(index))
    else dropMissingLightbox()
  })

  function dropMissingLightbox() {
    // A viewer entry was pushed on top of the same feed. Consume it like Esc,
    // without fetching extra pages or picking an unrelated image by index.
    if (!viewer.current()) return
    showToast('未能恢复上次查看的内容')
    viewer.close()
  }

  // A pending import or close owns local card indices. Wait until it settles.
  // An open viewer can keep its keyed photo while the local index changes.
  function trimPrefix(count: number) {
    if (pending || restoreId || returningTo !== null) return false
    if (lightboxIndex === null ? !!opened : !opened || lightboxIndex < count) return false
    if (recent.length) {
      const retained = new Set(recent)
      for (let i = 0; i < count; i++) retained.delete(grid.catalog.media[i].id)
      recent.splice(0, recent.length, ...retained)
    }
    if (lightboxIndex === null) return true
    lightboxIndex -= count
    opened = {}
    return true
  }

  function hideViewer() {
    audio.close()
    lightboxIndex = null
    localSelection = false
    feed.endViewer()
  }

  function finishOpening() {
    pending?.dispose()
    pending = undefined
    clearTimeout(notice)
    openingMessage = ''
  }

  function resetLightbox() {
    trace?.interrupt()
    clipboard.cancel()
    grid.cancelJump()
    viewVersion++
    opened = undefined
    hideViewer()
    finishOpening()
    restoreId = undefined
  }

  function cancelPendingViewer() {
    // During a view transition the entry already exists, but the dialog
    // cannot handle Escape until the swap callback mounts it.
    if (opened && lightboxIndex === null) return void closeLightbox({})
    if (!pending && !restoreId) return
    resetLightbox()
    // A cold restore already owns an entry. A first click owns none.
    viewer.close()
  }

  // Invalidate the import as soon as another interaction starts, even if
  // the user finishes that interaction before the module arrives.
  $effect.pre(() => {
    if (feed.modal) untrack(cancelPendingViewer)
  })

  function onHistoryChange() {
    if (pending) resetLightbox()
    restoreId = viewer.current()
    // Explicit Forward takes over from the toolbar, including a cached viewer.
    if (restoreId) feed.dismiss()
    else if (opened) void closeLightbox()
  }

  async function openLightbox(index: number, gesture = false) {
    if (!viewer.sameFeed() || feed.mode !== 'idle') return
    const target = grid.catalog.media[index]
    if (!target) return
    trace?.interrupt()
    const visit = measurement.startVisit?.({
      start: gesture ? 'tap' : 'history', warm: !!Lightbox, kind: target.embedUrl ? 'video' : 'image'
    })
    trace = visit
    const version = ++viewVersion
    // Forward can beat the first closing frame. Finish removing the old
    // overlay (including its body lock) before mounting a fresh session.
    const interrupt = lightboxIndex !== null || returning.length > 0
    if (interrupt) {
      cancelReturn()
      hideViewer()
    }
    // Cold imports can outlive Safari's activation. History restores have none.
    if (gesture && target.embedUrl && readPreference(SOUND_KEY) === '1') audio.activate()
    else audio.suspend()
    if (interrupt) {
      await tick()
      if (version !== viewVersion) return
    }
    highlight()
    releaseReturn()
    grid.cancelJump()
    // Do not create a history entry until the viewer is ready. A second click,
    // Back, Escape or a different grid takes precedence over an in-flight import.
    // Start optional work in parallel. Only the active session may attach
    // it or report a failure, and the viewer never waits for it.
    const measuring = measurement.enabled && !tools
      ? import('./diagnosticTools').catch(() => undefined) : undefined
    if (!Lightbox) {
      // The tap already owns this grid, even before startViewer can run.
      feed.cancelRefresh()
      finishOpening()
      // Only explicit card selections can be abandoned by scrolling.
      const input = createOpeningInput(gesture ? () => {
        const card = document.getElementById(`card-${grid.catalog.card(index)}`)
        if (!card || !inViewport(card.getBoundingClientRect())) cancelPendingViewer()
      } : undefined)
      pending = input
      notice = setTimeout(() => {
        if (version === viewVersion) openingMessage = target.embedUrl ? '正在打开视频…' : '正在打开图片…'
      }, 180)
      const module = await import('@components/Lightbox.svelte').catch(() => undefined)
      if (module && version === viewVersion) visit?.loaded()
      // A confirmed click replaces or cancels this open. A cancelled press
      // leaves it intact. Either can happen while the module is arriving.
      if (version !== viewVersion) return
      await input.wait()
      if (version !== viewVersion) return
      finishOpening()
      if (!module) {
        visit?.failed()
        audio.close()
        viewer.close()
        showToast('查看器加载失败', { label: '重新加载', run: () => location.reload() })
        return
      }
      Lightbox = module.default
    }
    if (!viewer.sameFeed()) {
      visit?.interrupt()
      return audio.close()
    }
    if (grid.catalog.media[index]?.id !== target.id) {
      visit?.interrupt()
      audio.close()
      dropMissingLightbox()
      return
    }
    if (!feed.startViewer()) {
      visit?.interrupt()
      audio.close()
      viewer.close()
      return
    }
    viewer.open(target.id)
    void measuring?.then(loaded => {
      if (version !== viewVersion || !opened || !measurement.enabled) return
      if (loaded) tools = loaded
      else showToast('测量加载失败，本次浏览不计时')
    })
    // Forward can interrupt the wait for the destination grid to paint.
    returningTo = null
    remember(index)
    const openedIndex = grid.catalog.card(index)
    // The virtual grid mounts several screens ahead. A restored card can
    // exist there without being a visible origin for the viewer.
    const card = document.getElementById(`card-${openedIndex}`)
    const bounds = card?.getBoundingClientRect()
    opened = { origin: bounds && inViewport(bounds) ? grid.catalog.cards[openedIndex].id : undefined }
    const from = opened.origin && card && grid.catalog.first(openedIndex) === index ? card.querySelector('img') : null
    if (!canMorph(from, !!grid.catalog.media[index].embedUrl)) {
      visit?.mounted(bounds?.top)
      lightboxIndex = index
      return
    }
    await morphPhoto(from, async () => {
      if (version !== viewVersion) return
      visit?.mounted(bounds?.top)
      lightboxIndex = index
      await tick()
      return document.querySelector<HTMLImageElement>('img[data-photo]')
    })
  }

  async function morphBack(idx: number, original: boolean, version: number, dragged: boolean) {
    const card = document.getElementById(`card-${idx}`)
    if (!card) return false
    const from = document.querySelector<HTMLImageElement>('img[data-photo].fit')
    if (grid.catalog.first(idx) !== lightboxIndex) return false
    const swap = async () => {
      if (version !== viewVersion) return
      hideViewer()
      await tick()
      if (version !== viewVersion) return
      if (!focusReturn(idx, version)) return
      const rect = card.getBoundingClientRect()
      const position = returnPosition(rect, original)
      if (position !== 'preserve') returnAnchor.hold(card, position === 'anchor' ? rect.top + rect.height / 2 : undefined)
      trace?.returned(card, original)
      returningTo = null
      grid.refresh()
      await tick()
      return document.querySelector<HTMLImageElement>(`#card-${idx} img`)
    }
    if (dragged) {
      const rect = card.getBoundingClientRect()
      returning = returnDraggedPhoto(card, returnPosition(rect, original) === 'center')
      if (!returning.length) return false
      await finishSwipe(returning)
      if (version !== viewVersion) return true
      await swap()
      if (version === viewVersion) cancelReturn()
    } else {
      if (!canMorph(from, !!grid.catalog.media[lightboxIndex].embedUrl)) return false
      await morphPhoto(from, swap)
    }
    return true
  }

  async function closeLightbox(request?: { gesture?: 'wheel' | 'drag' }) {
    if (!opened) return
    if (lightboxIndex === null) trace?.interrupt()
    else trace?.closing()
    // Keep the exit surface, but stop its input and playback synchronously.
    clipboard.cancel()
    const { origin } = opened
    opened = undefined
    grid.endSession()
    const version = ++viewVersion
    // Buttons, Esc and gestures consume the same entry as browser Back.
    if (request && viewer.current()) viewer.close()
    if (request?.gesture === 'wheel') holdWheelUntilQuiet()
    if (lightboxIndex === null) {
      hideViewer()
      return
    }
    const idx = grid.catalog.card(lightboxIndex)
    const original = grid.catalog.cards[idx].id === origin
    grid.resetMotion()
    // The destination can be hundreds of cards outside the mounted window.
    returningTo = idx
    grid.refresh(idx, true, idx)
    await tick()
    if (version !== viewVersion) return
    const destination = document.getElementById(`card-${idx}`)?.getBoundingClientRect()
    const center = !destination || returnPosition(destination, original) === 'center'
    returningTo = center ? idx : null
    grid.refresh(idx, true, returningTo)
    await tick()
    const offset = center && destination ? destination.top + (destination.height - innerHeight) / 2 : 0
    if (version !== viewVersion) return
    // A right drag already reveals the grid. Don't freeze the released
    // photo while unrelated cards finish loading.
    if (request?.gesture !== 'drag') await waitForScreen(grid.layout(), offset + grid.top, 120, () => version === viewVersion)
    if (version !== viewVersion) return
    if (await morphBack(idx, original, version, request?.gesture === 'drag')) {
      if (version === viewVersion) {
        if (returnOwner === version) highlight(idx)
        grid.schedule()
      }
      return
    }
    if (version !== viewVersion) return
    hideViewer()
    await tick()
    if (version !== viewVersion) return
    if (!focusReturn(idx, version)) return
    const card = document.getElementById(`card-${idx}`)
    const rect = card?.getBoundingClientRect()
    const position = rect && returnPosition(rect, original)
    if (card && rect && position !== 'center') {
      returningTo = null
      if (position === 'anchor') returnAnchor.hold(card, rect.top + rect.height / 2)
      trace?.returned(card, original)
      highlight(idx)
      grid.schedule()
      return
    }
    returningTo = idx
    await scrollToCard(idx, () => version === viewVersion && returnOwner === version, el => {
      returnAnchor.hold(el)
      trace?.returned(el, original)
      highlight(idx)
    })
    if (version === viewVersion) {
      trace?.interrupt()
      returningTo = null
      grid.schedule()
    }
  }

  onDestroy(() => {
    trace?.interrupt()
    clipboard.cancel()
    audio.close()
    cancelReturn()
    viewVersion++
    clearTimeout(flashTimer)
    pending?.dispose()
    clearTimeout(notice)
    returnAnchor.release()
  })

  return {
    get highlighted() { return highlighted },
    get component() { return Lightbox },
    get visit() { return trace },
    get tools() { return measurement.enabled ? tools : undefined },
    get openingInput() { return pending?.events },
    get openingMessage() { return openingMessage },
    get index() { return lightboxIndex },
    get localSelection() { return localSelection },
    recent,
    get active() { return !!opened },
    get returningTo() { return returningTo },
    get returning() { return returningTo !== null || returnAnchor.ownsScroll() },
    alignReturn: returnAnchor.align,
    releaseReturn,
    clipboard,
    audio,
    open: (index: number) => openLightbox(index, true),
    close: closeLightbox,
    change: changePhoto,
    trimPrefix,
    cancelPending: cancelPendingViewer
  }
}
