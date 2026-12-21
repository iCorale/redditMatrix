<script lang="ts">
  import { readPreference, writePreference } from '@utils/preferences'
  import { GALLERY_MODE } from '@utils/viewer/posts'
  import { measurement } from '@store/diagnostics.svelte'
  import SegmentedChoice from '@components/SegmentedChoice.svelte'
  import Check from '~icons/mdi/check'
  import { theme, solidText, ACCENTS, type Accent, type Scheme } from '@store/theme'

  let expanded = $state(readPreference(GALLERY_MODE) === 'expanded')
  function setGallery(value: boolean) {
    expanded = value
    writePreference(GALLERY_MODE, value ? 'expanded' : 'collapsed')
  }

  let schemeGroup: { focusFirst(): void }

  function reset() {
    theme.reset()
    setGallery(false)
    measurement.set(false)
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
  const isDefault = $derived(scheme === 'system' && selected === 'rose' && !customAccent && !expanded && !measurement.enabled)
</script>

<svelte:head><title>外观与浏览 · RMatrix</title></svelte:head>

<main>
  <section>
    <h2>配色模式</h2>
    <SegmentedChoice label="配色模式" options={schemes} value={scheme} onchange={theme.setScheme} bind:this={schemeGroup} />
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
    <h2>图集展示</h2>
    <p class="hint">{expanded ? '每张图片单独展示，可以逐张多选。' : '只显示首图，多选时选中整组。'}</p>
    <SegmentedChoice label="图集展示" value={expanded} onchange={setGallery}
      options={[{ value: false, label: '折叠图集' }, { value: true, label: '展开图集' }]} />
  </section>

  <section class="preview">
    <h2>外观预览</h2>
    <div class="sample" aria-hidden="true">
      <div class="tiles" class:expanded>
        {#each [1, 2, 3] as index}
          <span class="tile">{index}</span>
        {/each}
      </div>
      <span>{expanded ? '3 张独立图片' : '1 组 · 3 张图片'}</span>
    </div>
  </section>

  <section>
    <h2>换帖测量</h2>
    <p class="hint">{measurement.enabled ? '灯箱顶部显示换帖耗时。仅当前标签页有效。' : '排查卡顿时打开。关闭后不影响浏览。'}</p>
    <SegmentedChoice label="换帖测量" value={measurement.enabled} onchange={measurement.set}
      options={[{ value: false, label: '关闭' }, { value: true, label: '开启' }]} />
  </section>

  {#if !isDefault}
    <button type="button" class="reset" onclick={reset}>恢复默认</button>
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
    font-size: 0.85rem;
    color: var(--muted-color);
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
    border: 1px solid var(--line-color);
    border-radius: var(--radius-m);
    background: var(--surface-1);
    color: var(--muted-color);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
    &:has(input:focus-visible) {
      outline: 2px solid var(--accent-color);
      outline-offset: 2px;
    }
    &.active {
      border-color: var(--foreground-color);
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
    color: #fff;
    font-size: 1.2rem;
    overflow: hidden;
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
  .swatch[data-accent='lime'] .dot { color: #111; }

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
    min-height: 2.75rem;
    align-self: center;
    border: 0;
    border-radius: 999px;
    padding: 0.65rem 1.3rem;
    background: var(--surface-2);
    color: var(--foreground-color);
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
  }
</style>
