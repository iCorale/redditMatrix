<script lang="ts">
  import Close from '~icons/mdi/close'
  import ChevronLeft from '~icons/mdi/chevron-left'
  import ChevronRight from '~icons/mdi/chevron-right'

  import { forgetSubreddit, recent, restoreSubreddit } from '@store/user'
  import { showToast } from '@store/toast.svelte'
  import { reducedMotion } from '@utils/motion'
  import { hueFor } from '@utils/subreddit'

  let { filter = '', onopen }: { filter?: string; onopen: (name: string) => void } = $props()
  let editing = $state(false)
  let rail = $state.raw<HTMLDivElement>()
  let canBack = $state(false)
  let canForward = $state(false)
  let lastFilter = ''

  const shown = $derived(filter ? recent.subreddits.filter(name => name.includes(filter)) : recent.subreddits)
  $effect(() => {
    if (!shown.length) editing = false
  })
  $effect(() => {
    // Reset the horizontal position after the filtered items are rendered.
    if (lastFilter === filter) return
    lastFilter = filter
    editing = false
    if (rail) rail.scrollLeft = 0
    measure()
  })

  function remove(name: string) {
    const index = recent.subreddits.indexOf(name)
    forgetSubreddit(name)
    showToast(`已移除 r/${name}`, {
      label: '撤销',
      run: () => restoreSubreddit(name, index)
    }, 4000)
  }

  function measure() {
    canBack = !!rail && rail.scrollLeft > 1
    canForward = !!rail && rail.scrollWidth - rail.clientWidth - rail.scrollLeft > 1
  }

  function observe(node: HTMLDivElement) {
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    observer.observe(node.firstElementChild!)
    return { destroy: () => observer.disconnect() }
  }

  // Native lazy loading can still fetch an entire short horizontal rail.
  function nearRail(img: HTMLImageElement, url: string) {
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return
      img.src = url
      observer.disconnect()
    }, { root: img.closest('.rail'), rootMargin: '0px 150px' })
    observer.observe(img)
    return { destroy: () => observer.disconnect() }
  }

  function page(dir: -1 | 1) {
    const reduced = reducedMotion()
    rail?.scrollBy({ left: dir * rail.clientWidth * 0.8, behavior: reduced ? 'auto' : 'smooth' })
  }
</script>

