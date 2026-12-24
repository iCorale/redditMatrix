<script lang="ts">
  import { lens } from '@components/GlassLens.svelte'
  import { createRelatedCommunities } from '@store/related.svelte'
  import ChevronUp from '~icons/mdi/chevron-up'
  import ChevronDown from '~icons/mdi/chevron-down'
  import Close from '~icons/mdi/close'
  import HubOutline from '~icons/mdi/hub-outline'
  import { reducedMotion } from '@utils/motion'
  import { useNavigation } from '@utils/navigation.svelte'
  import { feedPath } from '@utils/routes'
  import { feedControls } from '@store/feed.svelte'
  import { showToast } from '@store/toast.svelte'
  import { readPreference, writePreference } from '@utils/preferences'

  const navigation = useNavigation()
  const feed = feedControls()
  const { jump } = feed

  const relatedCommunities = createRelatedCommunities(() => navigation.route.subreddit)
  const related = $derived(relatedCommunities.names)

  const SHOW_THRESHOLD = 200   // off the feed, scrollY must exceed this before the button appears
  const DIR_THRESHOLD  = 150   // cumulative px in one direction to flip the icon

  let scrollY = $state(window.scrollY)
  let viewportHeight = $state(0)
  let prevScrollY = 0
  let accumulated = 0          // +ve = downward, -ve = upward
  let direction = $state<'down' | 'up'>('down')

  // Until there are cards, a local jump has no destination.
  const feedBound = $derived(jump.status !== 'unbound')
  const showRefresh = $derived(feed.canRefresh)
  const refreshing = $derived(feed.refreshing)
  const showJump = $derived(feedBound ? feed.hasPosts : scrollY > SHOW_THRESHOLD)
  const segments = $derived((showRefresh ? 1 : 0) + (related.length ? 1 : 0) + (showJump ? 1 : 0))
  const goingUp = $derived(scrollY > 0 && (jump.status === 'ended' || direction === 'up'))
  const refreshLabel = $derived(refreshing ? '正在刷新' : '刷新')
  const label = $derived(jump.status === 'preparing' && !goingUp
    ? '正在加载更多'
    : goingUp ? '回到顶部' : feedBound ? '跳到已加载内容底部' : '滚到底部')

  function handleRefresh() {
    if (refreshing) return
    feed.requestRefresh()
  }

  // Ignore the displacement of a jump when measuring manual scroll direction.
  function onScroll() {
    scrollY = window.scrollY
    if (scrollY <= 0) {
      direction = 'down'
      prevScrollY = 0
      accumulated = 0
    } else if (jump.status === 'leaping' || Math.abs(scrollY - prevScrollY) > viewportHeight) {
      prevScrollY = scrollY
      accumulated = 0
    } else {
      const delta = scrollY - prevScrollY
      if (delta !== 0) {
        accumulated += delta

        if (accumulated > DIR_THRESHOLD) {
          direction = 'down'
          accumulated = 0
        } else if (accumulated < -DIR_THRESHOLD) {
          direction = 'up'
          accumulated = 0
        }

        prevScrollY = scrollY
      }
    }
  }

  const JUMP_HINT_KEY = 'redditMatrix:hint:jump'
  function handleClick() {
    if (jump.status === 'preparing' && !goingUp) return
    if (feedBound && !readPreference(JUMP_HINT_KEY)) {
      writePreference(JUMP_HINT_KEY, '1')
      showToast(goingUp ? '回到顶部，不会请求新图片' : '跳到已加载内容的底部，不会请求下一页', undefined, 3200)
    }
    if (!feedBound) {
      const top = goingUp ? 0 : document.documentElement.scrollHeight
      window.scrollTo({ top, behavior: reducedMotion() ? 'instant' : 'smooth' })
      return
    }
    direction = goingUp ? 'up' : 'down'
    accumulated = 0
    prevScrollY = scrollY
    jump.request(direction)
  }

  // ── Related subreddits ────────────────────────────────────────────────────
  let open = $state(false)
  let swallowClick = false
  navigation.beforeNavigate(() => { open = false })

  function openRelated(name: string) {
    open = false
    navigation.navigate(feedPath(name))
  }

  // A tap outside only closes the row; it should not also hit what is underneath.
  function maybeClose(event: PointerEvent) {
    // A previous outside press may have turned into a scroll without a click.
    swallowClick = false
    if (!open) return
    const target = event.target
    if (!(target instanceof Element)) return
    if (target.closest('.related-row, .related-seg')) return
    open = false
    if (target.closest('.dock')) return
    swallowClick = true
  }

  function swallow(event: MouseEvent) {
    if (!swallowClick) return
    swallowClick = false
    event.preventDefault()
    event.stopPropagation()
  }
</script>

<svelte:window
  onscroll={onScroll}
  bind:innerHeight={viewportHeight}
  onpointerdowncapture={maybeClose}
  onclickcapture={swallow}
/>

