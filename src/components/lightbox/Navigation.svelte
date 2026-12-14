<script lang="ts">
  import ChevronLeft from '~icons/mdi/chevron-left'
  import ChevronRight from '~icons/mdi/chevron-right'
  interface Props {
    showArrows: boolean
    useZones: boolean
    atStart: boolean
    atEnd: boolean
    loading: boolean
    prev: () => void
    next: () => void
  }

  let { showArrows, useZones, atStart, atEnd, loading, prev, next }: Props = $props()
</script>

{#if loading}
  <div class="edge-spinner" role="status" aria-label="正在加载更多">
    <span class="btn-spinner"></span>
  </div>
{/if}
{#if showArrows}
  {#if useZones}
  <button class="nav-zone left chrome" class:end={atStart} onclick={prev} title="上一张" aria-label="上一张">
    <span class="nav-face"><ChevronLeft /></span>
  </button>
    <button class="nav-zone right chrome" class:end={atEnd} onclick={next} title="下一张" aria-label="下一张">
      <span class="nav-face"><ChevronRight /></span>
    </button>
{:else}
  <button class="nav-btn left chrome" class:end={atStart} onclick={prev} title="上一张" aria-label="上一张">
    <ChevronLeft />
  </button>
  <button class="nav-btn right chrome" class:end={atEnd} onclick={next} title="下一张" aria-label="下一张">
    <ChevronRight />
  </button>
  {/if}
{/if}

<style lang="scss">
  .nav-btn,
  .nav-face {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--lb-btn);
    height: var(--lb-btn);
    box-sizing: border-box;
    border: 1px solid var(--lb-line);
    border-radius: 50%;
    background: var(--lb-glass);
    backdrop-filter: blur(12px) saturate(1.5);
    -webkit-backdrop-filter: blur(12px) saturate(1.5);
    color: #fff;
    padding: 0;
    :global(svg) { width: 21px; height: 21px; }
  }

  .nav-btn {
    position: fixed;
    top: 50%;
    transform: translateY(-50%);
    z-index: 10;
    cursor: pointer;
    transition: opacity 0.2s, background 0.15s, transform 0.15s;
    animation: enter 0.18s ease;

    &.left  { left:  0.75rem; }
    &.right { right: 0.75rem; }
    &:hover { background: var(--lb-glass-hover); }
    &:active { transform: translateY(-50%) scale(0.92); }
    &:disabled { cursor: default; }
    &:disabled:hover { background: var(--lb-glass); }
    &.end { opacity: 0.35; }
  }

  .edge-spinner {
    position: fixed;
    left: 50%;
    bottom: calc(4.75rem + env(safe-area-inset-bottom));
    z-index: 12;
    transform: translateX(-50%);
    pointer-events: none;
  }

  /* Mouse: each side strip turns the page; the arrow brightens under the pointer. */
  .nav-zone {
    position: fixed;
    top: calc(4.25rem + env(safe-area-inset-top));
    bottom: 6.5rem;
    z-index: 9;
    width: clamp(4.5rem, 14vw, 9rem);
    display: flex;
    align-items: center;
    padding: 0 0.75rem;
    border: none;
    background: none;
    cursor: pointer;
    transition: opacity 0.25s;
    animation: enter 0.18s ease;

    &.left  { left: 0;  justify-content: flex-start; }
    &.right { right: 0; justify-content: flex-end; }

    .nav-face {
      opacity: 0.55;
      transition: opacity 0.2s, transform 0.2s var(--ease-out), background 0.15s;
    }
    &:hover .nav-face,
    &:focus-visible .nav-face {
      opacity: 1;
      background: var(--lb-glass-hover);
    }
    &.left:hover .nav-face  { transform: translateX(-2px); }
    &.right:hover .nav-face { transform: translateX(2px); }
    &:active .nav-face { transform: scale(0.92); }

    &.end { cursor: default; }
    &.end .nav-face,
    &.end:hover .nav-face { opacity: 0.25; transform: none; background: var(--lb-glass); }
  }

  .btn-spinner {
    display: block;
    width: 1rem;
    height: 1rem;
    border: 2px solid rgba(255,255,255,0.25);
    border-top-color: var(--accent-color);
    border-radius: 50%;
    animation: spin 0.7s linear infinite;
  }

  :global(.overlay.chrome-off) .chrome {
    opacity: 0;
    pointer-events: none;
  }

  @keyframes enter { from { opacity: 0; } }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
