<script lang="ts">
  // components
  import '@appnest/masonry-layout'
  import Card from '@components/Card.svelte'
  import Lightbox from '@components/Lightbox.svelte'

  // props/stores
  import type { Post } from '@utils/api'
  import { mode } from '@store/app'
  import { showToast } from '@store/toast'
  import { reducedMotion } from '@utils/motion'
  import type { GridPosition } from '@store/feedHistory'
  import { cardsBetween, estimatePixels, measureLayout, planWindow, type Candidate, type Layout, type Placement } from '@utils/photo/window'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { clearRecent } from '@utils/photo/browser'
  import { ACTIVE_PIXELS, clearIdlePhotos, photoPixels, primePhoto, releasePrime } from '@utils/photo/photos'
  export let posts: Post[]
  export let position: GridPosition | undefined = undefined
  export let failed = false
  export let repeated = false
  export let refreshing = false
  /** Parent has confirmed the Reddit listing will not return more posts. */
  export let done = false
  /** Parent listing request is in flight. */
  export let fetching = false
  import type { MasonryLayout } from '@appnest/masonry-layout'
  let masonry: MasonryLayout

  import { createEventDispatcher, onDestroy, onMount, tick } from 'svelte'
  import { bindFeedJump, setFeedLeaping, setFeedPhase, type JumpDir } from '@store/feed'
  const dispatch = createEventDispatcher()

  const LEAP_SCREENS = 6
  const AHEAD_SCREENS = 8
  const SMALL_ORIGINAL_PIXELS = 4_000_000
  // Screen-sized pictures stay decoded across a few screens, so a flick lands on them.
  const SHOW_ABOVE = 1
  const SHOW_BELOW = 3
  const PRIME_BELOW = 5

  let shown = position?.shown ?? 0
  let restoringPosition = !!position
  let active = new Map<number, number>()
  let targetWidth = 0
  let layout: Layout | null = null
  let destroyed = false
  let maintainAgain = false
  let landingY: number | null = null
  let returningTo: number | null = null
  let preparingClick = false
  let ended = false
  let pending = false
  let askedForLen = -1
  let sawFetch = false
  let scheduled = false
  let tail: Promise<void> = Promise.resolve()
  let leapFocus: number | null = null
  let leaping = false
  let cancelGlide: (() => void) | undefined
  let layoutAfterLeap = false
  let retryOnScroll = failed || repeated

  // A failed page is retried once per scroll gesture. Trackpad momentum keeps
  // sending wheel events; without this each one would ask Reddit again.
  const GESTURE_GAP = 400
  const RETRY_GAP = 2000
  let gesture = 0
  let wheelAt = -Infinity
  let retriedGesture = -1
  let retriedAt = -Infinity

  let lightboxIndex: number | null = null
  let openedIndex = -1
  let viewVersion = 0
  let feedUrl = location.href
  let restoreId: string | undefined = history.state?.rmLightbox

  // Routify wraps pushState/replaceState for route changes. A lightbox entry
  // belongs to the current URL and must not reload the listing.
  function saveLightbox(id: string) {
    const state = history.state
    if (state?.rmLightbox === id) return
    const write = state?.rmLightbox ? History.prototype.replaceState : History.prototype.pushState
    try {
      write.call(history, { ...state, rmLightbox: id }, '')
      // The grid owns scroll restoration for both viewer and feed entries.
      history.scrollRestoration = 'manual'
    } catch {
      // A browser may throttle history writes. Keep the viewer usable anyway.
    }
  }

  $: if (openedIndex !== -1 && lightboxIndex !== null && posts[lightboxIndex] && history.state?.rmLightbox) {
    saveLightbox(posts[lightboxIndex].id)
  }

  // A rebuilt feed may no longer contain this post. Never fall back to its old index.
  $: if (restoreId && posts.length) {
    const index = posts.findIndex(post => post.id === restoreId)
    restoreId = undefined
    if (index !== -1) void openLightbox(index)
    else dropMissingLightbox()
  }

  $: if (restoreId && !posts.length && (done || failed)) {
    restoreId = undefined
    dropMissingLightbox()
  }

  function dropMissingLightbox() {
    // A viewer entry was pushed on top of the same feed. Consume it like Esc,
    // without fetching extra pages or picking an unrelated image by index.
    if (!history.state?.rmLightbox) return
    showToast('未能恢复上次查看的图片')
    history.back()
  }

  function resetLightbox() {
    cancelGlide?.()
    viewVersion++
    openedIndex = -1
    lightboxIndex = null
    revealingGrid = false
    feedUrl = location.href
    restoreId = undefined
  }

  function onHistoryChange(event: PopStateEvent) {
    // Let Routify handle actual page changes, including jumps over the grid.
    if (location.href !== feedUrl) {
      resetLightbox()
      return
    }
    restoreId = event.state?.rmLightbox
    if (!restoreId && openedIndex !== -1) void closeLightbox()
  }

  const PRELOAD_THRESHOLD = 3
  $: if (lightboxIndex !== null && posts.length && lightboxIndex >= posts.length - PRELOAD_THRESHOLD && !done) {
    ask()
  }

  /** Swiping past the last picture is the user asking again after a failed page. */
  function retryFromLightbox() {
    if (fetching || done || pending || !retryOnScroll) return
    if (performance.now() - retriedAt < RETRY_GAP) return
    retriedAt = performance.now()
    retryOnScroll = false
    askedForLen = -1
    ask()
  }

  $: loadingMore = lightboxIndex !== null && !refreshing && fetching && !done && lightboxIndex === posts.length - 1

  // The page remounts this grid for a new data source or a successful refresh.
  // Appended pages keep all existing card instances and the current viewer.
  $: if (posts) scheduleMaintain()

  $: {
    if (fetching) sawFetch = true
    else if (sawFetch) {
      sawFetch = false
      pending = false
      if (!done && !failed && !repeated && posts.length !== askedForLen) {
        askedForLen = -1
        retryOnScroll = false
      } else if (!done) {
        retryOnScroll = true
        // The gesture still running when the failure lands does not count as asking again.
        retriedGesture = gesture
      }
      if (preparingClick) preparingClick = false
      syncPhase()
      scheduleMaintain()
    }
  }

  function syncPhase() {
    if (typeof window === 'undefined') return
    setFeedPhase(preparingClick ? 'preparing' : ended ? 'ended' : 'idle')
  }

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = tail.then(task, task)
    tail = run.then(
      () => undefined,
      () => undefined
    )
    return run
  }

  function onWheelGesture(event: WheelEvent) {
    if (event.timeStamp - wheelAt > GESTURE_GAP) gesture++
    wheelAt = event.timeStamp
    releaseRetry()
  }

  function onTouchGesture() {
    gesture++
  }

  function releaseRetry() {
    if (leaping || lightboxIndex !== null || $mode === 'search') return
    if (landingY !== null) {
      landingY = null
      scheduleMaintain()
    }
    if (!retryOnScroll) return
    if (gesture === retriedGesture) return
    if (performance.now() - retriedAt < RETRY_GAP) return
    retriedGesture = gesture
    retriedAt = performance.now()
    retryOnScroll = false
    askedForLen = -1
    scheduleMaintain()
  }

  // Coalesce layout work, but let the viewport move immediately while an
  // earlier batch is still being placed.
  function scheduleMaintain() {
    if (destroyed || restoringPosition || leaping || typeof window === 'undefined') return
    if (scheduled) {
      maintainAgain = true
      return
    }
    scheduled = true
    requestAnimationFrame(() => {
      if (destroyed) return
      maintainAgain = false
      void enqueue(maintain).finally(() => {
        scheduled = false
        if (maintainAgain) scheduleMaintain()
      })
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
    if (leaping || lightboxIndex !== null) return
    const now = performance.now()
    const y = window.scrollY
    if (landingY !== null && Math.abs(y - landingY) > 2) landingY = null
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
      if (!leaping) refreshActive()
    }, 100)
    if (scheduled && layout) refreshActive()
    scheduleMaintain()
  }

  function frame() {
    return new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
  }

  /** Masonry measures children before they have a column width, so lay out twice. */
  async function layoutPass() {
    await tick()
    masonry?.layout()
    await frame()
    await frame()
    layout = null
    // slotchange can reschedule Masonry's first frame. The columns now have
    // widths, so request visible images before filling the rest of the runway.
    if (!active.size || forecast) refreshActive()
    masonry?.layout()
    await frame()
    layout = null
  }

  function currentLayout() {
    if (!masonry || !shown || destroyed) return null
    return layout ??= measureLayout(masonry, shown)
  }

  export function capturePosition(): GridPosition {
    const measured = currentLayout()
    const y = window.scrollY
    if (!measured || !y) return { shown, y }
    const top = -masonry.getBoundingClientRect().top
    const anchor = [...cardsBetween(measured, top, top + innerHeight)]
      .sort((a, b) => Math.abs(a.top - top) - Math.abs(b.top - top))[0]
    return { shown, y, anchor: anchor && posts[anchor.index]?.id, offset: anchor && anchor.top - top }
  }

  async function restorePosition(saved: GridPosition) {
    await layoutPass()
    if (destroyed) return
    const index = posts.findIndex(post => post.id === saved.anchor)
    const card = masonry.children[index]
    const y = card && saved.offset != null
      ? window.scrollY + card.getBoundingClientRect().top - saved.offset
      : saved.y
    window.scrollTo(0, y)
    restoringPosition = false
    refreshActive()
    scheduleMaintain()
  }

  function placedBottom(): number | null {
    const measured = currentLayout()
    return measured ? measured.height + masonry.getBoundingClientRect().top + window.scrollY : null
  }

  async function extendTo(targetBottom: number, limit = posts.length): Promise<number | null> {
    let stalls = 0
    for (let i = 0; i < 40 && !destroyed; i++) {
      if (shown === 0) {
        if (!posts.length || !limit) return null
        shown = Math.min(limit, posts.length, 8)
        await layoutPass()
        continue
      }
      const bottom = placedBottom()
      if (bottom == null) {
        await layoutPass()
        if (++stalls > 4) return placedBottom()
        continue
      }
      stalls = 0
      if (bottom >= targetBottom - 1) return bottom
      if (shown >= posts.length || shown >= limit) return bottom
      shown = Math.min(limit, posts.length, shown + 8)
      await layoutPass()
    }
    return placedBottom()
  }

  function ask() {
    if (destroyed || done || fetching || pending || retryOnScroll) return
    if (askedForLen === posts.length) return
    askedForLen = posts.length
    pending = true
    dispatch('needMore')
  }

  async function maintain() {
    if (destroyed || leaping || document.hidden || lightboxIndex !== null) return
    const vh = window.innerHeight || 1
    if (posts.length === 0) {
      if (!done) ask()
      refreshActive()
      return
    }
    const target = window.scrollY + vh * AHEAD_SCREENS
    const bottom = await extendTo(target)
    if (bottom != null && bottom < target && shown >= posts.length && landingY === null && lightboxIndex === null) ask()
    if (ended) {
      const gap = (bottom ?? 0) - window.scrollY - vh
      if (gap > vh) {
        ended = false
        syncPhase()
      }
    }
    refreshActive()
  }

  function sameActivity(a: Map<number, number>, b: Map<number, number>) {
    if (a.size !== b.size) return false
    for (const [index, level] of a) if (b.get(index) !== level) return false
    return true
  }

  let revealingGrid = false
  let primed: string[] = []

  function syncPrimes(urls: string[]) {
    if (urls.length === primed.length && urls.every((url, i) => url === primed[i])) return
    const keep = new Set(urls)
    for (const url of primed) if (!keep.has(url)) releasePrime(url)
    // Insert the nearest last so the idle cache drops the far files first.
    for (let i = urls.length - 1; i >= 0; i--) primePhoto(urls[i], i)
    primed = urls
  }

  function refreshActive(index = lightboxIndex, revealing = revealingGrid, returning = returningTo) {
    if (destroyed || restoringPosition) return
    if (document.hidden || (index !== null && !revealing && openedIndex !== -1)) {
      if (active.size) active = new Map()
      syncPrimes([])
      return
    }
    const measured = currentLayout()
    if (!measured) return
    const vh = window.innerHeight || 1
    const origin = masonry.getBoundingClientRect().top
    const top = -origin
    const restoring = index !== null || returning !== null
    const target = returning !== null ? document.getElementById(`card-${returning}`) : null
    const rect = target?.getBoundingClientRect()
    const focus = rect ? top + rect.top + (rect.height - vh) / 2 :
      leapFocus !== null ? top + leapFocus - window.scrollY : null
    const motion = restoring || leaping ? 0 : forecast
    const above = restoring ? 0 : motion < 0 ? SHOW_BELOW : SHOW_ABOVE
    const below = restoring ? 0 : motion < 0 ? SHOW_ABOVE : SHOW_BELOW
    const start = top - vh * (motion < 0 ? PRIME_BELOW : above)
    const end = top + vh * (1 + (restoring || motion < 0 ? below : PRIME_BELOW))
    // Include the outer gutter on single-column screens so opening a full-width
    // lightbox doesn't trigger an original decode for six extra CSS pixels.
    targetWidth = Math.ceil((measured.columns.length === 1 ? innerWidth : measured.width) * devicePixelRatio)

    const candidates: Candidate[] = []
    function consider({ index: i, top: y, bottom }: Placement) {
      const post = posts[i]
      if (!post) return
      const distance = Math.max(0, y - top - vh, top - bottom)
      const visible = y < top + vh && bottom > top
      const landing = focus !== null && y < focus + vh && bottom > focus
      const predicted = motion !== 0 && y < top + motion + vh && bottom > top + motion
      const near = bottom > top - above * vh && y < top + (1 + below) * vh
      let priority = 0
      if (landing) priority = PHOTO_PRIORITY.landing
      else if (visible) priority = PHOTO_PRIORITY.visible
      else if (predicted) priority = PHOTO_PRIORITY.predicted
      else if (near) priority = 0.9 - Math.floor(distance / vh) * 0.1
      const url = post.embedUrl ? '' : post.fullUrl ?? post.url
      const pixels = photoPixels(url) ?? estimatePixels(post.width ?? 0, post.height ?? 0, targetWidth)
      candidates.push({ index: i, url, pixels, distance, priority })
    }
    for (const card of cardsBetween(measured, start, end)) consider(card)
    if (focus !== null) {
      for (const card of cardsBetween(measured, focus, focus + vh)) {
        if (card.bottom <= start || card.top >= end) consider(card)
      }
    }
    const plan = planWindow(candidates, ACTIVE_PIXELS)
    if (!sameActivity(active, plan.active)) active = plan.active
    syncPrimes(plan.primes)
  }

  $: refreshActive(lightboxIndex, revealingGrid, returningTo)

  async function onVisibilityChange() {
    refreshActive()
    if (!document.hidden) { invalidateLayout(); return }
    await tick()
    if (document.hidden) { clearIdlePhotos(); clearRecent() }
  }

  function visualOffset(el: HTMLElement) {
    const raw = getComputedStyle(el).transform
    if (!raw || raw === 'none') return 0
    return new DOMMatrix(raw).m42
  }

  /**
   * Move the grid on the compositor, then commit that position with one scroll.
   * Per-frame scrollTo runs on the main thread and drops frames once images are heavy.
   */
  function glide(to: number) {
    const from = window.scrollY
    const delta = to - from
    const el = masonry
    if (!el || Math.abs(delta) < 2 || reducedMotion()) {
      window.scrollTo(0, to)
      return Promise.resolve()
    }
    const screens = Math.abs(delta) / (window.innerHeight || 1)
    const duration = Math.min(1100, Math.max(360, screens * 180))
    const started = performance.now()
    el.style.willChange = 'transform'
    const anim = el.animate(
      [
        { transform: 'translate3d(0, 0, 0)' },
        { transform: `translate3d(0, ${-delta}px, 0)` }
      ],
      { duration, easing: 'linear', fill: 'forwards' }
    )
    return new Promise<void>((resolve) => {
      let settled = false
      const commit = (y?: number) => {
        if (settled) return
        settled = true
        cancelGlide = undefined
        window.removeEventListener('touchstart', onStop)
        window.removeEventListener('wheel', onWheel)
        const clamped = y === undefined ? undefined : Math.max(0, y)
        if (clamped !== undefined) el.style.transform = `translate3d(0, ${from - clamped}px, 0)`
        anim.cancel()
        if (clamped !== undefined) window.scrollTo(0, clamped)
        el.style.transform = ''
        el.style.willChange = ''
        resolve()
      }
      cancelGlide = () => commit()
      const onStop = () => commit(from - visualOffset(el))
      const onWheel = (e: WheelEvent) => {
        e.preventDefault()
        if (performance.now() - started < 90) return
        onStop()
      }
      anim.onfinish = () => commit(to)
      window.addEventListener('touchstart', onStop, { passive: true })
      window.addEventListener('wheel', onWheel, { passive: false })
    })
  }

  async function runLeap(targetFor: (y: number) => number) {
    const version = viewVersion
    const root = document.documentElement
    const prevAnchor = root.style.overflowAnchor
    root.style.overflowAnchor = 'none'
    resetMotion()
    leaping = true
    leapFocus = targetFor(window.scrollY)
    setFeedLeaping(true)
    if (masonry) masonry.style.willChange = 'transform'
    try {
      refreshActive()
      await tick()
      await frame()
      if (destroyed || version !== viewVersion || !masonry) return
      const target = targetFor(window.scrollY)
      if (target !== leapFocus) {
        leapFocus = target
        refreshActive()
        await tick()
      }
      const measured = currentLayout()
      const top = -masonry.getBoundingClientRect().top
      const destination = top + target - window.scrollY
      const path = measured && [...cardsBetween(measured, Math.min(top, destination), Math.max(top, destination) + innerHeight)]
      // A compositor animation cannot fill in cards that have no mounted image.
      if (path?.every(card => cardReady(card.index))) await glide(target)
      else {
        const start = window.scrollY
        await waitForScreen(destination, 200)
        if (version !== viewVersion || window.scrollY !== start) return
        window.scrollTo(0, target)
      }
      if (version === viewVersion) landingY = window.scrollY
    } finally {
      leaping = false
      leapFocus = null
      setFeedLeaping(false)
      await tick()
      if (layoutAfterLeap) {
        layoutAfterLeap = false
        masonry?.layout()
        await frame()
      }
      refreshActive()
      if (masonry) masonry.style.willChange = ''
      root.style.overflowAnchor = prevAnchor
    }
  }

  async function prepareLeap(dir: JumpDir, available: number, version: number): Promise<'jumped' | 'end' | 'wait'> {
    if (version !== viewVersion) return 'wait'
    const vh = window.innerHeight || 1
    const y = window.scrollY
    if (dir === 'up') {
      await runLeap((at) => Math.max(0, at - vh * LEAP_SCREENS))
      return 'jumped'
    }
    const bottom = await extendTo(y + vh * AHEAD_SCREENS, available)
    if (version !== viewVersion || posts.length !== available) return 'wait'
    if (bottom == null || bottom < y + vh * (LEAP_SCREENS + 1)) {
      if (!done) return 'wait'
      await runLeap(() => Math.max(0, document.documentElement.scrollHeight - window.innerHeight))
      return 'end'
    }
    await runLeap((at) => at + vh * LEAP_SCREENS)
    return 'jumped'
  }

  async function onJump(dir: JumpDir) {
    if (!posts.length || leaping || lightboxIndex !== null || (preparingClick && dir === 'down')) return
    const version = viewVersion
    const available = posts.length
    const result = await enqueue(() => prepareLeap(dir, available, version))
    if (version !== viewVersion) return
    if (result === 'wait') {
      // Only an existing feed request can satisfy this click. Never auto-jump.
      preparingClick = fetching
      if (!fetching) showToast(failed ? '加载失败，继续滑动重试' : '可跳过的图片不足，继续滑动浏览')
      syncPhase()
      return
    }
    ended = result === 'end'
    if (ended) showToast('已经到底了')
    syncPhase()
    scheduleMaintain()
  }

  function cardReady(index: number) {
    return !!document.getElementById(`card-${index}`)?.querySelector('.shown, .image-error')
  }

  async function waitForScreen(top: number, ms: number) {
    const measured = currentLayout()
    if (!measured) return
    const cards = [...cardsBetween(measured, top, top + innerHeight)]
    const deadline = performance.now() + ms
    const version = viewVersion
    while (version === viewVersion && performance.now() < deadline && cards.some(card => !cardReady(card.index))) {
      await frame()
    }
  }

  function handleCardLoad(i: number, e: CustomEvent<{ resized: boolean; url: string; width: number; height: number }>) {
    const post = posts[i]
    if (!post || destroyed) return
    if (e.detail.resized) {
      // Preserve learned aspect ratios across a history round-trip.
      post.width = e.detail.width
      post.height = e.detail.height
    }
    dispatch('cover', { rank: i, url: e.detail.url })
    if (!e.detail.resized) {
      if (!leaping) refreshActive()
      return
    }
    layout = null
    if (leaping) {
      layoutAfterLeap = true
      return
    }
    masonry?.scheduleLayout(500)
    scheduleMaintain()
  }

  type ViewTransitionDoc = Document & {
    startViewTransition?: (update: () => Promise<void>) => { finished: Promise<void> }
  }

  const PHOTO = 'rm-photo'

  function canMorph(index: number, image: HTMLImageElement) {
    const doc = document as ViewTransitionDoc
    if (typeof doc.startViewTransition !== 'function') return false
    if (reducedMotion()) return false
    return !image.hasAttribute('data-region-photo') && image.naturalWidth * image.naturalHeight <= SMALL_ORIGINAL_PIXELS && !posts[index]?.embedUrl
  }

  function cardImage(index: number) {
    const img = document.querySelector(`#card-${index} img`) as HTMLImageElement | null
    return img && img.complete && img.naturalWidth > 0 ? img : null
  }

  /** Resolves when the picture can be drawn, or after `ms` so a slow file never stalls the page. */
  function drawable(img: HTMLImageElement | null, ms = 380) {
    if (!img) return Promise.resolve()
    if (img.complete && img.naturalWidth > 0) {
      return img.decode().catch(() => {})
    }
    return Promise.race([
      new Promise<void>((resolve) => {
        img.addEventListener('load', () => resolve(), { once: true })
        img.addEventListener('error', () => resolve(), { once: true })
      }),
      new Promise<void>((resolve) => setTimeout(resolve, ms))
    ])
  }

  async function openLightbox(index: number) {
    cancelGlide?.()
    const version = ++viewVersion
    saveLightbox(posts[index].id)
    openedIndex = index
    const from = cardImage(index)
    if (!from || !canMorph(index, from)) {
      lightboxIndex = index
      return
    }
    const root = document.documentElement
    from.style.setProperty('view-transition-name', PHOTO)
    root.classList.add('rm-morph')
    let to: HTMLImageElement | null = null
    const vt = (document as ViewTransitionDoc).startViewTransition!(async () => {
      from.style.removeProperty('view-transition-name')
      if (version !== viewVersion) return
      lightboxIndex = index
      await tick()
      to = document.querySelector('img[data-photo]')
      await drawable(to)
      await tick()
      to?.style.setProperty('view-transition-name', PHOTO)
    })
    await vt.finished.catch(() => {})
    ;(to as HTMLImageElement | null)?.style.removeProperty('view-transition-name')
    root.classList.remove('rm-morph')
  }

  /**
   * Morph the open picture back onto its card, bringing the card on screen first.
   * `false` when that cannot be done: the card is not laid out yet, or the picture is not drawn.
   */
  async function morphBack(idx: number, initial: number, version: number) {
    if (idx >= shown) return false
    const card = document.getElementById(`card-${idx}`)
    if (!card || card.slot === '') return false
    const from = document.querySelector('img[data-photo]') as HTMLImageElement | null
    if (!from || !from.complete || !from.classList.contains('fit') || !canMorph(idx, from)) return false
    const root = document.documentElement
    from.style.setProperty('view-transition-name', PHOTO)
    root.classList.add('rm-morph')
    let to: HTMLImageElement | null = null
    // No animation frames run inside the update, so nothing here may wait for one.
    const vt = (document as ViewTransitionDoc).startViewTransition!(async () => {
      if (version !== viewVersion) return
      lightboxIndex = null
      await tick()
      if (version !== viewVersion) return
      focusCard(idx)
      const rect = card.getBoundingClientRect()
      const vh = window.innerHeight || 1
      if (idx !== initial && (rect.top < 0 || rect.bottom > vh)) {
        window.scrollTo({ top: window.scrollY + rect.top + rect.height / 2 - vh / 2, behavior: 'instant' })
      }
      returningTo = null
      refreshActive()
      await tick()
      to = document.querySelector(`#card-${idx} img`)
      await drawable(to)
      await tick()
      to?.style.setProperty('view-transition-name', PHOTO)
    })
    await vt.finished.catch(() => {})
    ;(to as HTMLImageElement | null)?.style.removeProperty('view-transition-name')
    root.classList.remove('rm-morph')
    return true
  }

  function easeInOutCubic(t: number) {
    return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2
  }

  const TAKEOVER_EVENTS = ['wheel', 'touchstart', 'pointerdown', 'keydown', 'popstate']

  /** Stops as soon as the user scrolls, touches, or presses a key. */
  function smoothScrollTo(targetY: number, duration = 450, onComplete?: () => void) {
    const startY = window.scrollY
    const diff = targetY - startY
    const t0 = performance.now()
    let stopped = false
    const detach = () => TAKEOVER_EVENTS.forEach((type) => window.removeEventListener(type, stop))
    const stop = () => {
      stopped = true
      detach()
    }
    TAKEOVER_EVENTS.forEach((type) => window.addEventListener(type, stop, { passive: true }))
    const step = (now: number) => {
      if (stopped) return
      const progress = Math.min((now - t0) / duration, 1)
      window.scrollTo(0, startY + diff * easeInOutCubic(progress))
      if (progress < 1) requestAnimationFrame(step)
      else {
        detach()
        onComplete?.()
      }
    }
    requestAnimationFrame(step)
  }

  /**
   * A trackpad keeps sending momentum wheel events after the swipe that closed
   * the lightbox. Swallow them until they stop so they do not scroll the grid
   * away from the card or retry a failed page.
   */
  function holdWheelUntilQuiet() {
    let quiet: ReturnType<typeof setTimeout>
    const release = () => {
      clearTimeout(quiet)
      clearTimeout(cap)
      window.removeEventListener('wheel', swallow, true)
    }
    const swallow = (e: WheelEvent) => {
      e.preventDefault()
      e.stopPropagation()
      clearTimeout(quiet)
      quiet = setTimeout(release, 250)
    }
    quiet = setTimeout(release, 250)
    const cap = setTimeout(release, 2000)
    window.addEventListener('wheel', swallow, { capture: true, passive: false })
  }

  function flashCard(el: HTMLElement) {
    if (!el.isConnected || lightboxIndex !== null) return
    // Keep the ring attached to the card if the user immediately scrolls.
    const ring = document.createElement('div')
    const reduced = reducedMotion()
    ring.style.cssText = [
      'position:absolute',
      'inset:0',
      'pointer-events:none',
      'z-index:1',
      'border-radius:var(--radius-s)',
      reduced ? 'box-shadow:inset 0 0 0 3px var(--accent-color)' : 'animation:cardRingFlash 0.9s ease-out forwards'
    ].join(';')
    el.appendChild(ring)
    setTimeout(() => ring.remove(), reduced ? 600 : 900)
  }

  function focusCard(idx: number) {
    document.querySelector<HTMLElement>(`#card-${idx} .img`)?.focus({ preventScroll: true })
  }

  async function closeLightbox(e?: CustomEvent<{ gesture?: 'wheel' | 'drag' }>) {
    if (openedIndex === -1) return
    // A viewer restored after a reload can precede its card's first layout.
    // In that case there is no previous grid offset to preserve.
    const initial = openedIndex < shown ? openedIndex : -1
    openedIndex = -1
    const version = ++viewVersion
    // Buttons, Esc and gestures consume the same entry as browser Back.
    if (e && history.state?.rmLightbox) history.back()
    if (e?.detail?.gesture === 'wheel') holdWheelUntilQuiet()
    const idx = lightboxIndex
    if (idx === null) return
    resetMotion()
    if (idx >= shown && idx < posts.length) {
      shown = idx + 1
      await layoutPass()
      if (version !== viewVersion) return
    }
    const destination = document.getElementById(`card-${idx}`)?.getBoundingClientRect()
    const moved = idx !== initial && destination && (destination.top < 0 || destination.bottom > innerHeight)
    returningTo = moved ? idx : null
    refreshActive(idx, true, returningTo)
    await tick()
    const offset = moved ? destination.top + (destination.height - innerHeight) / 2 : 0
    await waitForScreen(offset - masonry.getBoundingClientRect().top, 120)
    if (version !== viewVersion) return
    if (e?.detail?.gesture !== 'drag' && (await morphBack(idx, initial, version))) {
      if (version === viewVersion) scheduleMaintain()
      return
    }
    if (version !== viewVersion) return
    lightboxIndex = null
    await tick()
    if (version !== viewVersion) return
    focusCard(idx)
    if (idx === initial) {
      // Unlocking the body restores the exact offset, even on a card taller than the screen.
      scheduleMaintain()
      return
    }
    const tryScroll = (retries: number) => {
      requestAnimationFrame(() => {
        if (version !== viewVersion) return
        const el = document.getElementById(`card-${idx}`)
        if (el && el.getBoundingClientRect().height > 0) {
          const rect = el.getBoundingClientRect()
          const cardCenterY = rect.top + rect.height / 2
          const viewCenterY = window.innerHeight / 2
          const distance = Math.abs(cardCenterY - viewCenterY)
          if (reducedMotion() || distance > window.innerHeight * 2) {
            el.scrollIntoView({ block: 'center', behavior: 'instant' })
            requestAnimationFrame(() => requestAnimationFrame(() => flashCard(el)))
          } else {
            smoothScrollTo(window.scrollY + cardCenterY - viewCenterY, 450, () => flashCard(el))
          }
          returningTo = null
          scheduleMaintain()
        } else if (retries > 0) {
          tryScroll(retries - 1)
        } else {
          returningTo = null
          scheduleMaintain()
        }
      })
    }
    tryScroll(10)
  }

  onMount(() => {
    const sizes = new ResizeObserver(invalidateLayout)
    sizes.observe(masonry)
    const slots = new MutationObserver(invalidateLayout)
    slots.observe(masonry, { subtree: true, attributes: true, attributeFilter: ['slot'] })
    bindFeedJump((dir) => {
      void onJump(dir)
    })
    if (position) void restorePosition(position)
    else scheduleMaintain()
    return () => {
      sizes.disconnect()
      slots.disconnect()
    }
  })

  onDestroy(() => {
    destroyed = true
    viewVersion++
    cancelGlide?.()
    resetMotion()
    clearRecent()
    bindFeedJump(null)
    syncPrimes([])
  })
