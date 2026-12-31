<script lang="ts">
  import { indicator } from '../choiceIndicator'
  import { choiceIndex } from '../choiceKeyboard'

  // icons
  import { measurement } from '@store/diagnostics.svelte'
  import { columnOptions, gridColumns } from '@store/columns.svelte'
  import Grid from '~icons/mdi/view-dashboard-outline'
  import Single from '~icons/mdi/view-agenda-outline'
  import ReportDialog from '../lightbox/ReportDialog.svelte'
  import Pulse from '~icons/mdi/pulse'
  import ArrowBack from '~icons/mdi/arrow-left'
  import Search from '~icons/mdi/magnify'
  import Close from '~icons/mdi/close'

  // components
  import AppBar from './AppBar.svelte'

  // props/stores
  import { feedControls } from '@store/feed.svelte'
  import { useNavigation } from '@utils/navigation.svelte'
  import { feedPath } from '@utils/routes'
  import { SORTS, TOP_RANGES, type SortType, type TopRange } from '@utils/feed/model'

  let { onsearch }: { onsearch: () => void } = $props()
  const navigation = useNavigation()
  const feed = feedControls()
  const { ordering } = feed

  const sortLabels: Record<SortType, string> = {
    best: '最佳',
    hot: '热门',
    new: '最新',
    top: '最受欢迎',
    rising: '上升中'
  }

  const rangeLabels: Record<TopRange, string> = {
    hour: '现在',
    day: '今天',
    week: '本周',
    month: '本月',
    year: '今年',
    all: '全部'
  }

  function pickSort(value: SortType) {
    if (ordering.sort === value) return
    ordering.chooseSort(navigation.route.subreddit, value)
  }

  function pickRange(value: TopRange) {
    if (ordering.topRange === value) return
    ordering.chooseTopRange(value)
  }

  // Tabs use manual activation so exploring them never starts a request.
  let focusedSort = $derived(ordering.sort)
  function moveSort(event: KeyboardEvent, index: number) {
    const next = choiceIndex(event, index, SORTS.length, true)
    if (next == null || !(event.currentTarget instanceof HTMLElement)) return
    focusedSort = SORTS[next]
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }

  function moveRange(event: KeyboardEvent) {
    const next = choiceIndex(event, TOP_RANGES.indexOf(ordering.topRange), TOP_RANGES.length)
    if (next == null || !(event.currentTarget instanceof HTMLElement)) return
    event.currentTarget.querySelectorAll('button')[next]?.focus()
    pickRange(TOP_RANGES[next])
  }

  const searching = $derived(!!navigation.route.q)
  const showRange = $derived(ordering.sort === 'top' && !searching)
</script>

