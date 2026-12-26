import { onDestroy, tick, untrack } from 'svelte'
import { measurement } from '@store/diagnostics.svelte'
import { feedControls } from '@store/feed.svelte'
import { showToast } from '@store/toast.svelte'
import { useNavigation } from '@utils/navigation.svelte'
import { createAudioSession, SOUND_KEY } from '@utils/viewer/audioSession'
import { readPreference } from '@utils/preferences'
import type { PostIndex } from '@utils/viewer/posts'
import type { PagePhase } from '@utils/feed/paging'
import type { Layout } from '@utils/photo/window'
import { createReturnAnchor, focusCard, scrollToCard } from '@utils/feed/return'
import { inViewport, returnPosition } from '@utils/feed/position'
import { waitForScreen } from '@utils/feed/landing'
import { holdWheelUntilQuiet } from '@utils/feed/scroll'
import { canMorph, finishSwipe, morphPhoto, returnDraggedPhoto } from '@utils/viewer/transition'
import { createClipboardSession } from './clipboard'

export type Viewer = typeof import('@components/Lightbox.svelte').default

interface ViewerGrid {
  readonly catalog: PostIndex
  readonly opened: Map<string, string>
  readonly phase: PagePhase
  readonly top: number
  layout(): Layout | null
  refresh(index?: number | null, revealing?: boolean, returning?: number | null): void
  schedule(): void
  cancelJump(): void
  resetMotion(): void
}

// Each keyed grid owns one session. The grid supplies geometry and window
// planning, while the session owns pending imports, history, focus and motion.
export function createViewerSession(grid: ViewerGrid) {
  const feed = feedControls()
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
  let opening = $state(false)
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

  // A new gesture owns the grid from the moment focus has returned, even
  // if the first positioning frame has not run yet.
  function releaseReturn() {
    returnAnchor.release()
    if (lightboxIndex === null) returningTo = null
  }

  function remember(index: number) {
    const item = grid.catalog.media[index]
    if (grid.catalog.gallery(index)) grid.opened.set(item.postName, item.id)
  }

  // Only an explicit viewer action should change the history entry.
  function changePhoto(index: number) {
    if (!opened || index === lightboxIndex || !grid.catalog.media[index]) return false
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
    if (opening || restoreId || returningTo !== null) return false
    if (lightboxIndex === null) return !opened
    if (!opened || lightboxIndex < count) return false
    lightboxIndex -= count
    opened = {}
    return true
  }

  function hideViewer() {
    audio.close()
    lightboxIndex = null
    feed.endViewer()
  }

  function resetLightbox() {
    clipboard.cancel()
    grid.cancelJump()
    viewVersion++
    opened = undefined
    hideViewer()
    opening = false
    openingMessage = ''
    restoreId = undefined
  }

  function cancelPendingViewer() {
    if (!opening && !restoreId) return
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
    if (opening) resetLightbox()
    restoreId = viewer.current()
    // Explicit Forward takes over from the toolbar, including a cached viewer.
    if (restoreId) feed.dismiss()
    else if (opened) void closeLightbox()
  }

  async function openLightbox(index: number, gesture = false) {
    if (!viewer.sameFeed() || feed.mode !== 'idle') return
    const version = ++viewVersion
    const interrupt = returning.length > 0
    if (interrupt) {
      cancelReturn()
      hideViewer()
    }
    // Cold imports can outlive Safari's activation. History restores have none.
    if (gesture && grid.catalog.media[index]?.embedUrl && readPreference(SOUND_KEY) === '1') audio.activate()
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
    const measure = measurement.enabled
    if (!Lightbox || (measure && !tools)) {
      // The tap already owns this grid, even before startViewer can run.
      feed.cancelRefresh()
      opening = true
      openingMessage = ''
      const notice = setTimeout(() => {
        if (version === viewVersion) openingMessage = grid.catalog.media[index]?.embedUrl ? '正在打开视频…' : '正在打开图片…'
      }, 180)
      try {
        // Capture the first switch even on a cold load. A missing optional
        // module must not prevent opening the viewer or revive a cancelled tap.
        const [module, loaded] = await Promise.all([
          import('@components/Lightbox.svelte'),
          measure ? import('./diagnosticTools').catch(() => undefined) : undefined
        ])
        if (version !== viewVersion) return
        Lightbox = module.default
        tools = loaded
        if (measure && !loaded) showToast('测量加载失败，本次浏览不计时')
      } catch {
        if (version !== viewVersion) return
        audio.close()
        viewer.close()
        showToast('查看器加载失败', { label: '重新加载', run: () => location.reload() })
        return
      } finally {
        clearTimeout(notice)
        if (version === viewVersion) {
          opening = false
          openingMessage = ''
        }
      }
    }
    if (!viewer.sameFeed()) return audio.close()
    if (!feed.startViewer()) {
      audio.close()
      viewer.close()
      return
    }
    viewer.open(grid.catalog.media[index].id)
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
      lightboxIndex = index
      return
    }
    await morphPhoto(from, async () => {
      if (version !== viewVersion) return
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
      focusCard(idx)
      const rect = card.getBoundingClientRect()
      const position = returnPosition(rect, original)
      if (position !== 'preserve') returnAnchor.hold(card, position === 'anchor' ? rect.top + rect.height / 2 : undefined)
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
    // Back followed by Forward can reuse the same overlay. Invalidate
    // the old request before waiting for a frame or a component teardown.
    clipboard.cancel()
    const { origin } = opened
    opened = undefined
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
        highlight(idx)
        grid.schedule()
      }
      return
    }
    if (version !== viewVersion) return
    hideViewer()
    await tick()
    if (version !== viewVersion) return
    focusCard(idx)
    const card = document.getElementById(`card-${idx}`)
    const rect = card?.getBoundingClientRect()
    const position = rect && returnPosition(rect, original)
    if (card && rect && position !== 'center') {
      returningTo = null
      if (position === 'anchor') returnAnchor.hold(card, rect.top + rect.height / 2)
      highlight(idx)
      grid.schedule()
      return
    }
    returningTo = idx
    await scrollToCard(idx, () => version === viewVersion && returningTo === idx, el => {
      returnAnchor.hold(el)
      highlight(idx)
    })
    if (version === viewVersion) {
      returningTo = null
      grid.schedule()
    }
  }

  onDestroy(() => {
    clipboard.cancel()
    audio.close()
    cancelReturn()
    viewVersion++
    clearTimeout(flashTimer)
    returnAnchor.release()
  })

  return {
    get highlighted() { return highlighted },
    get component() { return Lightbox },
    get tools() { return measurement.enabled ? tools : undefined },
    get opening() { return opening },
    get openingMessage() { return openingMessage },
    get index() { return lightboxIndex },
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