{#if open && related.length}
  <div {@attach lens} class="related-row rm-glass-before rm-menu" style="--segments: {segments}">
    <div class="related-list">
      {#each related as name (name)}
        <button type="button" onclick={() => openRelated(name)}>
          <span class="prefix">r/</span>{name}
        </button>
      {/each}
    </div>
  </div>
{/if}

{#if segments}
  <div {@attach lens} class="dock rm-glass-before rm-floating">
    {#if related.length}
      <button
        type="button"
        class="seg rm-press related-seg"
        aria-label="相关版块"
        aria-expanded={open}
        title="相关版块"
        onclick={() => (open = !open)}
      >
        {#if open}<Close />{:else}<HubOutline />{/if}
      </button>
    {/if}
    {#if showRefresh}
      <button
        type="button"
        class="seg rm-press refresh-seg"
        aria-label={refreshLabel}
        title={refreshLabel}
        aria-busy={refreshing}
        onclick={handleRefresh}
      >
        {#if refreshing}
          <span class="spin" aria-hidden="true"></span>
        {:else}
          <!-- Stroke arrow, drawn to the same optical weight as the hub and chevron. -->
          <svg class="refresh-icon" viewBox="0 0 24 24" aria-hidden="true">
            <path d="M20.4 12a8.4 8.4 0 1 1-8.4-8.4c2.35 0 4.6.94 6.28 2.56L20.4 8.1" />
            <path d="M20.4 3.7v4.4h-4.4" />
          </svg>
        {/if}
      </button>
    {/if}
    {#if showJump}
      <button
        class="seg rm-press scroll-btn"
        onclick={handleClick}
        title={label}
        aria-label={label}
        aria-busy={jump.status === 'preparing'}
      >
        {#if jump.status === 'preparing' && !goingUp}
          <span class="spin" aria-hidden="true"></span>
        {:else if goingUp}
          <ChevronUp />
        {:else}
          <ChevronDown />
        {/if}
      </button>
    {/if}
  </div>
{/if}

<style lang="scss">
  $size: var(--tap);
  $edge: 1.25rem;

  .dock {
    --dock-inset: 2px;
    border-radius: 999px;
    &::before, :global(.rm-copy) {
      transition: scale 340ms var(--ease-spring);
    }
    &:has(.seg:active) {
      &::before, :global(.rm-copy) { scale: 1.07 0.97; }
    }
    position: fixed;
    bottom: calc(#{$edge} + env(safe-area-inset-bottom));
    right: max(#{$edge}, env(safe-area-inset-right));
    z-index: 500;
    width: $size;
    display: flex;
    flex-direction: column;
    isolation: isolate;
    animation: dockIn 0.2s ease;

    // Visible glass is 40px on a fine pointer and 42px on touch.
    // The tap target stays 44px.
    &::before {
      inset: var(--dock-inset);
    }
  }

  @media (pointer: coarse) {
    .dock {
      --dock-inset: 1px;
    }
  }

  .seg {
    position: relative;
    z-index: 1;
    width: 100%;
    height: $size;
    padding: 0;
    border: none;
    background: transparent;
    color: var(--foreground-color);
    font-size: 1.35rem;
    cursor: pointer;
    display: flex;
    align-items: center;
    justify-content: center;
    transition: background 0.15s;
    -webkit-tap-highlight-color: transparent;

    :global(svg) {
      display: block;
    }

    & + .seg::before {
      content: '';
      position: absolute;
      top: 0;
      left: calc(0.55rem + var(--dock-inset));
      right: calc(0.55rem + var(--dock-inset));
      height: 1px;
      background: color-mix(in srgb, var(--foreground-color) 16%, transparent);
    }

    &::after {
      content: '';
      position: absolute;
      z-index: -1;
      inset: 2px;
      border-radius: 50%;
      pointer-events: none;
    }
    @media (hover: hover) {
      &:hover::after { background: var(--glass-line); }
    }
    &:active::after { background: var(--glass-line); }
    &:focus-visible { outline-color: currentColor; outline-offset: -4px; border-radius: 50%; }
    &[aria-busy=true] .spin { border-top-color: var(--accent-color); }
  }

  // The jump icon matches the top bar at 1.35rem. The hub fills its view box,
  // so it is drawn smaller; the chevron only occupies the middle.
  .refresh-seg {
    .refresh-icon {
      width: var(--icon);
      height: var(--icon);
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  }

  .related-seg {
    font-size: 0.99rem;
    &[aria-expanded=true] { font-size: 1.2rem; }
  }

  .related-row {
    position: fixed;
    right: max(0.75rem, env(safe-area-inset-right));
    width: max-content;
    max-width: calc(100% - max(0.75rem, env(safe-area-inset-left)) - max(0.75rem, env(safe-area-inset-right)));
    bottom: calc(#{$edge} + env(safe-area-inset-bottom) + var(--segments) * #{$size} + 0.5rem);
    z-index: 500;
    border-radius: 999px;
    animation: dockIn 0.15s ease;
    text-shadow: var(--glass-text-shadow);
  }

  // Keep the lens edge stationary while the names scroll inside it.
  .related-list {
    display: flex;
    overflow-x: auto;
    scrollbar-width: none;
    scroll-padding-inline: 10px;
    border-radius: inherit;
    mask-image: linear-gradient(to right, transparent, black 12px, black calc(100% - 12px), transparent);
    padding: 3px 6px;
    &::-webkit-scrollbar { display: none; }
    button {
      position: relative;
      flex: none;
      min-height: 44px;
      padding: 0 0.85rem;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--foreground-color);
      text-shadow: inherit;
      font: 600 0.875rem var(--font-sans);
      cursor: pointer;
      white-space: nowrap;
      -webkit-tap-highlight-color: transparent;
      &:focus-visible { outline-color: currentColor; outline-offset: -4px; }
      @media (hover: hover) {
        &:hover { background: var(--glass-line); }
      }
      &:active { background: var(--glass-line); }
      & + button::before {
        content: '';
        position: absolute;
        inset: 30% auto 30% 0;
        width: 1px;
        background: currentColor;
        opacity: 0.22;
      }
    }
    .prefix { opacity: 0.75; }
  }

  .spin {
    width: 1rem;
    height: 1rem;
    border-radius: 50%;
    border: 1.75px solid currentColor;
    border-right-color: transparent;
    animation: spin 0.7s linear infinite;
  }

  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }

  @keyframes dockIn {
    from {
      opacity: 0;
    }
  }
</style>
