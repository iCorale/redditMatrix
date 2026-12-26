<script lang="ts">
  import { lens } from '@components/GlassLens.svelte'
  import type { Snippet } from 'svelte'
  import { feedControls } from '@store/feed.svelte'

  interface Props {
    mode?: 'auto' | 'pinned' | 'sticky'
    lead?: Snippet
    title: Snippet
    actions?: Snippet
    below?: Snippet
  }

  let { mode = 'auto', lead, title, actions, below }: Props = $props()
  const feed = feedControls()
  const TRAVEL = 12

  let height = $state(0)
  let hidden = $state(false)
  let lastContentY = window.scrollY
  let travel = 0

  function onScroll() {
    // A desktop viewer pins the body and temporarily reports zero.
    if (feed.mode === 'viewer') return
    const y = window.scrollY
    // Showing the time range changes the spacer height.
    // Browser scroll anchoring compensates for it without moving the feed.
    const contentY = y - height
    const delta = contentY - lastContentY
    lastContentY = contentY
    if (y <= height) {
      hidden = false
      travel = 0
      return
    }
    // A return after rotation can move up thousands of pixels. Only the
    // reader's next scroll should reveal the bar over the restored card.
    if (feed.jump.status === 'leaping' || feed.returning) {
      travel = 0
      return
    }
    if (Math.sign(delta) !== Math.sign(travel)) travel = 0
    travel += delta
    if (travel > TRAVEL) hidden = true
    else if (travel < -TRAVEL) hidden = false
  }
</script>

<svelte:window onscroll={mode === 'auto' ? onScroll : undefined} />

{#snippet content()}
  <div class="row">
    <div class="lead">{@render lead?.()}</div>
    <div class="title">{@render title()}</div>
    <div class="actions">{@render actions?.()}</div>
  </div>
  {@render below?.()}
{/snippet}

{#if mode === 'sticky'}
  <!-- A dialog scrolls independently. Keep its bar in flow so opening and
       closing the dialog never requires measuring a hidden header. -->
  <header {@attach lens} class="sticky rm-glass-before rm-navigation">{@render content()}</header>
{:else}
  <header {@attach lens} class="rm-glass-before rm-navigation" class:hidden={mode === 'auto' && hidden} bind:offsetHeight={height}>
    {@render content()}
  </header>
  <div class="spacer" style="height: {height}px"></div>
{/if}

<style lang="scss">
  header {
    position: fixed;
    top: 0;
    left: env(safe-area-inset-left);
    right: env(safe-area-inset-right);
    z-index: var(--layer-header);
    padding-top: env(safe-area-inset-top);
    padding-bottom: 4px;
    &:not(:has(:global(.sorts))) {
      --glass-shadow: inset 0 1px var(--rim), 0 1px 4px rgb(var(--shadow-color) / 0.05);
    }
    &::before {
      inset: calc(env(safe-area-inset-top) + 4px) max(5px, (100% - 81rem) / 2) 3px;
      border-radius: 1.6rem;
    }
    @media (max-width: 22.5rem) {
      &::before { inset-inline: 2px; }
    }
    transition: transform 0.32s var(--ease-out);
    :global(:focus-visible) { outline-color: currentColor; }
    &.sticky {
      position: sticky;
    }
    &.hidden {
      transform: translateY(calc(-100% - 10px));
      &:has(:global(:focus-visible)) {
        transform: none;
        transition: none;
      }
    }
  }
  .row {
    display: flex;
    align-items: center;
    gap: 0.25rem;
    min-height: var(--appbar-height);
    padding: 0 0.5rem;
    max-width: 80rem;
    margin: 0 auto;
    box-sizing: border-box;
  }
  .lead,
  .actions {
    display: flex;
    align-items: center;
    flex: none;
  }
  .title {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    font-size: 1.08rem;
    font-weight: 650;
    letter-spacing: -0.01em;
  }
  .spacer {
    flex: none;
  }

  /* Shared round icon button for every bar. */
  header :global(.bar-btn) {
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--foreground-color);
    font-size: 1.35rem;
    cursor: pointer;
    transition: background 0.15s;
    @media (hover: hover) {
      &:hover { background: var(--glass-line); }
    }
    &:active {
      background: color-mix(in srgb, currentColor 20%, transparent);
    }
  }
</style>
