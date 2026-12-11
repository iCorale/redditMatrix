<script lang="ts">
  // components
  import '@appnest/masonry-layout'
  import Card from '@components/Card.svelte'
  import Lightbox from '@components/Lightbox.svelte'

  // props/stores
  import type { Post } from '@utils/api'
  import { clearIdlePhotos, primePhoto, releasePrime } from '@utils/photo/photos'
  export let posts: Post[]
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

  let shown = 0
  let active: number[] = []
  let preparingClick = false
  let ended = false
  let pending = false
  let askedForLen = -1
  let sawFetch = false
  let scheduled = false
  let tail: Promise<void> = Promise.resolve()
  let leapFocus: number | null = null
  let leaping = false
  let layoutAfterLeap = false
  let retryOnScroll = false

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
      // Only the lightbox entry uses manual restoration. The grid owns its scroll.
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
  }

  function resetLightbox() {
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
  let _needMoreSent = false
  let _lastPostsLen = 0

  $: {
    if (posts.length > _lastPostsLen) {
      _lastPostsLen = posts.length
      _needMoreSent = false
    }
    if (
      lightboxIndex !== null &&
      posts.length > 0 &&
      lightboxIndex >= posts.length - PRELOAD_THRESHOLD &&
      !_needMoreSent
    ) {
      _needMoreSent = true
      dispatch('needMore')
    }
  }

  /** Swiping past the last picture is the user asking again after a failed page. */
  function retryFromLightbox() {
    if (fetching || done) return
    if (performance.now() - retriedAt < RETRY_GAP) return
    retriedAt = performance.now()
    _needMoreSent = true
    dispatch('needMore')
  }

  $: loadingMore =
    lightboxIndex !== null &&
    fetching &&
    !done &&
    lightboxIndex === posts.length - 1 &&
    _needMoreSent

  let seenPosts = posts
  $: if (posts !== seenPosts) {
    seenPosts = posts
    if (posts.length === 0) {
      resetLightbox()
      restoreId = history.state?.rmLightbox
      shown = 0
      ended = false
      preparingClick = false
      askedForLen = -1
      pending = false
      retryOnScroll = false
      active = []
      syncPrimes([])
      syncPhase()
    }
  }

  $: if (posts) scheduleMaintain()

  $: {
    if (fetching) sawFetch = true
    else if (sawFetch) {
      sawFetch = false
      pending = false
      if (!done && posts.length !== askedForLen) {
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
    releaseRetry()
  }

  function releaseRetry() {
    if (!retryOnScroll || leaping) return
    if (gesture === retriedGesture) return
    if (performance.now() - retriedAt < RETRY_GAP) return
    retriedGesture = gesture
    retriedAt = performance.now()
    retryOnScroll = false
    askedForLen = -1
    scheduleMaintain()
  }

  function scheduleMaintain() {
    if (leaping || typeof window === 'undefined' || scheduled) return
    scheduled = true
    requestAnimationFrame(() => {
      scheduled = false
      void enqueue(() => maintain())
    })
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
    masonry?.layout()
    await frame()
  }

  function placedBottom(): number | null {
    let max = 0
    let measured = 0
    for (let i = 0; i < shown; i++) {
      const el = document.getElementById(`card-${i}`)
      if (!el || el.slot === '') continue
      const rect = el.getBoundingClientRect()
      if (rect.height <= 1) continue
      measured++
      const bottom = rect.bottom + window.scrollY
      if (bottom > max) max = bottom
    }
    if (measured < shown) return null
    return max
  }

  async function extendTo(targetBottom: number): Promise<number | null> {
    let stalls = 0
    for (let i = 0; i < 40; i++) {
      if (shown === 0) {
        if (posts.length === 0) return null
        shown = Math.min(posts.length, 8)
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
      if (shown >= posts.length) return bottom
      shown = Math.min(posts.length, shown + 8)
      await layoutPass()
    }
    return placedBottom()
  }

  function ask() {
    if (done || fetching || pending) return
    if (askedForLen === posts.length) return
    askedForLen = posts.length
    pending = true
    dispatch('needMore')
  }

  async function maintain() {
    const vh = window.innerHeight || 1
    if (posts.length === 0) {
      if (!done) ask()
      refreshActive()
      return
    }
    const target = window.scrollY + vh * AHEAD_SCREENS
    const bottom = await extendTo(target)
    if (bottom != null && bottom < target && shown >= posts.length) ask()
    if (ended) {
      const gap = (bottom ?? 0) - window.scrollY - vh
      if (gap > vh) {
        ended = false
        syncPhase()
      }
    }
    refreshActive()
  }

  function rangeHits(top: number, bottom: number, a: number, b: number) {
    return bottom > a && top < b
  }

  function sameActivity(a: number[], b: number[]) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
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

  function refreshActive(index = lightboxIndex, revealing = revealingGrid) {
    if (document.hidden || (index !== null && !revealing)) {
      if (active.length) active = []
      syncPrimes([])
      return
    }
    const vh = window.innerHeight || 1
    const focus = leapFocus == null ? null : leapFocus - window.scrollY
    const above = index !== null ? 0 : vh * SHOW_ABOVE
    const below = index !== null ? 0 : vh * SHOW_BELOW
    const primeBelow = index !== null ? 0 : vh * PRIME_BELOW
    const next = new Array<number>(shown).fill(0)
    const primes: { url: string; distance: number }[] = []
    for (let i = 0; i < shown; i++) {
      const el = document.getElementById(`card-${i}`)
      if (!el || el.slot === '') continue
      const { top, bottom } = el.getBoundingClientRect()
      const post = posts[i]
      const landing = focus !== null && rangeHits(top, bottom, focus, focus + vh)
      const onScreen = rangeHits(top, bottom, 0, vh)
      // The jump target is one screen the user asked to see. Draw that screen even when it is far.
      const show = landing || rangeHits(top, bottom, -above, vh + below)
      if (onScreen) {
        next[i] = 2
        continue
      }
      if (show) {
        next[i] = 1
        continue
      }
      if (index !== null || !rangeHits(top, bottom, -above, vh + primeBelow) || post?.embedUrl) continue
      const url = post?.fullUrl || post?.url
      if (!url) continue
      primes.push({ url, distance: top >= vh ? top - vh : -top })
    }
    const urls: string[] = []
    const seen = new Set<string>()
    for (const item of primes.sort((a, b) => a.distance - b.distance)) {
      if (seen.has(item.url)) continue
      seen.add(item.url)
      urls.push(item.url)
    }
    syncPrimes(urls)
    if (!sameActivity(active, next)) active = next
  }

  $: refreshActive(lightboxIndex, revealingGrid)

  async function onVisibilityChange() {
    refreshActive()
    if (!document.hidden) return
    await tick()
    if (document.hidden) clearIdlePhotos()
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
    if (!el || Math.abs(delta) < 2 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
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
      const commit = (y: number) => {
        if (settled) return
        settled = true
        window.removeEventListener('touchstart', onStop)
        window.removeEventListener('wheel', onWheel)
        const clamped = Math.max(0, y)
        el.style.transform = `translate3d(0, ${from - clamped}px, 0)`
        anim.cancel()
        window.scrollTo(0, clamped)
        el.style.transform = ''
        el.style.willChange = ''
        resolve()
      }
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
    const root = document.documentElement
    const prevAnchor = root.style.overflowAnchor
    root.style.overflowAnchor = 'none'
    leaping = true
    leapFocus = targetFor(window.scrollY)
    setFeedLeaping(true)
    if (masonry) masonry.style.willChange = 'transform'
    try {
      refreshActive()
      await tick()
      await frame()
      const target = targetFor(window.scrollY)
      if (target !== leapFocus) {
        leapFocus = target
        refreshActive()
        await tick()
      }
      await glide(target)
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

  async function prepareLeap(dir: JumpDir): Promise<'jumped' | 'wait'> {
    const vh = window.innerHeight || 1
    const y = window.scrollY
    if (dir === 'up') {
      await runLeap((at) => Math.max(0, at - vh * LEAP_SCREENS))
      ended = false
      syncPhase()
      return 'jumped'
    }
    const bottom = await extendTo(y + vh * AHEAD_SCREENS)
    if (bottom == null || bottom < y + vh * (LEAP_SCREENS + 1)) {
      if (!done) return 'wait'
      await runLeap(() => Math.max(0, document.documentElement.scrollHeight - window.innerHeight))
      ended = true
      syncPhase()
      return 'jumped'
    }
    await runLeap((at) => at + vh * LEAP_SCREENS)
    ended = false
    syncPhase()
    return 'jumped'
  }

  async function onJump(dir: JumpDir) {
    if (preparingClick && dir === 'down') return
    const result = await enqueue(() => prepareLeap(dir))
    if (result === 'wait') {
      preparingClick = true
      syncPhase()
      ask()
      return
    }
    scheduleMaintain()
  }

  function handleCardLoad(e: CustomEvent<Event>) {
    e.stopPropagation()
    const card = (e.detail.target as HTMLElement)?.closest('[id^="card-"]')
    const post = card ? posts[Number(card.id.slice(5))] : null
    if (post?.width && post.height) return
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
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false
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
      const rect = card.getBoundingClientRect()
      const vh = window.innerHeight || 1
      if (idx !== initial && (rect.top < 0 || rect.bottom > vh)) {
        window.scrollTo({ top: window.scrollY + rect.top + rect.height / 2 - vh / 2, behavior: 'instant' })
      }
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
    const rect = el.getBoundingClientRect()
    const ring = document.createElement('div')
    ring.style.cssText = [
      'position:fixed',
      `left:${rect.left}px`,
      `top:${rect.top}px`,
      `width:${rect.width}px`,
      `height:${rect.height}px`,
      'pointer-events:none',
      'z-index:9999',
      'border-radius:var(--radius-s)',
      'animation:cardRingFlash 0.9s ease-out forwards',
    ].join(';')
    document.body.appendChild(ring)
    ring.addEventListener('animationend', () => ring.remove(), { once: true })
    setTimeout(() => ring.remove(), 1200)
  }

  async function closeLightbox(e?: CustomEvent<{ gesture?: 'wheel' | 'drag' }>) {
    if (openedIndex === -1) return
    const initial = openedIndex
    openedIndex = -1
    const version = ++viewVersion
    // Buttons, Esc and gestures consume the same entry as browser Back.
    if (e && history.state?.rmLightbox) history.back()
    if (e?.detail?.gesture === 'wheel') holdWheelUntilQuiet()
    const idx = lightboxIndex
    if (idx === null) return
    if (e?.detail?.gesture !== 'drag' && (await morphBack(idx, initial, version))) {
      if (version === viewVersion) scheduleMaintain()
      return
    }
    if (version !== viewVersion) return
    lightboxIndex = null
    if (idx === initial) {
      // Unlocking the body restores the exact offset, even on a card taller than the screen.
      await tick()
      scheduleMaintain()
      return
    }
    if (idx >= shown && idx < posts.length) {
      shown = idx + 1
    }
    await tick()
    await new Promise<void>((r) => setTimeout(r, 80))
    if (version !== viewVersion) return
    await layoutPass()

    const tryScroll = (retries: number) => {
      requestAnimationFrame(() => {
        if (version !== viewVersion) return
        const el = document.getElementById(`card-${idx}`)
        if (el && el.getBoundingClientRect().height > 0) {
          const rect = el.getBoundingClientRect()
          const cardCenterY = rect.top + rect.height / 2
          const viewCenterY = window.innerHeight / 2
          const distance = Math.abs(cardCenterY - viewCenterY)
          if (distance > window.innerHeight * 2) {
            el.scrollIntoView({ block: 'center', behavior: 'instant' })
            requestAnimationFrame(() => requestAnimationFrame(() => flashCard(el)))
          } else {
            smoothScrollTo(window.scrollY + cardCenterY - viewCenterY, 450, () => flashCard(el))
          }
        } else if (retries > 0) {
          tryScroll(retries - 1)
        }
      })
    }
    tryScroll(10)
  }

  onMount(() => {
    bindFeedJump((dir) => {
      void onJump(dir)
    })
    scheduleMaintain()
  })

  onDestroy(() => {
    viewVersion++
    bindFeedJump(null)
    syncPrimes([])
  })
</script>

<svelte:document on:visibilitychange={onVisibilityChange} />
<svelte:window
  on:popstate={onHistoryChange}
  on:scroll={scheduleMaintain}
  on:resize={scheduleMaintain}
  on:wheel={onWheelGesture}
  on:touchstart={onTouchGesture}
/>

<masonry-layout bind:this={masonry} maxcolwidth="720" gap="3">
  {#each posts.slice(0, shown) as post, i (post.id)}
    <div id="card-{i}">
      <Card
        on:load={handleCardLoad}
        on:view={() => openLightbox(i)}
        url={post.fullUrl ?? post.url}
        embedUrl={post.embedUrl ?? ''}
        title={post.title}
        isEmbed={!!post.embedUrl}
        active={!!active[i]}
        visible={active[i] === 2}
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
    bind:revealingGrid
    {done}
    on:close={closeLightbox}
    on:edge={retryFromLightbox}
  />
{/if}

<style>
  @keyframes -global-cardRingFlash {
    0%   { box-shadow: inset 0 0 0 0 transparent; }
    15%  { box-shadow: inset 0 0 0 3px var(--accent-color); }
    70%  { box-shadow: inset 0 0 0 3px color-mix(in srgb, var(--accent-color) 50%, transparent); }
    100% { box-shadow: inset 0 0 0 3px transparent; }
  }
</style>
