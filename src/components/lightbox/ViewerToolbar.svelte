<script module lang="ts">
  import VolumeOff from '~icons/mdi/volume-off'
  import VolumeHigh from '~icons/mdi/volume-high'

  // Both placements share the same buttons and scoped icon styles. Only
  // the parent knows which player owns the current surface.
  export { playbackActions, soundAction }
</script>

<script lang="ts">
  import type { Snippet } from 'svelte'
  import { lens } from '@components/GlassLens.svelte'
  import type { zoomLevels } from '@utils/viewer/zoom'
  import type { createViewerControls } from './controls.svelte'
  import Close from '~icons/mdi/close'
  import ChevronLeft from '~icons/mdi/chevron-left'
  import Reddit from '~icons/mdi/reddit'
  import ShareVariant from '~icons/mdi/share-variant-outline'
  import LinkVariant from '~icons/mdi/link-variant'
  import MagnifyPlus from '~icons/mdi/magnify-plus-outline'
  import MagnifyMinus from '~icons/mdi/magnify-minus-outline'
  import DotsHorizontal from '~icons/mdi/dots-horizontal'

  interface Props {
    controls: Pick<ReturnType<typeof createViewerControls>, 'menu' | 'clean' | 'menuMounted' | 'toggleMore' | 'closeMore'>
    finePointer: boolean
    hidden: boolean
    photo?: ReturnType<typeof zoomLevels>
    imgLoaded: boolean
    onzoom(original?: boolean): void
    mediaId: string
    playback?: Snippet
    postUrl: string
    canShare: boolean
    oncopy(share?: boolean): void
    onclose(): void
  }

  let { controls, finePointer, hidden, photo, imgLoaded, onzoom, mediaId, playback, postUrl, canShare, oncopy, onclose }: Props = $props()
</script>

