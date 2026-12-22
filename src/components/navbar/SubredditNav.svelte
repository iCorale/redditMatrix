<script lang="ts">
  import { tick } from 'svelte'

  // icons
  import { measurement } from '@store/diagnostics.svelte'
  import ReportDialog from '../lightbox/ReportDialog.svelte'
  import Pulse from '~icons/mdi/pulse'
  import ArrowBack from '~icons/mdi/arrow-left'
  import Search from '~icons/mdi/magnify'
  import Select from '~icons/mdi/checkbox-multiple-marked-outline'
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

  async function moveRange(event: KeyboardEvent) {
    const delta = event.key === 'ArrowRight' || event.key === 'ArrowDown' ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0
    const group = event.currentTarget
    if (!delta || !(group instanceof HTMLElement)) return
    event.preventDefault()
    const index = TOP_RANGES.indexOf(ordering.topRange)
    const next = TOP_RANGES[(index + delta + TOP_RANGES.length) % TOP_RANGES.length]
    pickRange(next)
    await tick()
    group.querySelector<HTMLElement>('[aria-checked="true"]')?.focus()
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
          class="query"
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
      <button type="button" class="bar-btn" class:measuring={measurement.enabled}
        aria-label={measurement.enabled ? '换帖测量，已开启' : '换帖测量，已关闭'}
        title="换帖测量" aria-haspopup="dialog"
        onclick={feed.startReport}><Pulse /></button>
      {#if feed.hasPosts}
        <button
          type="button"
          class="bar-btn"
          data-select-posts
          aria-label="多选"
          title="多选"
          onclick={feed.startSelection}
        >
          <Select />
        </button>
      {/if}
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
      <div class="sorts" role="tablist" aria-label="排序">
        {#each SORTS as value (value)}
          <button
            type="button"
            role="tab"
            class="sort"
            class:active={ordering.sort === value}
            aria-selected={ordering.sort === value}
            title={sortLabels[value]}
            onclick={() => pickSort(value)}
          >
            {sortLabels[value]}
          </button>
        {/each}
      </div>
      {#if showRange}
        <div class="ranges" role="radiogroup" aria-label="时间范围" tabindex="-1" onkeydown={moveRange}>
          {#each TOP_RANGES as range (range)}
            <button
              type="button"
              role="radio"
              aria-checked={ordering.topRange === range}
              tabindex={ordering.topRange === range ? 0 : -1}
              onclick={() => pickRange(range)}
            >
              {rangeLabels[range]}
            </button>
          {/each}
        </div>
      {/if}
    </div>
  {/snippet}
</AppBar>

{#if feed.mode === 'report'}
  <ReportDialog onclose={feed.dismiss} />
{/if}

<style lang="scss">
  .bar-btn.measuring {
    position: relative;
    color: var(--accent-color);
    &::after {
      content: '';
      position: absolute;
      top: 0.45rem;
      right: 0.45rem;
      width: 0.375rem;
      height: 0.375rem;
      border-radius: 50%;
      background: currentColor;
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
    color: var(--muted-color);
    font-weight: 600;
  }
  .query {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    min-width: 0;
    max-width: max(6.5rem, 55%);
    flex: none;
    border: 0;
    border-radius: 999px;
    padding: 0.3rem 0.55rem;
    background: var(--accent-soft);
    color: var(--accent-color);
    font-size: 0.82rem;
    font-weight: 600;
    cursor: pointer;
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
        font-size: 0.9rem;
      }
      .query {
        max-width: 100%;
        min-height: 2rem;
        padding: 0.25rem 0.4rem;
        color: var(--foreground-color);
      }
    }
  }
  @media (max-width: 22.5rem) {
    .query :global(svg:first-child) {
      display: none;
    }
  }
  .below {
    max-width: 80rem;
    margin: 0 auto;
    padding: 0 0.75rem;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
  }
  .sorts {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    scrollbar-width: none;
    button:focus-visible {
      outline-offset: -3px;
      border-radius: 6px;
    }
    &::-webkit-scrollbar {
      display: none;
    }
  }
  .sort {
    flex: none;
    display: inline-flex;
    align-items: center;
    min-height: 44px;
    padding: 0 0.95rem;
    border: 0;
    position: relative;
    background: transparent;
    color: var(--muted-color);
    font-size: 0.88rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition:
      background 0.2s,
      color 0.2s,
      transform 0.15s var(--ease-spring);

    &:hover {
      color: var(--foreground-color);
    }
    &:active {
      transform: scale(0.96);
    }
    &.active {
      color: var(--foreground-color);
      &::after {
        content: '';
        position: absolute;
        inset: auto 18% 0;
        height: 3px;
        border-radius: 3px;
        background: var(--accent-color);
      }
    }
  }
  .ranges {
    display: flex;
    align-items: center;
    gap: 0.15rem;
    min-height: 44px;
    padding-bottom: 0.2rem;
    button {
      flex: 1 1 0;
      min-width: 0;
      min-height: 44px;
      padding: 0 0.15rem;
      position: relative;
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--muted-color);
      font: inherit;
      font-size: 0.82rem;
      font-weight: 600;
      white-space: nowrap;
      cursor: pointer;
      transition:
        color 0.2s,
        transform 0.15s var(--ease-spring);
      &:hover {
        color: var(--foreground-color);
      }
      &:active {
        transform: scale(0.96);
      }
      &:focus-visible {
        outline-offset: -3px;
      }
      &[aria-checked='true'] {
        color: var(--foreground-color);
        &::before {
          content: '';
          position: absolute;
          z-index: -1;
          inset: 7px 3px;
          border-radius: 999px;
          background: var(--surface-3);
        }
      }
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
      min-width: 2.25rem;
      padding: 0 0.25rem;
    }
  }
</style>
