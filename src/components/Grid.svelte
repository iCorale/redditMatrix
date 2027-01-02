<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import { SvelteMap } from 'svelte/reactivity'
  import { feedControls } from '@store/feed.svelte'
  import { gridColumns } from '@store/columns.svelte'
  import { createJump, jumpTarget, type JumpDir } from '@store/jump.svelte'
  import { canLoadPage, nearViewerEnd, needsPage, type PageIntent, type PagePhase, type RequestKind } from '@utils/feed/paging'
  import Card from '@components/Card.svelte'
  import { guardMediaTouch } from '@utils/actions'

  import { readPreference } from '@utils/preferences'
  import { GALLERY_MODE, createPostIndexer } from '@utils/viewer/posts'
  import type { Post } from '@utils/feed/model'
  import { currentToast, showToast } from '@store/toast.svelte'
  import { createViewerSession, type Viewer } from './lightbox/session.svelte'
  import { createFootprintVisit, footprintMark } from './footprintVisit.svelte'
  import { focusCard, preserveCardFocus } from '@utils/feed/return'
  import { captureGrid, readingPoint, readingTop, restoredTop, type GridPosition, type ReadingPoint } from '@utils/feed/position'
  import { buildLayout, reflowLayout, mountedCards, isCompact, GAP, MIN_CARD_HEIGHT, type Dimensions, type Layout, type Placement } from '@utils/photo/window'
  import { createGridScheduler } from '@utils/feed/scheduler'
  import { createRetryGate } from '@utils/feed/retry'
  import { planPictures } from '@utils/feed/visibility'
  import { frame, moveGrid } from '@utils/feed/landing'
  import { clearRecent } from '@utils/photo/browser'
  import { clearIdlePhotos, createPrimeWindow, noteGridMotion } from '@utils/photo/photos'

  interface Props {
    subreddit: string
    media: Post[]
    postOffset: number
    offset: number
    position?: GridPosition
    phase: PagePhase
    busy: RequestKind
    onneedmore: (intent: Exclude<PageIntent, 'refresh'>) => void
    oncover: (cover: { rank: number; url: string }) => void
  }

  let { subreddit, media, offset, postOffset, position, phase, busy, onneedmore, oncover }: Props = $props()
  // The parent keys a fresh grid for every restored entry or new feed.
  const expanded = readPreference(GALLERY_MODE) === 'expanded'
  const indexPosts = createPostIndexer(expanded)
  const catalog = $derived(indexPosts(media))
  const posts = $derived(catalog.cards)
  const opened = new SvelteMap<string, string>(untrack(() => position?.opened))
  let pendingPosition = untrack(() => {
    if (!position || position.expanded === expanded) return position
    // A changed mode invalidates measured card indices. Restore by media ID.
    const index = media.findIndex(item => item.id === position.anchor)
    const anchorIndex = index < 0 ? undefined : catalog.card(index)
    return { ...position, expanded, sizes: new Map<number, Dimensions>(), anchorIndex,
      anchor: anchorIndex == null ? undefined : posts[anchorIndex]?.id }
  })

  // A history restore can be interrupted. Prefix removal still has to
  // compensate for the missing rows under a continuously scrolling finger.
  let restoringVisit = !!pendingPosition

  // Local choices take priority. Keep restored data separate so a late
  // read, display toggle or clear never overwrites a user selection.
  const positions = {
    get(post: string) {
      return opened.get(post) ?? (expanded ? undefined : footprints.resumes?.get(post))
    }
  }

  function openCard(card: number) {
    const index = expanded ? card : catalog.resume(card, positions)
    if (index != null) void viewer.open(index)
  }

  function resumeAt(card: number) {
    if (!catalog.gallerySize(card)) return
    const saved = positions.get(posts[card].postName)
    if (!saved) return
    const index = catalog.resume(card, positions)
    if (index !== null && media[index]?.id === saved) return catalog.gallery(index)?.at
  }

  let masonry: HTMLDivElement

  const feed = feedControls()
  const jump = createJump((edge, signal) => {
    resetMotion()
    return moveGrid(masonry, edge, signal, currentLayout, target => {
      leapFocus = target
      refreshActive()
    })
  })

  let sizes = new Map<number, Dimensions>(pendingPosition?.sizes)
  let mounted = $state.raw<Placement[]>([])
  let gridHeight = $state(0)
  let columnWidth = $state(0)
  let mountedWidth = 0
  let active = $state.raw(new Map<number, number>())
  let targetWidth = $state(0)
  let layout: Layout | null = null
  let columns = untrack(() => gridColumns.value)
  let lastViewed: string | undefined
  let pin: ReadingPoint | undefined
  let alignedY: number | undefined
  let withdrawJump: (() => void) | undefined
  let destroyed = false
  let sawFetch = false
  let visible = $state(!document.hidden)
  const scheduler = createGridScheduler(maintain)
  const { resetMotion } = scheduler
  let leapFocus: number | null = null
  let bottomPosts: Post[] | undefined
  let changedFrom = Infinity
  let retryGesture = false

  const retries = createRetryGate()

  const viewer = createViewerSession({
    get catalog() { return catalog },
    opened,
    recent: untrack(() => position?.recent),
    get phase() { return phase },
    get top() { return -masonry.getBoundingClientRect().top },
    endSession() { lightbox?.endSession() },
    layout: currentLayout,
    refresh: refreshActive,
    schedule: scheduleMaintain,
    cancelJump() { bottomPosts = undefined; pin = undefined; hideJumpReturn(); jump.cancel() },
    resetMotion
  })
  const Lightbox = $derived(viewer.component)
  let lightbox = $state.raw<ReturnType<Viewer>>()
  const revealingGrid = $derived(!viewer.active || !!lightbox?.isRevealingGrid())
  const lightboxIndex = $derived(viewer.index)
  const footprints = createFootprintVisit(untrack(() => subreddit), untrack(() => position?.footprints),
    () => visible && feed.mode === 'idle' && !jump.moving && lightboxIndex === null && viewer.returningTo === null)
  const viewerPost = $derived(lightboxIndex === null ? null : catalog.postOf[lightboxIndex])

  $effect(() => {
    if (visible && !viewer.localSelection && nearViewerEnd(viewerPost, catalog.count) && canLoadPage(phase, busy, 'auto')) {
      untrack(() => onneedmore('auto'))
    }
  })

  function retryFromLightbox() {
    if (canLoadPage(phase, busy, 'edge') && retries.take('edge', performance.now())) {
      onneedmore('edge')
    }
  }

  $effect(() => {
    if (viewer.highlighted) lastViewed = viewer.highlighted
  })

  function capturePoint() {
    if (!layout || (window.scrollY === 0 && !lastViewed)) return
    const point = readingPoint(layout, posts, -masonry.getBoundingClientRect().top, innerHeight, lastViewed)
    return window.scrollY === 0 && point?.id !== lastViewed ? undefined : point
  }

  // Keep the same image under the reader when a nearby image learns its
  // size. Any new user input immediately releases this local correction.
  function alignPoint() {
    if (!pin || !layout || destroyed || document.hidden || posts[pin.index]?.id !== pin.id) return
    const origin = window.scrollY + masonry.getBoundingClientRect().top
    // WebKit floors scroll offsets. Round once to avoid drifting a pixel
    // on every round trip between fractional column widths.
    const y = Math.round(readingTop(pin, layout, origin, innerHeight))
    if (Math.abs(y - window.scrollY) > 0.5) window.scrollTo({ top: y, behavior: 'instant' })
    alignedY = window.scrollY
  }

  $effect(() => {
    const next = gridColumns.value
    if (next === columns) return
    untrack(() => {
      columns = next
      if (!layout || !posts.length) return
      viewer.cancelPending()
      viewer.releaseReturn()
      hideJumpReturn()
      jump.cancel()
      jump.pause()
      bottomPosts = undefined
      scheduler.cancel()
      // Two cards can share the centre line. Keep the same media ID
      // through another column choice until the reader moves away.
      pin ??= capturePoint()
      layout = null
      currentLayout()
      scheduleMaintain()
    })
  })

  // Extend the grid in the same flush that removes the loading footer.
  // Otherwise WebKit first clamps scrollY by the height of the old spinner.
  $effect.pre(() => {
    const next = posts
    if (bottomPosts && bottomPosts !== next) {
      bottomPosts = undefined
      if (!pendingPosition && !document.hidden) untrack(currentLayout)
    }
  })

  $effect(() => {
    if (posts.length) scheduleMaintain()

    if (busy) sawFetch = true
    else if (sawFetch) {
      sawFetch = false
      retryGesture = false
      retries.finish()
      untrack(jump.finishRequest)
      scheduleMaintain()
    }
  })

  function onWheelGesture(event: WheelEvent) {
    if (event.ctrlKey || !event.deltaY) return
    pin = undefined
    // A diagonal gesture can move the viewport even when it doesn't
    // qualify as a vertical paging retry.
    viewer.openingInput?.beginScroll(event)
    viewer.releaseReturn()
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return
    retries.wheel(event.timeStamp)
    releaseRetry()
  }

  // These listeners also see swipes on the horizontal community list.
  // Only a vertical, single-finger scroll should resume or retry the feed.
  let touchOrigin: { x: number; y: number } | undefined
  function onTouchStart(event: TouchEvent) {
    if (!(event.target instanceof HTMLSelectElement)) pin = undefined
    viewer.releaseReturn()
    const finger = event.touches?.length === 1 ? event.touches[0] : undefined
    touchOrigin = finger && { x: finger.clientX, y: finger.clientY }
    if (finger) {
      viewer.openingInput?.hold(event)
      retries.touch()
    }
  }

  function onTouchMove(event: TouchEvent) {
    if (!touchOrigin || event.touches?.length !== 1) return
    const finger = event.touches[0]
    const dy = Math.abs(finger.clientY - touchOrigin.y)
    if (dy) {
      viewer.openingInput?.beginScroll()
      viewer.releaseReturn()
    }
    if (dy > Math.abs(finger.clientX - touchOrigin.x)) releaseRetry()
  }

  // A layout change can clamp scrollY after a jump. Only input from the
  // reader resumes automatic paging, never a scroll or resize notification.
  function resumeOnInput() {
    hideJumpReturn()
    if (jump.moving) jump.cancel()
    if (jump.moving || lightboxIndex !== null || feed.modal) return
    if (restoringVisit && pendingPosition) {
      pendingPosition = undefined
      scheduleMaintain()
    }
    if (!jump.paused) return
    bottomPosts = undefined
    jump.resume()
    scheduleMaintain()
  }

  function onNavigationKey(event: KeyboardEvent) {
    viewer.releaseReturn()
    if (event.defaultPrevented) return
    if (event.target instanceof Element && event.target.closest('input, select, textarea, [contenteditable]')) return
    pin = undefined
    if (event.key === ' ' && event.target instanceof Element && event.target.closest('button, [role="button"]')) {
      if (!event.repeat && event.target instanceof HTMLButtonElement) viewer.openingInput?.hold(event)
      return
    }
    const scrollKey = ['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)
      || (event.key === 'Tab' && event.target instanceof Element && masonry.contains(event.target))
    if (scrollKey) viewer.openingInput?.beginScroll()
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Escape') viewer.cancelPending()
    if (scrollKey) resumeOnInput()
  }

  function onPointerDown(event: PointerEvent) {
    if (!(event.target instanceof HTMLSelectElement)) pin = undefined
    viewer.releaseReturn()
    // A scrollbar drag or middle-button autoscroll is also explicit input.
    const scrollPointer = event.button === 1 || event.clientX >= document.documentElement.clientWidth
    if (event.isPrimary && (event.button === 0 || scrollPointer)) viewer.openingInput?.hold(event, scrollPointer)
    if (scrollPointer) {
      viewer.openingInput?.beginScroll()
      resumeOnInput()
    }
  }

  function releaseRetry() {
    if (document.hidden) return
    if (lightboxIndex !== null || feed.modal) return
    resumeOnInput()
    if (jump.moving) return
    if (phase === 'ready' || !canLoadPage(phase, busy, 'gesture')) return
    retryGesture = true
    scheduleMaintain()
  }

  function scheduleMaintain(work: 'grid' | 'pictures' = 'grid') {
    if (destroyed || pendingPosition || jump.moving || document.hidden) return
    scheduler.schedule(work)
  }

  // currentLayout compares the container width. A height-only resize or
  // resuming the page can reuse the existing column placements.
  function onResize() {
    viewer.openingInput?.resize()
    scheduleMaintain()
  }

  function onScroll(event: Event) {
    if (destroyed || pendingPosition || jump.moving || document.hidden || lightboxIndex !== null) return
    if (window.scrollY !== alignedY) pin = undefined
    viewer.openingInput?.checkScroll(event)
    noteGridMotion()
    scheduler.scroll(window.scrollY, performance.now(), innerHeight)
  }

  function currentLayout() {
    if (!masonry || destroyed || !posts.length) return null
    const width = masonry.clientWidth
    if (!width) return null
    if (!layout || layout.container !== width) {
      layout = buildLayout(posts, width, sizes, columns)
    } else {
      // Keep the landing coordinates fixed until the jump settles.
      if (jump.moving || (layout.byIndex.length === posts.length && changedFrom === Infinity)) return layout
      reflowLayout(layout, posts, sizes, changedFrom)
    }
    changedFrom = Infinity
    const resized = gridHeight !== layout.height
    gridHeight = layout.height
    // A newly measured image can grow after landing. Only follow reflow
    // within the very same list, never a subsequently appended page.
    if (resized && bottomPosts === posts) {
      void tick().then(() => {
        if (!destroyed && bottomPosts === posts && !document.hidden && !jump.moving && lightboxIndex === null) {
          window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })
        }
      })
    }
    // Wait until the new absolute card positions are in the DOM.
    void tick().then(() => { viewer.alignReturn(); alignPoint() })
    return layout
  }

  export function capturePosition(): GridPosition {
    // Back/Forward can leave a visit before its first layout frame. The
    // temporary top-of-page scroll offset does not belong to this visit.
    if (pendingPosition) return pendingPosition
    return { ...captureGrid(currentLayout(), -masonry.getBoundingClientRect().top, posts, sizes),
      expanded, opened: new Map(opened), recent: viewer.recent.slice(), footprints: footprints.baseline }
  }

  export function prepareTrim(mediaCount: number) {
    if (destroyed || pendingPosition || jump.moving || document.hidden) return false
    const count = catalog.card(mediaCount)
    const saved = lightboxIndex === null ? capturePosition() : undefined
    if (saved && (saved.anchorIndex === undefined || saved.anchorIndex < count)) return false
    if (!viewer.trimPrefix(mediaCount)) return false
    pin = undefined
    hideJumpReturn()
    for (let i = 0; i < mediaCount; i++) opened.delete(media[i].postName)

    const focused = document.activeElement?.closest('[id^="card-"]')
    const focusIndex = focused ? Number(focused.id.slice(5)) - count : -1
    const retained = new Map<number, Dimensions>()
    for (const [i, size] of sizes) if (i >= count) retained.set(i - count, size)
    sizes = retained
    scheduler.cancel()
    viewer.releaseReturn()
    layout = null
    changedFrom = Infinity
    mounted = []
    active = new Map()
    if (saved) {
      const target = { ...saved, sizes, anchorIndex: saved.anchorIndex! - count }
      restoringVisit = false
      pendingPosition = target
      // The listing publishes the shorter array immediately after this hook.
      void tick().then(async () => {
        if (destroyed) return
        await restorePosition(target)
        await tick()
        if (!destroyed && focusIndex >= 0 && document.activeElement === document.body) focusCard(focusIndex)
      })
    }
    return true
  }

  export function cancelPendingViewer() {
    viewer.cancelPending()
  }

  export function isReturning() {
    return viewer.returning || (!!pin && window.scrollY === alignedY)
  }

  async function restorePosition(saved: GridPosition) {
    currentLayout()
    await tick()
    await frame()
    if (destroyed || saved !== pendingPosition) return
    const measured = currentLayout()
    await tick()
    if (destroyed || saved !== pendingPosition) return
    const origin = window.scrollY + masonry.getBoundingClientRect().top
    window.scrollTo(0, restoredTop(saved, measured, posts, origin, innerHeight))
    pendingPosition = undefined
    refreshActive()
    scheduleMaintain()
  }

  function maintain(paging: boolean) {
    const fromGesture = retryGesture
    retryGesture = false
    if (destroyed || jump.moving || document.hidden || lightboxIndex !== null) return
    const remaining = refreshActive()
    if (!paging) return
    const vh = window.innerHeight || 1
    if (!jump.paused && needsPage(remaining, vh, posts.length, !!layout && isCompact(layout))) {
      if (canLoadPage(phase, busy, 'auto')) onneedmore('auto')
      else if (fromGesture && canLoadPage(phase, busy, 'gesture') && retries.take('gesture', performance.now())) {
        onneedmore('gesture')
      }
    }
    jump.syncEnd(remaining !== null && remaining <= vh + 1 && window.scrollY > 0)
  }

  function sameActivity(a: Map<number, number>, b: Map<number, number>) {
    if (a.size !== b.size) return false
    for (const [index, level] of a) if (b.get(index) !== level) return false
    return true
  }

  const syncPrimes = createPrimeWindow()

  // Return the same geometry used to plan the window for the paging check.
  function refreshActive(index = lightboxIndex, revealing = revealingGrid, returning = viewer.returningTo): number | null {
    if (destroyed || pendingPosition) return null
    if (document.hidden || (index !== null && !revealing)) {
      if (active.size) active = new Map()
      syncPrimes([])
      return null
    }
    const measured = currentLayout()
    if (!measured) return null
    const vh = window.innerHeight || 1
    const origin = masonry.getBoundingClientRect().top
    const top = -origin
    const restoring = index !== null || returning !== null
    const target = returning !== null ? measured.byIndex[returning] : undefined
    const focus = target ? (target.top + target.bottom - vh) / 2 :
      leapFocus !== null ? top + leapFocus - window.scrollY : null
    const element = document.activeElement
    const focused = element?.closest('[id^="card-"]')
    const pinned = focused ? Number(focused.id.slice(5)) : undefined
    const next = mountedCards(measured, top, vh, focus, pinned)
    if (mounted.length !== next.length || next.some((card, i) => mounted[i] !== card)) {
      if (focused && element instanceof HTMLElement) {
        void preserveCardFocus(element, mountedWidth !== measured.container)
      }
      mountedWidth = measured.container
      columnWidth = measured.width
      mounted = next
    }
    targetWidth = Math.ceil((measured.columns.length === 1 ? innerWidth : measured.width) * devicePixelRatio)
    const limited = restoring || jump.moving
    const plan = planPictures(measured, posts, top, vh, focus, limited, limited ? 0 : scheduler.forecast, targetWidth)
    if (!sameActivity(active, plan.active)) active = plan.active
    syncPrimes(plan.primes)
    return measured.height + origin
  }

  // Window planning reads and replaces mounted cards and image priorities.
  // Track the viewer transition only, not the output of the current plan.
  $effect(() => {
    const index = lightboxIndex, revealing = revealingGrid, returning = viewer.returningTo
    untrack(() => refreshActive(index, revealing, returning))
  })

  async function onVisibilityChange() {
    visible = !document.hidden
    if (!visible) {
      pin = undefined
      hideJumpReturn()
      jump.cancel()
      scheduler.cancel()
      retryGesture = false
    }
    refreshActive()
    if (visible) { scheduleMaintain(); return }
    await tick()
    if (document.hidden) { clearIdlePhotos(); clearRecent() }
  }

  function hideJumpReturn() {
    withdrawJump?.()
    withdrawJump = undefined
  }

  $effect.pre(() => {
    if (feed.mode !== 'idle') untrack(hideJumpReturn)
    if (feed.modal) {
      bottomPosts = undefined
      pin = undefined
      jump.cancel()
    }
  })

  function offerJumpReturn(edge: 'start' | 'end', point: ReadingPoint | undefined, y: number) {
    const toast = currentToast()
    if (feed.mode !== 'idle' || (toast && !toast.guide) || y === window.scrollY) return
    const message = toast?.message ?? (edge === 'start' ? '已回到顶部' : '已到当前底部')
    withdrawJump = showToast(message, { label: '返回原位', run() {
      if (destroyed || feed.mode !== 'idle' || (point && posts[point.index]?.id !== point.id)) return
      resetMotion()
      bottomPosts = undefined
      pin = point
      if (point) alignPoint()
      else window.scrollTo({ top: y, behavior: 'instant' })
      refreshActive()
      scheduleMaintain()
    } }, 4500)
  }

  async function onJump(dir: JumpDir) {
    if (pendingPosition || document.hidden || !posts.length || jump.moving || feed.mode === 'viewer' || feed.modal) return
    viewer.cancelPending()
    viewer.releaseReturn()
    hideJumpReturn()
    pin = undefined
    bottomPosts = undefined
    const local = posts
    const target = jumpTarget(dir, document.documentElement.scrollHeight - innerHeight - window.scrollY)
    const point = capturePoint()
    const y = window.scrollY
    const result = await jump.run(target, busy !== null)
    if (destroyed) return
    if (target === 'wait') {
      if (result === 'short' && phase !== 'ended') {
        showToast(phase === 'failed' ? '加载失败，继续滑动重试' : '已到当前底部，继续滑动加载更多')
      }
      return
    }
    leapFocus = null
    if (result === 'end' && posts === local) bottomPosts = local
    if (result === 'start' || result === 'end') offerJumpReturn(result, point, y)
    refreshActive()
    scheduleMaintain()
  }

  function handleCardLoad(i: number, size: { url: string; width: number; height: number }) {
    const post = posts[i]
    if (!post || destroyed) return
    oncover({ rank: offset + catalog.first(i), url: size.url })
    const { width, height } = size
    if ((!post.width || !post.height) && !sizes.has(i) && width > 0 && height > 0) {
      sizes.set(i, { width, height })
      changedFrom = Math.min(changedFrom, i)
      scheduleMaintain()
    } else {
      scheduleMaintain('pictures')
    }
  }

  onMount(() => {
    const observer = new ResizeObserver(() => {
      if (layout?.container !== masonry.clientWidth) onResize()
    })
    observer.observe(masonry)
    const unbind = feed.jump.bind(onJump, jump)
    if (pendingPosition) void restorePosition(pendingPosition)
    else scheduleMaintain()
    return () => {
      unbind()
      observer.disconnect()
    }
  })

  onDestroy(() => {
    destroyed = true
    hideJumpReturn()
    scheduler.cancel()
    jump.cancel()
    clearRecent()
    syncPrimes([])
  })
