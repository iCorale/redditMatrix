<script lang="ts">
  import Grid from '@components/Grid.svelte'
  import ImageOff from '~icons/mdi/image-off-outline'
  import CloudOff from '~icons/mdi/cloud-off-outline'
  import { useNavigation } from '@utils/navigation.svelte'
  import { feedPath } from '@utils/routes'
  import { savedSort } from '@store/ordering.svelte'
  import { feedControls } from '@store/feed.svelte'
  import { createListing, type FeedSource } from '@store/listing.svelte'
  import type { PageIntent } from '@utils/feed/paging'
  import type { GridPosition } from '@utils/feed/position'
  import { rememberCover, rememberSubreddit } from '@store/user'
  import { showToast } from '@store/toast.svelte'
  import { getPosts } from '@utils/api'
  import type { SortType, TopRange } from '@utils/feed/model'
  import { readPreference, writePreference } from '@utils/preferences'
  import { onDestroy, onMount, untrack } from 'svelte'

  const navigation = useNavigation()

  let grid = $state.raw<ReturnType<typeof Grid>>()
  let position = $state.raw<GridPosition>()
  let entry = ''
  let source: FeedSource | undefined
  let revision = $state(0)
  const feed = feedControls()
  const { ordering, visits: { readVisit, saveVisit } } = feed
  const listing = createListing(
    ({ subreddit, query, sort, range }, after, signal) => getPosts(subreddit, query, after, sort, range, signal),
    resetAfterRefresh, count => grid?.prepareTrim(count) ?? false
  )
  let coverRank = Infinity
  const HINT_KEY = 'redditMatrix:hint:longpress'
  let hintTimer: ReturnType<typeof setTimeout> | undefined

  let destination: ReturnType<typeof readVisit>

  // Read the destination first. Saving the departing feed may evict exactly
  // the visit that Back or clearing a search is about to restore.
  navigation.beforeNavigate(next => {
    const clearing = source?.subreddit === next.subreddit && !!source.query && !next.q
    destination = next.kind === 'feed' ? readVisit(next.entry, next.subreddit, next.q, clearing) : undefined

    // Capture before the header changes height or the grid is destroyed.
    // An empty or failed first page also supersedes the previous sort. Back
    // must restore its phase, including the requirement for a fresh gesture.
    if (grid && source) {
      saveVisit(entry, { source, list, coverRank, position: grid.capturePosition() })
    }
  })

  function switchFeed(route: typeof navigation.route, order: SortType, span: TopRange) {
    const { subreddit, q: query } = route
    const navigating = entry !== route.entry || source?.subreddit !== subreddit || source.query !== query
    let saved: ReturnType<typeof readVisit>
    if (navigating) {
      entry = route.entry
      // A newly mounted feed has no outgoing page to capture its destination.
      saved = source ? destination : readVisit(entry, subreddit, query, false)
      destination = undefined
      // Back/Forward belongs to the original sort, even if the user chose
      // another one while searching. Do not rewrite their saved preference.
      order = saved?.source.sort ?? (source?.subreddit === subreddit ? order : savedSort(subreddit))
      span = saved?.source.range ?? span
      ordering.restore(order, span)
    }
    const range = order === 'top' && !query ? span : undefined
    if (!navigating && source?.sort === order && source.range === range) return
    // The layout resets the toolbar on navigation. Only a local sort or
    // range change needs a reset here, never the initial mount.
    if (!navigating) {
      // A pending restore owns a history entry even before its module loads.
      // Consume it before the replacement grid can resume the old request.
      grid?.cancelPendingViewer()
      feed.dismiss()
    }
    source = { subreddit, query, sort: order, range }
    clearTimeout(hintTimer)
    revision++
    listing.reset(source, saved?.list)
    position = saved?.position
    coverRank = saved?.coverRank ?? Infinity
    window.scrollTo(0, 0)
  }

  $effect.pre(() => {
    const route = navigation.route
    const { sort, topRange } = ordering
    // Restoring a saved visit writes sorting and grid state. Only navigation
    // and explicit ordering changes should trigger the next switch.
    if (route.kind === 'feed') untrack(() => switchFeed(route, sort, topRange))
  })
  const list = $derived(listing.list)
  const busy = $derived(listing.busy)
  const refreshing = $derived(busy === 'refresh')
  const offset = $derived(list.offset ?? 0)
  const feedDone = $derived(list.phase === 'ended')
  const failed = $derived(list.phase === 'failed')
  const repeated = $derived(list.phase === 'repeated')
  const empty = $derived(list.posts.length === 0)

  function resetAfterRefresh() {
    feed.dismiss()
    position = undefined
    revision++
    coverRank = Infinity
    window.scrollTo(0, 0)
  }

  async function loadPage(intent: PageIntent) {
    const active = source
    if (intent === 'refresh') {
      grid?.cancelPendingViewer()
      clearTimeout(hintTimer)
    }
    const result = await listing.load(intent)
    if (!result || active !== source) return
    if (result.kept) showToast('刷新失败，已保留原列表')
    if (result.refreshed) showToast('已刷新')
    if (result.first) {
      rememberSubreddit(navigation.route.subreddit)
      if (!navigation.route.q) scheduleHint()
    }
  }

  function loadedCover(detail: { rank: number; url: string }) {
    if (navigation.route.q || detail.rank >= coverRank || !detail.url.startsWith('https://')) return
    coverRank = detail.rank
    rememberCover(navigation.route.subreddit, detail.url)
  }

  onMount(() => feed.attachPage({
    get hasPosts() { return !empty },
    get refreshing() { return busy === 'refresh' },
    refresh: () => void loadPage('refresh'),
    cancelRefresh: listing.cancelRefresh
  }))

  onDestroy(() => {
    source = undefined
    listing.cancel()
    clearTimeout(hintTimer)
  })

  function scheduleHint() {
    if (navigator.maxTouchPoints > 0 && !readPreference(HINT_KEY)) {
      hintTimer = setTimeout(() => {
        if (feed.mode !== 'idle') return
        writePreference(HINT_KEY, '1')
        showToast('长按图片可以多选，再一起复制链接', undefined, 4200)
      }, 1800)
    }
  }
