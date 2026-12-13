<script lang="ts">
  // icons
  import ArrowBack from '~icons/mdi/arrow-left'
  import Search from '~icons/mdi/magnify'
  import Select from '~icons/mdi/checkbox-multiple-marked-outline'
  import Close from '~icons/mdi/close'
  import StarOutline from '~icons/mdi/star-four-points-outline'
  import Fire from '~icons/mdi/fire'
  import ClockOutline from '~icons/mdi/clock-outline'
  import TrophyOutline from '~icons/mdi/trophy-outline'
  import TrendingUp from '~icons/mdi/trending-up'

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

  const sortOptions: Record<SortType, { label: string; icon: typeof StarOutline }> = {
    best: { label: '最佳', icon: StarOutline },
    hot: { label: '热门', icon: Fire },
    new: { label: '新', icon: ClockOutline },
    top: { label: '最受欢迎', icon: TrophyOutline },
    rising: { label: '热度增加', icon: TrendingUp }
  }

  const rangeLabels: Record<TopRange, string> = {
    hour: '现在',
    day: '今天',
    week: '本周',
    month: '本月',
    year: '今年',
    all: '所有时间'
  }

  function pickSort(value: SortType) {
    if (ordering.sort === value) {
      feed.requestRefresh()
    } else {
      ordering.chooseSort(navigation.route.subreddit, value)
    }
  }

  function pickRange(value: TopRange) {
    if (ordering.topRange === value) return
    ordering.chooseTopRange(value)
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
      <div class="sorts" role="tablist">
        {#each SORTS as value (value)}
          {@const option = sortOptions[value]}
          <button
            type="button"
            role="tab"
            class="sort"
            class:active={ordering.sort === value}
            aria-selected={ordering.sort === value}
            title={ordering.sort === value ? '再点一次刷新' : option.label}
            onclick={() => pickSort(value)}
          >
            <option.icon />
            {option.label}
          </button>
        {/each}
      </div>
      {#if showRange}
        <div class="ranges">
          {#each TOP_RANGES as range (range)}
            <button
              type="button"
              class="range"
              class:active={ordering.topRange === range}
              aria-pressed={ordering.topRange === range}
              title={range === 'hour' ? '过去一小时' : undefined}
              onclick={() => pickRange(range)}>{rangeLabels[range]}</button
            >
          {/each}
        </div>
      {/if}
    </div>
  {/snippet}
</AppBar>

<style lang="scss">
  .title {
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

  .below {
    max-width: 80rem;
    margin: 0 auto;
    padding: 0 0.75rem 0.6rem;
    box-sizing: border-box;
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }
  .sorts,
  .ranges {
    display: flex;
    gap: 0.35rem;
    overflow-x: auto;
    padding-bottom: 8px;
    margin-bottom: -8px;
    scrollbar-width: none;
    &::-webkit-scrollbar {
      display: none;
    }
  }
  .sort {
    flex: none;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    height: 2.15rem;
    padding: 0 0.95rem;
    border: 0;
    border-radius: 999px;
    background: var(--surface-2);
    color: var(--muted-color);
    font-size: 0.88rem;
    font-weight: 600;
    cursor: pointer;
    white-space: nowrap;
    transition:
      background 0.2s,
      color 0.2s,
      transform 0.15s var(--ease-spring);
    :global(svg) {
      font-size: 1rem;
    }
    &:hover {
      color: var(--foreground-color);
    }
    &:active {
      transform: scale(0.96);
    }
    &.active {
      background: var(--accent-gradient);
      color: var(--on-accent);
      box-shadow: 0 6px 18px -6px var(--accent-color);
    }
  }
  .range {
    flex: none;
    height: 1.75rem;
    padding: 0 0.75rem;
    border: 1px solid var(--line-color);
    border-radius: 999px;
    background: transparent;
    color: var(--muted-color);
    font-size: 0.8rem;
    font-weight: 600;
    cursor: pointer;
    &.active {
      border-color: var(--accent-color);
      color: var(--accent-color);
      background: var(--accent-soft);
    }
  }
  @media (max-width: 32rem) {
    .sort,
    .range {
      flex: 1 0 auto;
      justify-content: center;
      min-width: 2.25rem;
      padding: 0 0.25rem;
      gap: 0.2rem;
    }
  }
  @media (max-width: 24rem) {
    .sort :global(svg) {
      display: none;
    }
  }
</style>