<AppBar>
  {#snippet lead()}
    <button
      type="button"
      class="bar-btn"
      aria-label="回到首页"
      title="回到首页"
      onclick={() => navigation.navigate('/')}
    >
      <ArrowBack />
    </button>
  {/snippet}
  {#snippet title()}
    <div class="title">
      <span class="name"><span class="prefix">r/</span>{navigation.route.subreddit}</span>
      {#if searching}
        <button
          type="button"
          class="query rm-pill rm-press"
          title="清除搜索"
          aria-label={`清除搜索：${navigation.route.q}`}
          onclick={() => navigation.navigate(feedPath(navigation.route.subreddit))}
        >
          <Search />
          <span>{navigation.route.q}</span>
          <Close />
        </button>
      {/if}
    </div>
  {/snippet}
  {#snippet actions()}
    <div class:stacked={searching} class="tools">
      <label class="columns" class:double={gridColumns.value === 'double'} title="瀑布流列数">
        {#if gridColumns.value === 'auto'}<Grid />{:else}<Single />{/if}
        <select aria-label="瀑布流列数" value={gridColumns.value}
          onpointerdown={feed.cancelPendingViewer}
          onchange={event => gridColumns.set(columnOptions[event.currentTarget.selectedIndex].value)}>
          {#each columnOptions as option (option.value)}
            <option value={option.value}>{option.label}</option>
          {/each}
        </select>
      </label>
      <button type="button" class="bar-btn" class:measuring={measurement.enabled}
        aria-label={measurement.enabled ? '换帖测量，已开启' : '换帖测量，已关闭'}
        title="换帖测量" aria-haspopup="dialog"
        onclick={feed.startReport}><Pulse /></button>
    </div>
      <button
        type="button"
        class="bar-btn"
        aria-label="在版块内搜索"
        title="在版块内搜索（/）"
        onclick={onsearch}
      >
        <Search />
      </button>
  {/snippet}

  {#snippet below()}
    <div class="below">
      <div class="sorts rm-choices" role="tablist" aria-label="排序"
        onfocusout={event => {
          if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) focusedSort = ordering.sort
        }}>
        {#each SORTS as value, index (value)}
          <button
            type="button"
            role="tab"
            class="sort"
            class:active={ordering.sort === value}
            aria-selected={ordering.sort === value}
            tabindex={focusedSort === value ? 0 : -1}
            onkeydown={event => moveSort(event, index)}
            title={sortLabels[value]}
            onclick={() => pickSort(value)}
          >
            {sortLabels[value]}
          </button>
        {/each}
        <span class="indicator" aria-hidden="true" {@attach indicator}></span>
      </div>
      {#if showRange}
        <div class="ranges rm-choices" role="radiogroup" aria-label="时间范围" tabindex="-1" onkeydown={moveRange}>
          {#each TOP_RANGES as range (range)}
            <button
              type="button"
              role="radio"
              class:active={ordering.topRange === range}
              aria-checked={ordering.topRange === range}
              tabindex={ordering.topRange === range ? 0 : -1}
              onclick={() => pickRange(range)}
            >
              {rangeLabels[range]}
            </button>
          {/each}
          <span class="indicator" aria-hidden="true" {@attach indicator}></span>
        </div>
      {/if}
    </div>
    {#if feed.refreshing && feed.hasPosts}
      <span class="refresh rm-notice rm-glass" role="status">正在刷新…</span>
    {/if}
  {/snippet}
</AppBar>

{#if feed.mode === 'report'}
  <ReportDialog onclose={feed.dismiss} />
{/if}

<style lang="scss">
  .tools { display: flex; }
  @media (max-width: 22.5rem) {
    .tools.stacked { flex-direction: column; }
  }
  .columns {
    position: relative;
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    font-size: 1.35rem;
    border-radius: 50%;
    &.double :global(svg) { rotate: 90deg; }
    @media (hover: hover) {
      &:hover { background: var(--glass-line); }
    }
    &:active { background: color-mix(in srgb, currentColor 20%, transparent); }
    &:has(:focus-visible) { outline: 2px solid currentColor; outline-offset: -3px; }
    select {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      opacity: 0;
      cursor: pointer;
      font-size: 1rem;
    }
  }
  .bar-btn.measuring {
    position: relative;
    &::after {
      content: '';
      position: absolute;
      top: 0.45rem;
      right: 0.45rem;
      width: 0.375rem;
      height: 0.375rem;
      border-radius: 50%;
      background: var(--accent-color);
    }
  }
  .title {
    box-sizing: border-box;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 0.6rem;
    min-width: 0;
    padding-left: 0.15rem;
  }
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .prefix {
    opacity: 0.85;
    font-weight: 600;
  }
  .query {
    position: relative;
    &::after {
      content: '';
      position: absolute;
      inset: calc((100% - var(--tap)) / 2) 0;
    }
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    max-width: max(6.5rem, 55%);
    flex: none;
    padding: 0.3rem 0.55rem;
    font-size: 0.82rem;
    font-weight: 600;
    span {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
    :global(svg) {
      flex: none;
      font-size: 0.95rem;
    }
  }

  @media (max-width: 36rem) {
    .title:has(.query) {
      flex-direction: column;
      gap: 0.15rem;
      align-items: flex-start;
      padding-block: 0.375rem;
      .name {
        max-width: 100%;
        font-size: var(--text-control);
      }
      .query {
        max-width: 100%;
        min-height: 2rem;
        padding: 0.25rem 0.4rem;
      }
    }
  }
  @media (max-width: 22.5rem) {
    .query :global(svg:first-child) {
      display: none;
    }
  }
  // Follow the header through height changes without moving the grid.
  .refresh {
    position: absolute;
    top: calc(100% + 0.5rem);
    left: 50%;
    transform: translateX(-50%);
    pointer-events: none;
    width: max-content;
  }
  :global(header.hidden:not(:has(:focus-visible))) .refresh {
    margin-top: calc(10px + env(safe-area-inset-top));
  }
  .below {
    max-width: 80rem;
    margin: 0 auto;
    padding: 0 0.75rem;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }
  .sorts, .ranges {
    position: relative;
    display: flex;
    overflow-x: auto;
    scrollbar-width: none;
    &::-webkit-scrollbar { display: none; }

    button {
      position: relative;
      z-index: 1;
      min-height: var(--tap);
      background: transparent;
      border: 0;
      border-radius: 999px;
      color: color-mix(in srgb, var(--foreground-color) 96%, var(--background-color));
      font-weight: 600;
      text-shadow: var(--glass-text-shadow);
      white-space: nowrap;
      cursor: pointer;
      &:focus-visible { outline-offset: -3px; }

      @media (hover: hover) { &:hover { color: var(--foreground-color); } }
      &.active {
        color: var(--foreground-color);
        font-weight: 750;
      }
    }
  }
  .sorts { gap: 0.35rem; }
  .sort {
    flex: none;
    display: inline-flex;
    align-items: center;
    padding: 0 0.95rem;
    font-size: 0.88rem;
  }
  .ranges {
    gap: 0.15rem;
    --choice-color: light-dark(#ffffff60, #ffffff12);
    margin-bottom: 0.2rem;
    button {
      flex: 1 0 auto;
      min-width: var(--tap);
      padding: 0 0.15rem;
      font-size: 0.82rem;
    }
  }
  @media (min-width: 36.0625rem) {
    .ranges button {
      flex: none;
      padding: 0 0.85rem;
    }
  }
  @media (max-width: 36rem) {
    .sort {
      flex: 1 0 auto;
      justify-content: center;
      min-width: var(--tap);
      padding: 0 0.25rem;
    }
  }
  @media (max-width: 22.5rem) {
    .below { padding-inline: 0.5rem; }
    .sorts { gap: 0.15rem; }
    .sort { padding-inline: 0.15rem; }
  }
</style>
