<script lang="ts">
  import ChevronLeft from '~icons/mdi/chevron-left'
  import ChevronRight from '~icons/mdi/chevron-right'
  import ChevronUp from '~icons/mdi/chevron-up'
  import ChevronDown from '~icons/mdi/chevron-down'

  interface Props {
    showArrows: boolean
    showPosts: boolean
    firstPost: boolean
    lastPost: boolean
    onpost: (dir: -1 | 1) => void
    atStart: boolean
    atEnd: boolean
    loading: boolean
    prev: () => void
    next: () => void
  }

  let { showArrows, showPosts, firstPost, lastPost, onpost, atStart, atEnd, loading, prev, next }: Props = $props()
</script>

{#if loading}
  <div class="edge-spinner" role="status" aria-label="正在加载更多">
    <span class="btn-spinner"></span>
  </div>
{/if}
{#if showPosts}
  <button class="nav-btn up chrome" disabled={firstPost} onclick={() => onpost(-1)}
    aria-label="上一帖" title="上一帖 (↑)"><ChevronUp /></button>
  <button class="nav-btn down chrome" disabled={lastPost || loading} onclick={() => onpost(1)}
    aria-label="下一帖" title="下一帖 (↓)"><ChevronDown /></button>
{/if}
{#if showArrows}
  <button class="nav-zone left chrome" disabled={atStart} onclick={prev} title="上一张 (←)" aria-label="上一张">
    <span class="nav-face"><ChevronLeft /></span>
  </button>
  <button class="nav-zone right chrome" disabled={atEnd} onclick={next} title="下一张 (→)" aria-label="下一张">
    <span class="nav-face"><ChevronRight /></span>
  </button>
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

    right: var(--lb-right);
    &.up { top: calc(50% - 3.5rem); }
    &.down { top: calc(50% + 3.5rem); }
    &:hover { background: var(--lb-glass-hover); }
    &:active { transform: translateY(-50%) scale(0.92); }
    &:disabled { cursor: default; background: var(--lb-glass); opacity: 0.35; }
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
    top: 50%;
    transform: translateY(-50%);
    height: min(60vh, 28rem);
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

    &:disabled { cursor: default; }
    &:disabled .nav-face,
    &:disabled:hover .nav-face { opacity: 0.25; transform: none; background: var(--lb-glass); }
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