</script>

<svelte:document on:visibilitychange={onVisibilityChange} />
<svelte:window
  on:popstate={onHistoryChange}
  on:scroll={onScroll}
  on:resize={invalidateLayout}
  on:wheel={onWheelGesture}
  on:touchstart={onTouchGesture}
  on:touchmove|passive={releaseRetry}
/>

<masonry-layout bind:this={masonry} maxcolwidth="720" gap="3">
  {#each posts.slice(0, shown) as post, i (post.id)}
    <div id="card-{i}">
      <Card
        on:load={(e) => handleCardLoad(i, e)}
        on:view={() => openLightbox(i)}
        url={post.fullUrl ?? post.url}
        embedUrl={post.embedUrl ?? ''}
        title={post.title}
        isEmbed={!!post.embedUrl}
        priority={active.get(i) ?? 0}
        rank={i}
        {targetWidth}
        width={post.width ?? 0}
        height={post.height ?? 0}
      />
    </div>
  {/each}
</masonry-layout>

{#if lightboxIndex !== null}
  <Lightbox
    {posts}
    bind:currentIndex={lightboxIndex}
    {loadingMore}
    {failed}
    {repeated}
    bind:revealingGrid
    {done}
    on:close={closeLightbox}
    on:edge={retryFromLightbox}
  />
{/if}

<style>
  masonry-layout > div { position: relative; }
  @keyframes -global-cardRingFlash {
    0%   { box-shadow: inset 0 0 0 0 transparent; }
    15%  { box-shadow: inset 0 0 0 3px var(--accent-color); }
    70%  { box-shadow: inset 0 0 0 3px color-mix(in srgb, var(--accent-color) 50%, transparent); }
    100% { box-shadow: inset 0 0 0 3px transparent; }
  }
</style>
