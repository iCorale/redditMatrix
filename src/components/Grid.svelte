<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
  import { feedControls } from '@store/feed.svelte'
  import { createJump, jumpTarget, type JumpDir } from '@store/jump'
  import { canLoadPage, nearViewerEnd, needsPage, type PageIntent, type PagePhase, type RequestKind } from '@utils/feed/paging'
  import Card from '@components/Card.svelte'

  import type { Post } from '@utils/feed/model'
  import { showToast } from '@store/toast'
  import { createViewerSession, type Viewer } from '@utils/viewer/session.svelte'
  import { preserveCardFocus } from '@utils/feed/return'
  import { captureGrid, restoredTop, type GridPosition } from '@utils/feed/position'
  import { buildLayout, reflowLayout, mountedCards, GAP, MIN_CARD_HEIGHT, type Dimensions, type Layout, type Placement } from '@utils/photo/window'
  import { createRetryGate } from '@utils/feed/retry'
  import { planPictures } from '@utils/feed/visibility'
  import { frame, moveGrid } from '@utils/feed/landing'
  import { clearRecent } from '@utils/photo/browser'
  import { clearIdlePhotos, createPrimeWindow } from '@utils/photo/photos'

  interface Props {
    posts: Post[]
    position?: GridPosition
    phase: PagePhase
    busy: RequestKind
    onneedmore: (intent: Exclude<PageIntent, 'refresh'>) => void
    oncover: (cover: { rank: number; url: string }) => void
  }

  let { posts, position, phase, busy, onneedmore, oncover }: Props = $props()
  // The parent keys a fresh grid for every restored entry or new feed.
  const initialPosition = untrack(() => position)
  let masonry: HTMLDivElement

  const feed = feedControls()
  const jump = createJump((distance, signal) => {
    resetMotion()
    return moveGrid(masonry, distance, signal, currentLayout, target => {
      leapFocus = target
      refreshActive()
    })
  })

  const sizes = new Map<number, Dimensions>(initialPosition?.sizes)
  let mounted = $state.raw<Placement[]>([])
  let gridHeight = $state(0)
  let columnWidth = $state(0)
  let mountedWidth = 0
  let restoringPosition = !!initialPosition
  let active = $state.raw(new Map<number, number>())
  let targetWidth = $state(0)
  let layout: Layout | null = null
  let destroyed = false
  let sawFetch = false
  let pendingFrame: number | undefined
  let checkPaging = false
  let leapFocus: number | null = null
  let changedFrom = Infinity
  let retryGesture = false

  const retries = createRetryGate()

  const viewer = createViewerSession({
    get posts() { return posts },
    get phase() { return phase },
    get top() { return -masonry.getBoundingClientRect().top },
    layout: currentLayout,
    refresh: refreshActive,
    schedule: scheduleMaintain,
    cancelJump: jump.cancel,
    resetMotion
  })
  const Lightbox = $derived(viewer.component)
  let lightbox = $state.raw<ReturnType<Viewer>>()
  const revealingGrid = $derived(!viewer.active || !!lightbox?.isRevealingGrid())
  const lightboxIndex = $derived(viewer.index)

  $effect(() => {
    if (nearViewerEnd(lightboxIndex, posts.length) && canLoadPage(phase, busy, 'auto')) {
      untrack(() => onneedmore('auto'))
    }
  })

  function retryFromLightbox() {
    if (canLoadPage(phase, busy, 'edge') && retries.take('edge', performance.now())) {
      onneedmore('edge')
    }
  }

  $effect(() => {
    if (posts.length) scheduleMaintain()

    if (busy) sawFetch = true
    else if (sawFetch) {
      sawFetch = false
      retryGesture = false
      retries.finish()
      jump.finishRequest()
      scheduleMaintain()
    }
  })

  function onWheelGesture(event: WheelEvent) {
    retries.wheel(event.timeStamp)
    releaseRetry()
  }

  // A layout change can clamp scrollY after a jump. Only input from the
  // reader resumes automatic paging, never a scroll or resize notification.
  function resumeAfterJump() {
    if (!jump.paused || jump.moving || lightboxIndex !== null || feed.mode === 'search') return
    jump.resume()
    scheduleMaintain()
  }

  function onNavigationKey(event: KeyboardEvent) {
    viewer.anchor.release()
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.target instanceof Element && event.target.closest('input, textarea, [contenteditable]')) return
    if (event.key === 'Escape') viewer.cancelPending()
    if (event.key === ' ' && event.target instanceof Element && event.target.closest('button, [role="button"]')) return
    if (event.key === 'Tab' && event.target instanceof Element && masonry.contains(event.target)) resumeAfterJump()
    if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].includes(event.key)) resumeAfterJump()
  }

  function onPointerDown(event: PointerEvent) {
    viewer.anchor.release()
    // A scrollbar drag or middle-button autoscroll is also explicit input.
    if (event.button === 1 || event.clientX >= document.documentElement.clientWidth) resumeAfterJump()
  }

  function releaseRetry() {
    viewer.anchor.release()
    if (jump.moving || lightboxIndex !== null || feed.mode === 'search') return
    resumeAfterJump()
    if (phase === 'ready' || !canLoadPage(phase, busy, 'gesture')) return
    retryGesture = true
    scheduleMaintain()
  }

  // Image loads can change the pixel budget without changing the grid.
  // Merge them with scroll/resize, but never promote them to a paging signal.
  function scheduleMaintain(work: 'grid' | 'pictures' = 'grid') {
    if (destroyed || restoringPosition || jump.moving) return
    if (work === 'grid') checkPaging = true
    if (pendingFrame !== undefined) return
    pendingFrame = requestAnimationFrame(() => {
      pendingFrame = undefined
      const paging = checkPaging
      checkPaging = false
      maintain(paging)
    })
  }

  function invalidateLayout() {
    layout = null
    scheduleMaintain()
  }

  let previousY = 0, previousTime = -Infinity
  let forecast = 0
  let settle: ReturnType<typeof setTimeout>
  function resetMotion() {
    clearTimeout(settle)
    forecast = 0
    previousTime = -Infinity
  }

  function onScroll() {
    if (jump.moving || lightboxIndex !== null) return
    const now = performance.now()
    const y = window.scrollY
    const dt = now - previousTime
    const velocity = dt > 0 && dt < 100 ? (y - previousY) / dt : 0
    previousY = y
    previousTime = now
    // Only fast gestures warrant moving work ahead of the normal ready window.
    const limit = innerHeight * 3.5
    forecast = Math.abs(velocity) > innerHeight / 250 ? Math.max(-limit, Math.min(limit, velocity * 200)) : 0
    clearTimeout(settle)
    settle = setTimeout(() => {
      resetMotion()
      scheduleMaintain('pictures')
    }, 100)
    scheduleMaintain()
  }

  function currentLayout() {
    if (!masonry || destroyed || !posts.length) return null
    const width = masonry.clientWidth
    if (!width) return null
    if (!layout || layout.container !== width) {
      layout = buildLayout(posts, width, sizes)
    } else {
      // Keep the landing coordinates fixed until the jump settles.
      if (jump.moving || (layout.byIndex.length === posts.length && changedFrom === Infinity)) return layout
      reflowLayout(layout, posts, sizes, changedFrom)
    }
    changedFrom = Infinity
    gridHeight = layout.height
    // Wait until the new absolute card positions are in the DOM.
    void tick().then(viewer.anchor.align)
    return layout
  }

  export function capturePosition(): GridPosition {
    // Back/Forward can leave a visit before its first layout frame. The
    // temporary top-of-page scroll offset does not belong to this visit.
    if (restoringPosition && initialPosition) return initialPosition
    return captureGrid(currentLayout(), -masonry.getBoundingClientRect().top, posts, sizes)
  }

  export function cancelPendingViewer() {
    viewer.cancelPending()
  }

  async function restorePosition(saved: GridPosition) {
    const measured = currentLayout()
    await tick()
    await frame()
    if (destroyed) return
    const origin = window.scrollY + masonry.getBoundingClientRect().top
    window.scrollTo(0, restoredTop(saved, measured, posts, origin))
    restoringPosition = false
    refreshActive()
    scheduleMaintain()
  }

  function gridBottom() {
    const measured = currentLayout()
    return measured ? measured.height + masonry.getBoundingClientRect().top : null
  }

  function maintain(paging: boolean) {
    const fromGesture = retryGesture
    retryGesture = false
    if (destroyed || jump.moving || document.hidden || lightboxIndex !== null) return
    const remaining = refreshActive()
    if (!paging) return
    const vh = window.innerHeight || 1
    if (!jump.paused && needsPage(remaining, vh, posts.length)) {
      if (canLoadPage(phase, busy, 'auto')) onneedmore('auto')
      else if (fromGesture && canLoadPage(phase, busy, 'gesture') && retries.take('gesture', performance.now())) {
        onneedmore('gesture')
      }
    }
    if (remaining !== null && remaining > 2 * vh) jump.leaveEnd()
  }

  function sameActivity(a: Map<number, number>, b: Map<number, number>) {
    if (a.size !== b.size) return false
    for (const [index, level] of a) if (b.get(index) !== level) return false
    return true
  }

  const syncPrimes = createPrimeWindow()

  // Return the same geometry used to plan the window for the paging check.
  function refreshActive(index = lightboxIndex, revealing = revealingGrid, returning = viewer.returningTo): number | null {
    if (destroyed || restoringPosition) return null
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
    const plan = planPictures(measured, posts, top, vh, focus, restoring, restoring || jump.moving ? 0 : forecast, targetWidth)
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
    refreshActive()
    if (!document.hidden) { invalidateLayout(); return }
    await tick()
    if (document.hidden) { clearIdlePhotos(); clearRecent() }
  }

  async function onJump(dir: JumpDir) {
    if (!posts.length || jump.moving || feed.mode === 'viewer' || feed.mode === 'search') return
    viewer.cancelPending()
    viewer.anchor.release()
    const target = jumpTarget(dir, gridBottom(), innerHeight, phase === 'ended')
    const result = await jump.run(target, busy !== null)
    if (destroyed) return
    if (target === 'wait') {
      if (result === 'short') showToast(phase === 'failed' ? '加载失败，继续滑动重试' : '可跳过的图片不足，继续滑动浏览')
      return
    }
    leapFocus = null
    if (result === 'end') showToast('已经到底了')
    refreshActive()
    scheduleMaintain()
  }

  function handleCardLoad(i: number, size: { url: string; width: number; height: number }) {
    const post = posts[i]
    if (!post || destroyed) return
    oncover({ rank: i, url: size.url })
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
      if (layout?.container !== masonry.clientWidth) invalidateLayout()
    })
    observer.observe(masonry)
    const unbind = feed.bindFeedJump(onJump, jump.status)
    if (initialPosition) void restorePosition(initialPosition)
    else scheduleMaintain()
    return () => {
      unbind()
      observer.disconnect()
    }
  })

  onDestroy(() => {
    destroyed = true
    if (pendingFrame !== undefined) cancelAnimationFrame(pendingFrame)
    viewer.anchor.release()
    jump.cancel()
    resetMotion()
    clearRecent()
    syncPrimes([])
  })