{#snippet soundAction(audible: boolean, toggleSound: () => void)}
  <button type="button" class="icon-btn rm-press" data-playback-action="sound" onclick={toggleSound} title={audible ? '静音 (M)' : '打开声音 (M)'} aria-label={audible ? '静音' : '打开声音'}>
    {#if audible}<VolumeHigh />{:else}<VolumeOff />{/if}
  </button>
{/snippet}

{#snippet playbackActions(audible: boolean, toggleSound: () => void, toggleClean: () => void)}
  {@render soundAction(audible, toggleSound)}
  <button type="button" class="icon-btn rm-press" data-playback-action="clean" onclick={toggleClean} title="清屏 (F) · 轻点画面恢复" aria-label="清屏">
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" aria-hidden="true">
      <path d="M13 11l8-8m-7 0h7v7M11 13l-8 8m0-7v7h7" />
    </svg>
  </button>
{/snippet}

<div {@attach lens} class:tools-hidden={hidden} class="top-actions chrome rm-glass-before" class:photo-actions={!!photo} inert={controls.clean}>
  <!-- Keep the glass and menu stable. A held pointer or Space belongs
       only to the photo or playback controls it started on. -->
  {#key mediaId}
    {#if photo}
      {@const { isZoomed, originalSize, canStepZoom, zoomReturnsToFit, zoomTitle } = photo}
      <button class="icon-btn original-size" data-zoom-action class:active={originalSize}
        disabled={!imgLoaded || (!isZoomed && originalSize)} aria-label="1:1 原始大小" aria-pressed={originalSize}
        title={originalSize ? isZoomed ? '返回适屏大小' : '适屏已是 1:1' : '1:1 原始大小'} onclick={() => onzoom(true)}>1:1</button>
      <button
        class="icon-btn zoom-btn rm-press"
        data-zoom-action
        class:active={isZoomed && !originalSize}
        disabled={!canStepZoom}
        onclick={() => onzoom()}
        title={zoomTitle}
        aria-label={zoomReturnsToFit ? '返回适屏大小' : '放大'}
      >
        {#if zoomReturnsToFit}<MagnifyMinus />{:else}<MagnifyPlus />{/if}
      </button>
    {:else}
      {@render playback?.()}
    {/if}
  {/key}
  <button
    type="button"
    class="icon-btn more-btn rm-press"
    class:active={controls.menu}
    aria-label="更多"
    aria-expanded={controls.menu}
    aria-haspopup="menu"
    title="更多"
    onclick={controls.toggleMore}
  >
    <DotsHorizontal />
  </button>
</div>
{#if controls.menu}
  <div
    {@attach lens} class:tools-hidden={hidden} class="more-menu chrome rm-glass-before rm-menu"
    {@attach controls.menuMounted}
    role="menu"
    tabindex="-1"
    aria-label="更多操作"
  >
    {#if canShare}
      <button class="rm-glass-action" type="button" role="menuitem" tabindex="-1" onclick={() => { controls.closeMore(); void oncopy(true) }}>
        <ShareVariant />
        分享
      </button>
    {:else}
      <button class="rm-glass-action" type="button" role="menuitem" tabindex="-1" onclick={() => { controls.closeMore(); void oncopy() }}>
        <LinkVariant />
        复制链接
      </button>
    {/if}
    <a class="rm-glass-action" href={postUrl} target="_blank" rel="noopener noreferrer" role="menuitem" tabindex="-1" onclick={controls.closeMore}>
      <Reddit />
      在 Reddit 打开原帖
    </a>
  </div>
{/if}
<button {@attach lens} class:tools-hidden={hidden} class="icon-btn close-btn chrome rm-press rm-glass-before" inert={controls.clean} onclick={() => onclose()}
  title={finePointer ? '关闭 (Esc)' : '返回'} aria-label={finePointer ? '关闭' : '返回'}>
  {#if finePointer}<Close />{:else}<ChevronLeft />{/if}
</button>

<style lang="scss">
  .top-actions, .close-btn {
    position: fixed;
    top: var(--lb-top);
    z-index: 10;
    border-radius: 999px;
    animation: enter 0.18s ease;
    &::before { inset: var(--face-inset); }
  }

  .top-actions {
    right: calc(var(--lb-right) + var(--lb-btn) + 8px);
    display: flex;
    transition: opacity 0.25s;
    .original-size { font: 600 13px/1 var(--font-sans); font-variant-numeric: tabular-nums; }
  }
  .photo-actions {
    .zoom-btn {
      position: relative;
      margin-right: 8px;
      &::after {
        content: '';
        position: absolute;
        right: -4px;
        height: 16px;
        width: 1px;
        background: var(--glass-line);
      }
    }
  }
  .close-btn { right: var(--lb-right); }
  .more-menu {
    position: fixed;
    top: calc(var(--lb-top) + var(--lb-btn) - var(--face-inset) + 8px);
    right: calc(var(--lb-right) + var(--lb-btn) + 8px);
    z-index: 12;
    display: flex;
    flex-direction: column;
    min-width: 12.5rem;
    padding: 0.3rem;
    border-radius: 14px;
    color: var(--foreground-color);
    button, a {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      padding: 0 0.8rem;
      border-radius: 10px;
      font: 600 0.9rem/1.2 var(--font-sans);
      text-decoration: none;
      :global(svg) { width: 1.15rem; height: 1.15rem; }
    }
  }
  @media (pointer: coarse) {
    .top-actions { right: var(--lb-right); }
    .close-btn { right: auto; left: calc(12px + env(safe-area-inset-left)); }
    .more-menu { right: calc(var(--lb-right) + var(--face-inset)); }
  }

  .icon-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: var(--lb-btn);
    height: var(--lb-btn);
    box-sizing: border-box;
    // Feedback stays inside the visible glass, not the larger tap area.
    padding: var(--face-inset);
    border: 0;
    border-radius: 50%;
    background: content-box transparent;
    color: var(--foreground-color);
    cursor: pointer;
    transition: opacity 0.15s, background-color 0.15s;
    text-decoration: none;
    :global(svg) { width: var(--icon); height: var(--icon); }
    @media (pointer: coarse) {
      &.close-btn :global(svg) { width: 24px; height: 24px; }
    }
    &:disabled { opacity: 0.48; cursor: default; }
    &:enabled:active:not(.active) { background-color: var(--glass-pressed); }
    &:focus-visible { outline-color: currentColor; outline-offset: -5px; }
    &.active {
      background: var(--control-face);
      background-clip: content-box;
      padding: calc(var(--face-inset) + 2px);
      &:disabled { opacity: 0.8; }
      @media (forced-colors: active) { outline: 2px solid Highlight; }
    }
    @media (hover: hover) and (pointer: fine) {
      &:hover:not(:disabled, .active, :active) { background-color: var(--glass-line); }
    }
  }

  :global(.playback-tools) {
    .icon-btn {
      width: var(--tap);
      height: var(--tap);
      :global(svg) { width: var(--icon-small); height: var(--icon-small); }
    }
  }

  .chrome.tools-hidden {
    opacity: 0;
    pointer-events: none;
  }

  @keyframes enter { from { opacity: 0; } }
</style>
