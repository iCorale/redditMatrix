<script lang="ts">
  import { onDestroy } from 'svelte'
  import { glass, lens } from '@components/GlassLens.svelte'
  import { readPreference, writePreference } from '@utils/preferences'
  import { GALLERY_MODE } from '@utils/viewer/posts'
  import SegmentedChoice from '@components/SegmentedChoice.svelte'
  import PhotoBackdropSetting from '@components/PhotoBackdropSetting.svelte'
  import FootprintSetting from '@components/FootprintSetting.svelte'
  import { backdrop } from '@store/backdrop.svelte'
  import { columnOptions, gridColumns } from '@store/columns.svelte'
  import Check from '~icons/mdi/check'
  import { theme, DEFAULT_GLASS, solidText, ACCENTS, type Accent, type Scheme } from '@store/theme'

  let sampleWidth = $state(0)
  let expanded = $state(readPreference(GALLERY_MODE) === 'expanded')
  function setGallery(value: boolean) {
    expanded = value
    writePreference(GALLERY_MODE, value ? 'expanded' : 'collapsed')
  }

  let schemeGroup: { focusFirst(): void }

  function reset() {
    glass.preview = undefined
    theme.reset()
    setGallery(false)
    gridColumns.set('auto')
    backdrop.set('black')
    schemeGroup.focusFirst()
  }

  const schemes: { value: Scheme; label: string }[] = [
    { value: 'system', label: '跟随系统' },
    { value: 'dark', label: '深色' },
    { value: 'light', label: '浅色' }
  ]

  const accentNames: Record<Accent, string> = {
    rose: '玫瑰',
    violet: '紫罗兰',
    sky: '天空',
    lime: '荧光',
    amber: '琥珀'
  }

  const { scheme, accent: selected, customAccent } = $derived(theme.current)
  let slider: HTMLInputElement
  // A cancelled drag or navigation must not leave a temporary weight active.
  onDestroy(() => { glass.preview = undefined })

  const isDefault = $derived(glass.weight === DEFAULT_GLASS && scheme === 'system' && selected === 'rose' &&
    !customAccent && !expanded && gridColumns.value === 'auto' && backdrop.value === 'black')
</script>

<svelte:head><title>外观与浏览 · RMatrix</title></svelte:head>