</script>

<svelte:head><title>r/{navigation.route.subreddit} · RMatrix</title></svelte:head>

<div class="feed">
  {#if offset}
    <div class="foot note" role="status">为节省内存，已释放最早的 {offset} 张图片。刷新后可从头浏览。</div>
  {/if}
  {#key revision}
    <Grid bind:this={grid} media={list.posts} {offset} postOffset={list.postOffset ?? 0} phase={list.phase} {position} {busy}
      oncover={loadedCover} onneedmore={loadPage} />
  {/key}
  {#if refreshing && !empty}
    <span class="refresh" role="status">正在刷新…</span>
  {/if}
</div>

{#if empty && feedDone}
  <div class="state" role="status">
    <span class="icon"><ImageOff /></span>
    <h2>{navigation.route.q ? '没有搜到图片' : '这里没有可以显示的图片'}</h2>
    <p>{navigation.route.q ? '换个关键词试试。' : '这个版块可能不存在，或者只有文字帖。'}</p>
    {#if navigation.route.q}
      <button type="button" onclick={() => navigation.navigate(feedPath(navigation.route.subreddit))}>清除搜索</button>
    {/if}
    <button type="button" onclick={() => navigation.navigate('/')}>回到首页</button>
  </div>
{:else if empty && failed}
  <div class="state" role="status">
    <span class="icon"><CloudOff /></span>
    <h2>没有读到列表</h2>
    <p>列表暂时不可用。可以重新加载，或点右下角刷新、滑动屏幕重试。</p>
    <button type="button" disabled={!!busy} onclick={() => loadPage('gesture')}>重新加载</button>
  </div>
{:else if empty}
  <div class="skeleton" aria-busy="true" aria-label="正在加载">
    {#each [1.25, 0.8, 1.5, 1, 1.33, 0.75] as ratio}
      <div class="ghost" style="aspect-ratio: 1 / {ratio}"></div>
    {/each}
  </div>
{:else if busy === 'next' && !feedDone}
  <div class="foot"><span class="rm-spinner"></span></div>
{:else if failed}
  <div class="foot note" role="status">加载失败，继续滑动重试</div>
{:else if repeated}
  <div class="foot note" role="status">这一页没有新图片，继续滑动查看更多</div>
{:else if feedDone}
  <div class="foot note" role="status">已经到底了 · 共 {offset + list.posts.length} 张</div>
{/if}

<style lang="scss">
  .feed {
    padding: 3px;
  }
  .refresh {
    position: fixed;
    z-index: 601;
    top: calc(env(safe-area-inset-top) + 0.6rem);
    left: 50%;
    transform: translateX(-50%);
    background: var(--surface-2);
    padding: 0.55rem 1rem;
    border-radius: 999px;
    pointer-events: none;
  }
  .foot {
    display: flex;
    justify-content: center;
    padding: 1.5rem 0 calc(2.5rem + env(safe-area-inset-bottom));
  }
  .note {
    color: var(--muted-color);
    text-align: center;
    text-wrap: balance;
    font-size: 0.85rem;
    letter-spacing: 0.02em;
  }
  .state {
    min-height: 60vh;
    display: grid;
    place-content: center;
    justify-items: center;
    gap: 0.5rem;
    padding: 2rem;
    text-align: center;
    .icon {
      display: grid;
      place-items: center;
      width: 4.5rem;
      height: 4.5rem;
      margin-bottom: 0.5rem;
      border-radius: 50%;
      background: var(--accent-soft);
      color: var(--accent-color);
      font-size: 2rem;
    }
    h2 {
      margin: 0;
      font-size: 1.15rem;
      font-weight: 700;
    }
    p {
      margin: 0 0 0.75rem;
      max-width: 22rem;
      text-wrap: balance;
      color: var(--muted-color);
      font-size: 0.92rem;
      line-height: 1.5;
    }
    button {
      margin: 0.2rem;
      min-height: 44px;
      border: 0;
      border-radius: 999px;
      padding: 0.65rem 1.3rem;
      background: var(--surface-2);
      color: var(--foreground-color);
      font-size: 0.92rem;
      font-weight: 600;
      cursor: pointer;
      &:hover {
        background: var(--surface-3);
      }
    }
  }
  .skeleton {
    display: grid;
    grid-template-columns: repeat(var(--skeleton-columns, 1), minmax(0, 1fr));
    align-items: start;
    gap: 3px;
    padding: 0 3px;
  }
  @media (min-width: 727px) { .skeleton { --skeleton-columns: 2; } }
  @media (min-width: 1447px) { .skeleton { --skeleton-columns: 3; } }
  @media (min-width: 2167px) { .skeleton { --skeleton-columns: 4; } }
  .ghost {
    position: relative;
    overflow: hidden;
    border-radius: var(--radius-s);
    background: var(--placeholder-color);
    &::after {
      content: '';
      position: absolute;
      inset: 0;
      background: linear-gradient(
        100deg,
        transparent 20%,
        color-mix(in srgb, var(--foreground-color) 6%, transparent) 50%,
        transparent 80%
      );
      animation: rm-shimmer 1.6s ease-in-out infinite;
    }
  }
</style>