{#if shown.length}
  <section id="list" aria-label="最近">
    <div class="heading">
      <h2>最近</h2>
      <div class="tools">
        {#if canBack || canForward}
          <button type="button" class="arrow rm-press" aria-label="向左" disabled={!canBack} onclick={() => page(-1)}><ChevronLeft /></button>
          <button type="button" class="arrow rm-press" aria-label="向右" disabled={!canForward} onclick={() => page(1)}><ChevronRight /></button>
        {/if}
        <button type="button" class="edit" class:on={editing} aria-pressed={editing} onclick={() => (editing = !editing)}>
          {editing ? '完成' : '编辑'}
        </button>
      </div>
    </div>
    <div class="frame" class:back={canBack} class:forward={canForward}>
      <div class="rail" bind:this={rail} use:observe onscroll={measure}>
        <div class="track">
          {#each shown as name (name)}
            {@const image = recent.covers[name]}
            <div class="tile">
              <button type="button" class="cover" title="r/{name}" disabled={editing}
                style="--hue: {hueFor(name)}"
                onclick={() => onopen(name)}>
                <span class="letter" aria-hidden="true">{name.charAt(0).toUpperCase()}</span>
                {#if image}
                  {#key image}
                    <img use:nearRail={image} alt="" decoding="async" referrerpolicy="no-referrer"
                      onerror={e => e.currentTarget.setAttribute('hidden', '')} />
                  {/key}
                {/if}
                <span class="label"><span class="prefix">r/</span>{name}</span>
              </button>
              {#if editing}
                <button type="button" class="remove rm-press" aria-label={`移除 r/${name}`} onclick={() => remove(name)}>
                  <Close />
                </button>
              {/if}
            </div>
          {/each}
        </div>
      </div>
    </div>
  </section>
{/if}

<style lang="scss">
  .heading {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    margin: 0 var(--page-inset);
    min-height: var(--tap);
  }
  h2 {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 750;
    letter-spacing: -0.01em;
  }
  .tools {
    margin-left: auto;
    display: flex;
    align-items: center;
    gap: 0.3rem;
  }
  button {
    padding: 0;
    border: 0;
    background: transparent;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  button:disabled {
    cursor: default;
  }
  .arrow {
    display: none;
    place-items: center;
    width: 2rem;
    height: 2rem;
    border-radius: 50%;
    background: var(--surface-2);
    font-size: 1.2rem;
    &:disabled { opacity: 0.38; }
    &:enabled:hover { background: var(--surface-3); }
  }
  @media (hover: hover) and (pointer: fine) {
    .arrow { display: grid; }
  }
  .edit {
    min-height: var(--tap);
    padding: 0 0.85rem;
    border-radius: 999px;
    color: var(--home-secondary);
    font-size: var(--text-control);
    font-weight: 600;
    &:hover { color: var(--foreground-color); }
    &:active { background: var(--surface-2); }
    &.on {
      background: var(--accent-soft);
      color: var(--accent-color);
    }
  }
  .frame {
    position: relative;
    &::before, &::after {
      content: '';
      position: absolute;
      top: 0;
      bottom: 0;
      width: 2.4rem;
      z-index: 1;
      pointer-events: none;
      opacity: 0;
    }
    &::before {
      left: 0;
      background: linear-gradient(to right, var(--background-color), transparent);
    }
    &::after {
      right: 0;
      background: linear-gradient(to left, var(--background-color), transparent);
    }
    &.back::before, &.forward::after { opacity: 1; }
  }
  .rail {
    overflow-x: auto;
    scroll-snap-type: x proximity;
    scroll-padding: 0 0.75rem;
    scrollbar-width: none;
    &::-webkit-scrollbar { display: none; }
  }
  .track {
    display: flex;
    width: max-content;
    gap: 0.5rem;
    padding: 0.9rem 0.75rem 0.4rem;
  }
  .tile {
    position: relative;
    width: 8.25rem;
    scroll-snap-align: start;
  }
  .cover {
    position: relative;
    display: block;
    width: 100%;
    aspect-ratio: 3 / 4;
    overflow: hidden;
    border-radius: var(--radius-m);
    background: linear-gradient(150deg, hsl(var(--hue) 72% 52%), hsl(calc(var(--hue) + 48) 70% 30%));
    box-shadow: 0 10px 24px -14px rgb(var(--shadow-color) / 0.7);
    &:enabled:active img { scale: 1.04; }
    &:enabled:active::after { background-color: rgb(0 0 0 / 10%); }
    img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      transition: transform 0.5s var(--ease-out), scale var(--release-duration) var(--ease-out);
    }
    &::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(to top, rgb(0 0 0 / 0.72), transparent 52%);
    }
  }
  @media (hover: hover) and (pointer: fine) {
    .cover:enabled:hover img { transform: scale(1.06); }
  }
  .letter {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    padding-bottom: 1.6rem;
    color: rgb(255 255 255 / 0.92);
    font-size: 2.75rem;
    font-weight: 800;
    letter-spacing: -0.04em;
  }
  .label {
    position: absolute;
    left: 0.55rem;
    right: 0.55rem;
    bottom: 0.5rem;
    z-index: 1;
    overflow: hidden;
    color: #fff;
    font-size: 0.82rem;
    font-weight: 650;
    text-align: left;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .prefix {
    opacity: 0.72;
  }
  .remove {
    position: absolute;
    top: -0.75rem;
    right: -0.25rem;
    width: var(--tap);
    height: var(--tap);
    display: grid;
    place-items: center;
    border-radius: 50%;
    color: var(--background-color);
    font-size: 1rem;
    background: radial-gradient(circle, var(--foreground-color) 43%, var(--background-color) 45% 51%, transparent 53%);
  }
</style>
