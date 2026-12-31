<script lang="ts">
  import { tick } from 'svelte'
  import { lens } from '@components/GlassLens.svelte'
  import type { createPhotoZoom, PhotoView } from '@utils/viewer/photoZoom.svelte'
  import FitWidth from '~icons/mdi/arrow-expand-horizontal'

  let { zoom, view, hidden }: { zoom: ReturnType<typeof createPhotoZoom>; view: PhotoView; hidden: boolean } = $props()
  const { canRead, isZoomed, scaleLabel } = $derived(zoom.levels)
  const region = $derived(zoom.region)
  const vertical = $derived(region?.width === 1)
  const horizontal = $derived(region?.height === 1)
  const aspect = $derived(zoom.aspect)
  const mapWidth = $derived(Math.min(112, 88 * aspect))
  const mapHeight = $derived(mapWidth / aspect)
  let canvas = $state<HTMLCanvasElement>()
  let navigatorButton = $state<HTMLButtonElement>()

  async function read(event: MouseEvent) {
    zoom.readWidth()
    // The fitted button disappears. Keep keyboard input in the same viewer.
    if (event.detail) return
    await tick()
    if (document.activeElement === document.body) navigatorButton?.focus({ preventScroll: true })
  }

  // Only redraw if the fitted surface changes. Panning just moves the outline.
  $effect(() => {
    const image = view.image, map = canvas
    if (!image || !map || !view.loaded) return
    const density = Math.min(2, view.ratio)
    map.width = Math.max(1, Math.ceil(mapWidth * density))
    map.height = Math.max(1, Math.ceil(mapHeight * density))
    map.getContext('2d')?.drawImage(image, 0, 0, map.width, map.height)
    return () => { map.width = map.height = 0 }
  })

  function point(event: MouseEvent) {
    if (!event.detail) return zoom.locate(0.5, 0.5)
    const bounds = navigatorButton?.querySelector('.map')?.getBoundingClientRect()
    if (!bounds?.width || !bounds.height) return
    zoom.locate((event.clientX - bounds.left) / bounds.width, (event.clientY - bounds.top) / bounds.height)
  }

  function move(event: KeyboardEvent) {
    if (!region || event.altKey || event.ctrlKey || event.metaKey) return
    let x = region.left + region.width / 2, y = region.top + region.height / 2
    switch (event.key) {
      case 'Escape':
        navigatorButton?.closest<HTMLElement>('[role=dialog]')?.focus({ preventScroll: true })
        return
      case 'ArrowLeft': x -= region.width / 2; break
      case 'ArrowRight': x += region.width / 2; break
      case 'ArrowUp': y -= region.height / 2; break
      case 'ArrowDown': y += region.height / 2; break
      case 'Home': x = y = 0; break
      case 'End': x = y = 1; break
      default: return
    }
    event.preventDefault()
    zoom.locate(x, y)
  }
</script>

{#if !hidden && !isZoomed && canRead}
  <button class="read chrome rm-glass-before rm-press" {@attach lens} type="button"
    aria-label="适宽阅读" title="适宽阅读" data-zoom-action onclick={read}>
    <FitWidth /><span>适宽阅读</span>
  </button>
{:else if !hidden && isZoomed && region}
  <div class="guide chrome">
    {#if !vertical || !horizontal}
      <button type="button" class="locator" bind:this={navigatorButton} class:vertical class:horizontal
        title="点击定位 · 方向键移动 · 回车居中" aria-label="原图导航"
        data-zoom-action onclick={point} onkeydown={move}>
        <span class="map" aria-hidden="true">
          {#if !vertical && !horizontal}
            <canvas bind:this={canvas} style:width={mapWidth + 'px'} style:height={mapHeight + 'px'}></canvas>
          {/if}
          <span class="window" style:left={region.left * 100 + '%'} style:top={region.top * 100 + '%'}
            style:width={region.width * 100 + '%'} style:height={region.height * 100 + '%'}></span>
        </span>
      </button>
    {/if}
    <span class="ratio rm-glass rm-badge" aria-live="polite">{scaleLabel}</span>
  </div>
{/if}

<style>
  .read, .guide { position: fixed; z-index: 10; color: var(--foreground-color); }
  .read {
    top: var(--lb-top);
    left: calc(12px + env(safe-area-inset-left));
    display: flex;
    align-items: center;
    gap: 5px;
    padding: 0 calc(10px + var(--face-inset));
    height: var(--lb-btn);
    border: 0;
    border-radius: 999px;
    background: transparent content-box;
    cursor: pointer;
    font: 600 min(0.875rem, 15px)/1 var(--font-sans);
  }
  .read::before { inset: var(--face-inset); }
  .read :global(svg) { width: var(--icon-small); height: var(--icon-small); }
  .read:active { --glass-floor: 82%; }
  @media (pointer: coarse) {
    .read { left: calc(12px + env(safe-area-inset-left) + var(--lb-btn) + 4px); }
  }
  @media (max-width: 340px) {
    .read { padding-inline: calc(6px + var(--face-inset)); gap: 2px; font-size: 13px; }
  }
  :global(.overlay:has(.diagnostics)) .read { left: calc(204px + env(safe-area-inset-left)); }
  @media (max-width: 306px) {
    .read { padding: 0; min-width: var(--tap); justify-content: center; }
    .read span { display: none; }
  }
  @media (max-width: 640px) {
    :global(.overlay:has(.diagnostics)) .read {
      left: auto;
      top: 42%;
      right: calc(var(--lb-right) + var(--nav-space, 0px));
      padding: 0;
      min-width: var(--tap);
      justify-content: center;
    }
    :global(.overlay:has(.diagnostics)) .read span { display: none; }
    :global(.overlay:has(.diagnostics section)) .read { display: none; }
  }
  .guide {
    display: grid;
    justify-items: center;
    right: var(--lb-right);
    bottom: calc(12px + env(safe-area-inset-bottom));
    gap: 4px;
    pointer-events: none;
  }
  .ratio {
    font: 600 var(--text-meta)/1.5 var(--font-sans);
    font-variant-numeric: tabular-nums;
    border-radius: 999px;
    padding: 3px 8px;
  }
  .locator {
    pointer-events: auto;
    border: none;
    color: white;
    background: transparent;
    padding: 0;
    min-width: var(--tap);
    min-height: var(--tap);
    border-radius: var(--radius-s);
    display: grid;
    place-items: center;
    cursor: crosshair;
  }
  .map {
    position: relative;
    display: block;
    overflow: hidden;
    border-radius: 4px;
    background: #1e1e2180;
    box-shadow: 0 0 0 1px #ffffff80, 0 1px 4px #0006;
    pointer-events: none;
  }
  .map canvas { display: block; }
  .window {
    position: absolute;
    box-sizing: border-box;
    border: 1.5px solid currentColor;
    box-shadow: 0 0 0 1px #0006, 0 0 0 150px #0006;
  }
  .vertical .map { width: 6px; height: min(28dvh, 144px); }
  .horizontal .map { height: 6px; width: min(34vw, 144px); }
  .vertical .window, .horizontal .window { background: currentColor; border-radius: 3px; }
  .locator:active .window { color: var(--accent-color); }
  :global(.overlay:has(.detail-error, .diagnostics section)) .guide { display: none; }
  @media (hover: hover) and (pointer: fine) {
    .read:hover { --glass-floor: 70%; }
    .locator:hover .map { outline: 1px solid currentColor; }
  }
</style>