</script>

<svelte:document onvisibilitychange={onVisibilityChange} />
<svelte:window
  onscroll={onScroll}
  onresize={invalidateLayout}
  onpointerdown={onPointerDown}
  onkeydown={onNavigationKey}
  onwheel={onWheelGesture}
  ontouchstart={retries.touch}
  ontouchmove={releaseRetry}
/>

<div class="masonry" aria-busy={viewer.opening} bind:this={masonry} onfocusin={() => refreshActive()} style:height={gridHeight + 'px'}>
  {#each mounted as cell (cell.index)}
    {@const i = cell.index}
    {@const post = posts[i]}
    {@const height = cell.bottom - cell.top}
    {#if post}
      <div id="card-{i}" style:width={columnWidth + 'px'} style:height={height + 'px'}
        style:left={cell.column * (columnWidth + GAP) + 'px'} style:top={cell.top + 'px'}>
        <Card
          onmeasure={size => handleCardLoad(i, size)}
          onview={() => viewer.open(i)}
          url={post.fullUrl ?? post.url}
          embedUrl={post.embedUrl ?? ''}
          title={post.title}
          isEmbed={!!post.embedUrl}
          priority={active.get(i) ?? 0}
          postId={post.id}
          rank={i}
          {targetWidth}
          panorama={height <= MIN_CARD_HEIGHT}
        />
      </div>
    {/if}
  {/each}
</div>

{#if viewer.opening}
  <div class="opening" role="status">正在打开图片…</div>
{/if}

{#if Lightbox && lightboxIndex !== null}
  <Lightbox
    bind:this={lightbox}
    {posts}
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
    padding: 0.5rem 1rem;
    border-radius: var(--radius-s);
    background: var(--surface-3);
    pointer-events: none;
    animation: showOpening 0s 180ms backwards;
  }
  @keyframes showOpening { from { opacity: 0; } }
  /* During a resize the previous column positions can last until the next frame. */
  .masonry { position: relative; overflow-anchor: none; overflow-x: clip; }
  .masonry > div { position: absolute; }
  @keyframes -global-cardRingFlash {
    0%   { box-shadow: inset 0 0 0 0 transparent; }
    15%  { box-shadow: inset 0 0 0 3px var(--accent-color); }
    70%  { box-shadow: inset 0 0 0 3px color-mix(in srgb, var(--accent-color) 50%, transparent); }
    100% { box-shadow: inset 0 0 0 3px transparent; }
  }
</style>
