<script lang="ts">
  import { createRelatedCommunities } from '@store/related.svelte'
  import ChevronUp from '~icons/mdi/chevron-up'
  import ChevronDown from '~icons/mdi/chevron-down'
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
  <div class="related-row" style="--segments: {segments}">
    {#each related as name (name)}
      <button type="button" onclick={() => openRelated(name)}>
        <span class="prefix">r/</span>{name}
      </button>
    {/each}
  </div>
{/if}

{#if segments}
  <div class="dock">
    {#if related.length}
      <button
        type="button"
        class="seg related-seg"
        class:on={open}
        aria-label="相关版块"
        aria-expanded={open}
        title="相关版块"
        onclick={() => (open = !open)}
      >
        <HubOutline />
      </button>
    {/if}
    {#if showRefresh}
      <button
        type="button"
        class="seg refresh-seg"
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
        class="seg scroll-btn"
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
  $size: 2.75rem;
  $edge: 1.25rem;

  %glass {
    background: color-mix(in srgb, var(--background-color) 42%, transparent);
    border: 1px solid color-mix(in srgb, var(--foreground-color) 14%, transparent);
    box-shadow:
      0 4px 16px rgba(0, 0, 0, 0.14),
      inset 0 1px 0 color-mix(in srgb, var(--foreground-color) 14%, transparent);
    backdrop-filter: blur(18px) saturate(1.4);
    -webkit-backdrop-filter: blur(18px) saturate(1.4);
  }

  .dock {
    --dock-inset: 2px;
    position: fixed;
    bottom: calc(#{$edge} + env(safe-area-inset-bottom));
    right: 1.25rem;
    z-index: 500;
    width: $size;
    display: flex;
    flex-direction: column;
    isolation: isolate;
    animation: dockIn 0.2s ease;

    // Visible glass is 40px on a fine pointer and 42px on touch.
    // The tap target stays 44px.
    &::before {
      @extend %glass;
      content: '';
      position: absolute;
      inset: var(--dock-inset);
      z-index: 0;
      border-radius: 999px;
      pointer-events: none;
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
    color: color-mix(in srgb, var(--foreground-color) 82%, transparent);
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

    &:is(:hover, :active, .on)::after {
      content: '';
      position: absolute;
      z-index: -1;
      top: 0;
      bottom: 0;
      left: var(--dock-inset);
      right: var(--dock-inset);
      background: color-mix(in srgb, var(--foreground-color) 8%, transparent);
      pointer-events: none;
    }

    &:first-child:is(:hover, :active, .on)::after {
      top: var(--dock-inset);
      border-radius: 999px 999px 0 0;
    }

    &:last-child:is(:hover, :active, .on)::after {
      bottom: var(--dock-inset);
      border-radius: 0 0 999px 999px;
    }

    &:first-child:last-child:is(:hover, :active, .on)::after {
      border-radius: 999px;
    }

    &:active::after,
    &.on::after {
      background: color-mix(in srgb, var(--foreground-color) 14%, transparent);
    }
  }

  // 1.35rem matches the top-bar icon buttons. The hub fills its view box,
  // so it is drawn smaller; the chevron only occupies the middle.
  .refresh-seg {
    .refresh-icon {
      width: 1.35rem;
      height: 1.35rem;
      fill: none;
      stroke: currentColor;
      stroke-width: 1.85;
      stroke-linecap: round;
      stroke-linejoin: round;
    }
  }

  .related-seg {
    font-size: 0.99rem;
  }

  .related-row {
    @extend %glass;
    position: fixed;
    left: 0.75rem;
    right: 0.75rem;
    bottom: calc(#{$edge} + env(safe-area-inset-bottom) + var(--segments) * #{$size} + 0.5rem);
    z-index: 500;
    display: flex;
    gap: 0.4rem;
    padding: 0.35rem 0.45rem;
    overflow-x: auto;
    border-radius: 999px;
    animation: dockIn 0.15s ease;
    &::-webkit-scrollbar {
      display: none;
    }

    button {
      flex: none;
      background: transparent;
      color: var(--foreground-color);
      border: 0;
      background: var(--surface-2);
      border-radius: 999px;
      font: inherit;
      font-size: 0.85rem;
      font-weight: 600;
      padding: 0.25rem 0.65rem;
      cursor: pointer;
      white-space: nowrap;
      &:hover {
        background: var(--accent-soft);
        color: var(--accent-color);
      }
    }

    .prefix {
      opacity: 0.5;
      font-weight: bold;
    }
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
