<script lang="ts">
  import { onMount } from 'svelte'
  import Close from '~icons/mdi/close'
  import Check from '~icons/mdi/check'
  import { guardMediaTouch } from '@utils/actions'
  import type { PostIndex } from '@utils/viewer/posts'
  import { recentIndices } from '@utils/viewer/recent'
  import MeasureDialog from './MeasureDialog.svelte'
  import { createPickerPhotos } from './pickerPhotos'

  interface Props {
    catalog: PostIndex
    currentIndex: number
    offset: number
    mode: 'album' | 'recent'
    recent: readonly string[]
    seen?: ReadonlySet<string>
    inverse: boolean
    onchoose: (id: string) => void
    onclose: () => void
  }

  let { catalog, currentIndex, offset, mode, recent, seen, inverse, onchoose, onclose }: Props = $props()
  const seenId = $props.id()
  const album = $derived(mode === 'album')
  const heading = $derived(album ? '图集速览' : '本次回看')
  const indices = $derived(album ? catalog.members(currentIndex) : recentIndices(catalog, recent))
  const count = $derived(album && seen ? indices.filter(i => seen.has(catalog.media[i].id)).length : 0)
  const { draw, visibility } = createPickerPhotos()
  let list: HTMLDivElement

  // Centre only on opening. A late addition to this album should not
  // take over the user's subsequent scroll or keyboard selection.
  onMount(() => {
    const selected = list.querySelector<HTMLButtonElement>('[aria-current=true]')
    if (!selected) return
    selected.focus({ preventScroll: true })
    list.scrollTop = selected.offsetTop + (selected.offsetHeight - list.clientHeight) / 2
  })

  function move(event: KeyboardEvent, at: number) {
    const columns = getComputedStyle(list).gridTemplateColumns.split(' ').length
    let next: number
    switch (event.key) {
      case 'ArrowLeft': next = at - 1; break
      case 'ArrowRight': next = at + 1; break
      case 'ArrowUp': next = at - columns; break
      case 'ArrowDown': next = at + columns; break
      case 'Home': next = 0; break
      case 'End': next = indices.length - 1; break
      default: return
    }
    event.preventDefault()
    const target = list.children.item(next)
    if (target instanceof HTMLButtonElement) target.focus()
  }
</script>

<svelte:document onvisibilitychange={visibility} />

<MeasureDialog label={heading} {onclose}>
  <span hidden id={seenId}>{inverse ? '未刷过' : '刷过'}</span>
  <header>
    <h2>{heading}</h2>
    <span>{indices.length} 张{#if count} · 刷过 {count} 张{/if}</span>
    <button class="rm-glass-action rm-press" type="button" aria-label={'关闭' + heading} onclick={onclose}><Close /></button>
  </header>
  <div class="photo-picker media-surface" bind:this={list} use:guardMediaTouch>
    {#each indices as index, i (catalog.media[index].id)}
      {@const item = catalog.media[index]}
      {@const selected = index === currentIndex}
      {@const visited = album && seen?.has(item.id)}
      {@const marked = album && seen?.size && (inverse ? !visited : visited)}
      {@const post = offset + catalog.postOf[index] + 1}
      {@const position = !album && catalog.gallery(index)}
      {@const label = album ? `第 ${i + 1} 张` : `第 ${post} 帖` + (position ? `，第 ${position.at} 张` : '')}
      <button
        type="button" class="tile" aria-current={selected ? 'true' : undefined}
        data-seen={visited || undefined} aria-describedby={marked ? seenId : undefined}
        aria-label={label} title={item.title || label}
        onkeydown={event => move(event, i)} onclick={() => onchoose(item.id)}
      >
        <canvas width="0" height="0" aria-hidden="true" use:draw={item.fullUrl ?? item.url}></canvas>
        <span class="number" aria-hidden="true">
          {#if marked}<span class="rm-footprint-dot"></span>{/if}{album ? i + 1 : post}{position ? ' · ' + position.at : ''}
        </span>
        {#if selected}<span class="selected" aria-hidden="true"><Check /></span>{/if}
      </button>
    {:else}
      <p role="status">还没有可回看的图片</p>
    {/each}
  </div>
</MeasureDialog>

<style lang="scss">
  @media (width < 46rem) {
    :global(dialog:has(.photo-picker)) {
      height: fit-content;
      max-height: min(76dvh, 38rem);
    }
  }
  header {
    display: flex;
    align-items: center;
    gap: var(--space-s);
    margin-bottom: var(--space-s);
    h2 { margin: 0; font-size: 1.1rem; }
    span { font-size: var(--text-note); color: var(--muted-color); }
    h2, button { flex-shrink: 0; }
    button {
      margin-left: auto;
      width: var(--tap);
      display: grid;
      place-items: center;
      padding: 0;
      border-radius: 50%;
      :global(svg) { width: var(--icon); height: var(--icon); }
    }
  }
  .photo-picker {
    position: relative;
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 5.5rem), 1fr));
    grid-auto-rows: max-content;
    align-content: start;
    gap: var(--space-s);
    padding: var(--space-xs);
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    p { grid-column: 1 / -1; text-align: center; color: var(--muted-color); }
  }
  .tile {
    position: relative;
    width: 100%;
    aspect-ratio: 1;
    appearance: none;
    min-width: 0;
    min-height: var(--tap);
    isolation: isolate;
    cursor: pointer;
    padding: 0;
    border: 0;
    border-radius: var(--radius-s);
    background: var(--placeholder-color);
    overflow: hidden;
    scroll-margin-block: var(--space-xs);
    canvas {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      pointer-events: none;
      transition: scale var(--release-duration) var(--ease-out);
    }
    &:active canvas { scale: 0.96; transition-duration: var(--press-duration); }
    @media (hover: hover) {
      &:hover { outline: 1px solid var(--foreground-color); }
    }
    &[aria-current] {
      box-shadow: 0 0 0 2px var(--accent-color);
      &:focus-visible { outline-offset: -4px; }
    }
  }
  .number, .selected {
    position: absolute;
    display: grid;
    place-items: center;
    border-radius: 99px;
    pointer-events: none;
  }
  .number {
    display: inline-flex;
    gap: 0.2rem;
    align-items: center;
    inset-block-end: var(--space-xs);
    inset-inline-start: var(--space-xs);
    padding: 0.125rem 0.4rem;
    color: #fff;
    background: rgb(0 0 0 / 72%);
    font: 600 var(--text-meta)/1.35 var(--font-sans);
    font-variant-numeric: tabular-nums;
  }
  .selected {
    inset-block-start: var(--space-xs);
    inset-inline-end: var(--space-xs);
    width: 1.25rem;
    height: 1.25rem;
    background: var(--accent-color);
    color: var(--on-solid-accent);
  }
</style>