</script>

<svelte:document onvisibilitychange={onVisibilityChange} />
<svelte:window
  onscroll={onScroll}
  onresize={onResize}
  onpointerdown={onPointerDown}
  onkeydown={onNavigationKey}
  onwheel={onWheelGesture}
  ontouchstart={onTouchStart}
  ontouchmove={onTouchMove}
/>

<div class="masonry media-surface" use:guardMediaTouch aria-busy={!!viewer.openingInput} bind:this={masonry} onfocusin={() => refreshActive()} style:height={gridHeight + 'px'}>
  {#each mounted as cell (cell.index)}
    {@const i = cell.index}
    {@const post = posts[i]}
    {@const height = cell.bottom - cell.top}
    {#if post}
      <div id="card-{i}" data-returned={viewer.highlighted === post.id ? '' : undefined}
        style:width={columnWidth + 'px'} style:height={height + 'px'}
        style:--card-left={cell.column * (columnWidth + GAP) + 'px'} style:top={cell.top + 'px'}>
        <Card
          mediaId={post.id}
          watch={footprints.watch}
          mark={footprintMark(catalog, i, footprints.prior, footprints.inverse)}
          onmeasure={size => handleCardLoad(i, size)}
          onview={() => openCard(i)}
          gallerySize={catalog.gallerySize(i)}
          resumeAt={resumeAt(i)}
          url={post.fullUrl ?? post.url}
          embedUrl={post.embedUrl ?? ''}
          title={post.title}
          isEmbed={!!post.embedUrl}
          priority={active.get(i) ?? 0}
          rank={offset + catalog.first(i)}
          {targetWidth}
          panorama={height <= MIN_CARD_HEIGHT}
        />
      </div>
    {/if}
  {/each}
</div>

{#if viewer.openingMessage}
  <div class="opening rm-notice rm-glass">
    <span role="status">{viewer.openingMessage}</span>
    <button type="button" class="rm-glass-action" aria-label="取消打开" onclick={viewer.cancelPending}>取消</button>
  </div>
{/if}

{#if Lightbox && lightboxIndex !== null}
  <Lightbox
    bind:this={lightbox}
    clipboard={viewer.clipboard}
    tools={viewer.tools}
    visit={viewer.visit}
    audio={viewer.audio}
    {catalog}
    opened={positions}
    recent={viewer.recent}
    seen={footprints.prior}
    inverse={footprints.inverse}
    onshown={footprints.record}
    offset={postOffset}
    currentIndex={lightboxIndex}
    onindexchange={viewer.change}
    {phase}
    {busy}
    onclose={viewer.close}
    onedge={retryFromLightbox}
  />
{/if}

<style>
  .opening {
    position: fixed;
    z-index: 10;
    top: 50%;
    left: 50%;
    transform: translate(-50%, -50%);
    width: max-content;
    max-width: 95vw;
    box-sizing: border-box;
    padding: 0 0.35rem 0 1rem;
    pointer-events: none;
  }
  .opening button { pointer-events: auto; flex: none; border-radius: 999px; }
  .masonry { position: relative; overflow-anchor: none; }
  /* Clamp stale positions during resize. Clipping the whole grid makes
     Chromium lose pointer hits near the end of very tall feeds. */
  .masonry > div {
    position: absolute;
    left: min(100%, var(--card-left));
    max-width: max(0px, 100% - var(--card-left));
  }
  .masonry > div[data-returned]::after {
    content: '';
    position: absolute;
    inset: 0;
    z-index: 1;
    pointer-events: none;
    border-radius: var(--radius-s);
    box-shadow: inset 0 0 0 3px var(--accent-color), inset 0 0 0 4px rgb(0 0 0 / 30%);
  }
  @media (prefers-reduced-motion: no-preference) {
    .masonry > div[data-returned]::after { animation: cardRingFlash 0.9s ease-out forwards; }
  }
  @keyframes cardRingFlash {
    0%, 35% { opacity: 1; }
    100% { opacity: 0; }
  }
</style>