<main>
  <section>
    <h2>配色模式</h2>
    <SegmentedChoice label="配色模式" options={schemes} value={scheme} onchange={theme.setScheme} bind:this={schemeGroup} />
  </section>

  <section>
    <div class="glass-title">
      <h2><label for="glass">玻璃厚度</label></h2>
      <button type="button" class="rm-plain" aria-label="重置玻璃厚度" disabled={glass.weight === DEFAULT_GLASS}
        onclick={() => { glass.preview = undefined; theme.setGlass(DEFAULT_GLASS); slider.focus() }}>重置</button>
    </div>
    <div class="glass-sample" bind:clientWidth={sampleWidth} style:--copy-width={sampleWidth + 'px'} aria-hidden="true">
      <span {@attach lens} class="rm-glass-before">液态玻璃</span>
    </div>
    <div class="level">
      通透
      <input type="range" id="glass" bind:this={slider} min="0" max="100" value={glass.weight}
        oninput={event => {
          const value = event.currentTarget.valueAsNumber
          glass.preview = value === (theme.current.glass ?? DEFAULT_GLASS) ? undefined : value
        }}
        onblur={() => glass.preview = undefined}
        onpointercancel={() => glass.preview = undefined}
        onchange={event => { theme.setGlass(event.currentTarget.valueAsNumber); glass.preview = undefined }} />
      厚实
    </div>
    <p class="solid-note">当前显示设置或浏览器使用不透明背景，已保留你的选择。</p>
  </section>

  <section>
    <h2>强调色</h2>
    <p class="hint">自定义颜色会随明暗模式调整亮度，保留你选的原色。</p>
    <div class="swatches">
      {#each ACCENTS as accent (accent)}
        <button
          type="button"
          class="swatch"
          data-accent={accent}
          aria-pressed={!customAccent && selected === accent}
          class:active={!customAccent && selected === accent}
          onclick={() => theme.setAccent(accent)}
        >
          <span class="dot">
            {#if !customAccent && selected === accent}<Check />{/if}
          </span>
          {accentNames[accent]}
        </button>
      {/each}
      <label class="swatch" class:active={!!customAccent}>
        <span
          class="dot"
          class:rainbow={!customAccent}
          style={customAccent ? `background:${customAccent};color:${solidText(customAccent)}` : undefined}
        >
          {#if customAccent}<Check />{/if}
          <input type="color" value={customAccent || '#ff4d8d'} oninput={event => theme.setCustom(event.currentTarget.value)} />
        </span>
        自定义
      </label>
    </div>
  </section>

  <section>
    <h2>瀑布流列数</h2>
    <p class="hint">自动按可用宽度排版，也可以在版块顶栏随时切换。</p>
    <SegmentedChoice label="瀑布流列数" options={columnOptions} value={gridColumns.value} onchange={gridColumns.set} />
  </section>

  <section>
    <h2>图集展示</h2>
    <p class="hint">{expanded ? '每张图片单独展示，点按可直接查看。' : '只显示封面和张数，再次打开时接着看。'}</p>
    <SegmentedChoice label="图集展示" value={expanded} onchange={setGallery}
      options={[{ value: false, label: '折叠图集' }, { value: true, label: '展开图集' }]} />
  </section>

  <PhotoBackdropSetting />
  <FootprintSetting />

  <section class="preview">
    <h2>外观预览</h2>
    <div class="sample" aria-hidden="true">
      <div class="tiles" class:expanded class:double={gridColumns.value === 'double'} class:single={gridColumns.value === 'single'}>
        {#each [1, 2, 3] as index}
          <span class="tile">{index}</span>
        {/each}
      </div>
      <span>{expanded ? '3 张独立图片' : '1 组 · 3 张图片'} · {columnOptions.find(o => o.value === gridColumns.value)?.label}</span>
    </div>
  </section>

  {#if !isDefault}
    <button type="button" class="reset rm-pill" onclick={reset}>恢复默认</button>
  {/if}
</main>

<style lang="scss">
  main {
    max-width: 36rem;
    margin: 0 auto;
    padding: 1.25rem 1rem 4rem;
    display: flex;
    flex-direction: column;
    gap: 1.75rem;
  }
  h2 {
    margin: 0 0 0.75rem;
    font-size: 0.8rem;
    font-weight: 700;
    letter-spacing: 0.08em;
    color: var(--muted-color);
  }
  .hint {
    margin: -0.4rem 0 0.9rem;
    font-size: var(--text-note);
    color: var(--muted-color);
  }
  .glass-title, .level {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.8rem;
    color: var(--muted-color);
    font-size: var(--text-note);
  }
  .glass-title {
    margin-top: -0.6rem;
    h2 { margin: 0; }
    button {
      border-radius: 999px;
      padding-inline: var(--space-s);
      min-width: var(--tap);
      &:disabled { opacity: 0.5; cursor: default; }
    }
  }
  .glass-sample {
    --glass-floor: 50%;
    display: grid;
    place-items: center;
    height: 6rem;
    border-radius: 1.3rem;
    background: var(--sample);
    --sample: radial-gradient(circle at 67% 82%, #ffce88 0 20%, transparent 20.5%),
      linear-gradient(130deg, #204962, #65b8c4 48%, #e38b70 48%, #904669);
    span {
      position: relative;
      border-radius: 999px;
      padding: 0.85rem 2rem;
      font-weight: 650;
      isolation: isolate;
      @supports (-webkit-backdrop-filter: blur(1px)) {
        &::after {
          content: '';
          background: var(--sample);
          background-size: var(--copy-width) 6rem;
          background-position: center;
          clip-path: inset(0 round 999px);
        }
      }
    }
  }
  .level input {
    flex: 1;
    min-width: 0;
    height: var(--tap);
    margin: 0;
    accent-color: var(--foreground-color);
    cursor: pointer;
  }
  @media (forced-colors: none) {
    .level input {
      appearance: none;
      background: linear-gradient(var(--glass-line), var(--glass-line)) center / 100% 4px no-repeat;
      @mixin thumb {
        appearance: none;
        width: 34px;
        height: 25px;
        border-radius: 20px;
        border: 0;
        background: #fff;
        box-shadow: 0 1px 3px #0002, 0 3px 10px #0002;
        transition: scale 300ms var(--ease-spring);
      }
      &::-webkit-slider-thumb { @include thumb; }
      &::-moz-range-thumb { @include thumb; }
      @media (hover: hover) and (pointer: fine) {
        &:hover::-webkit-slider-thumb { scale: 1.06; }
        &:hover::-moz-range-thumb { scale: 1.06; }
      }
      &:active::-webkit-slider-thumb { scale: 1.14 1.06; }
      &:active::-moz-range-thumb { scale: 1.14 1.06; }
    }
  }
  .solid-note { margin: 0; color: var(--muted-color); font-size: var(--text-note); }
  @supports ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
    .solid-note { display: none; }
    @media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active) {
      .solid-note { display: block; }
    }
  }
  .swatches {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(5.5rem, 1fr));
    gap: 0.6rem;
  }
  .swatch {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.5rem;
    padding: 0.85rem 0.25rem 0.7rem;
    border: 1px solid transparent;
    border-radius: var(--radius-m);
    background: var(--surface-1);
    color: var(--muted-color);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    transition: background 150ms, border-color 150ms;
    @media (hover: hover) and (pointer: fine) {
      &:hover .dot { scale: 1.06; }
    }
    &:active .dot { scale: 0.9; }
    &:has(input:focus-visible) {
      outline: 2px solid var(--accent-color);
      outline-offset: 2px;
    }
    &.active {
      border-color: var(--accent-soft);
      background: var(--control-face);
      box-shadow: var(--control-shadow);
      color: var(--foreground-color);
    }
  }
  .dot {
    position: relative;
    display: grid;
    place-items: center;
    width: 2.4rem;
    height: 2.4rem;
    border-radius: 50%;
    background: var(--accent-gradient);
    color: #111114;
    font-size: 1.2rem;
    overflow: hidden;
    box-shadow: inset 0 1px 2px #fff8, inset 0 -2px 4px #0001, 0 2px 5px #0002;
    transition: scale 180ms var(--ease-spring);
    &.rainbow {
      background: conic-gradient(#ff4d8d, #fbbf24, #d4ff3a, #38bdf8, #a78bfa, #ff4d8d);
    }
    input {
      position: absolute;
      inset: 0;
      opacity: 0;
      cursor: pointer;
    }
  }
  /* Show each preset in its own colours, whatever is active. */
  .swatch[data-accent] .dot {
    background: linear-gradient(120deg, var(--swatch-a), var(--swatch-b));
  }
  .swatch[data-accent='rose'] { --swatch-a: #ff4d8d; --swatch-b: #ff9a62; }
  .swatch[data-accent='violet'] { --swatch-a: #a78bfa; --swatch-b: #f472b6; }
  .swatch[data-accent='sky'] { --swatch-a: #38bdf8; --swatch-b: #818cf8; }
  .swatch[data-accent='lime'] { --swatch-a: #d4ff3a; --swatch-b: #5eead4; }
  .swatch[data-accent='amber'] { --swatch-a: #fbbf24; --swatch-b: #fb7185; }

  .sample {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 1rem;
    padding: 1rem;
    border-radius: var(--radius-m);
    background: var(--surface-1);
    font-size: 0.88rem;
    font-weight: 600;
  }
  .tiles {
    display: grid;
    gap: 4px;
    grid-auto-flow: column;
    &.expanded.single, &.expanded.double { grid-auto-flow: row; }
    &.expanded.double { grid-template-columns: repeat(2, auto); }
    &:not(.expanded) {
      padding-right: 16px;
      .tile {
        grid-area: 1 / 1;
        &:first-child { z-index: 2; }
        &:nth-child(2) { z-index: 1; transform: translateX(8px) scale(0.9); }
        &:last-child { transform: translateX(16px) scale(0.8); }
      }
    }
  }
  .tile {
    display: grid;
    place-items: center;
    width: 2.25rem;
    height: 2.75rem;
    border-radius: 6px;
    border: 1px solid var(--surface-1);
    background: var(--accent-color);
    color: var(--on-solid-accent);
    &:nth-child(2) { background: color-mix(in srgb, var(--accent-color) 78%, var(--foreground-color)); }
    &:last-child { background: var(--foreground-color); color: var(--background-color); }
  }
  .reset {
    min-height: max(var(--tap), 2.75rem);
    align-self: center;
    padding: 0.65rem 1.3rem;
    font-size: var(--text-control);
    font-weight: 600;
  }
</style>
