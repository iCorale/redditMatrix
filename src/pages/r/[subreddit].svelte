<script lang="ts">
  import Grid from '@components/Grid.svelte'
  import ImageOff from '~icons/mdi/image-off-outline'
  import CloudOff from '~icons/mdi/cloud-off-outline'
  import { beforeUrlChange, goto, params } from '@roxi/routify'
  import { mode, posts, savedSort, sort, refreshSignal, topRange } from '@store/app'
  import { feedEntry, readVisit, saveVisit, type FeedSource, type GridPosition } from '@store/feedHistory'
  import { rememberCover, rememberSubreddit } from '@store/user'
  import { showToast } from '@store/toast'
  import { getPosts, type SortType, type TopRange } from '@utils/api'
  import { readPreference, writePreference } from '@utils/preferences'
  import { onDestroy, onMount } from 'svelte'

  let grid: Grid
  let position: GridPosition | undefined
  let entry = ''
  let source: FeedSource | undefined
  let activeUrl = location.href
  let revision = 0
  let cursor = ''
  let repeated = false
  let request: AbortController | null = null
  let refreshing = false
  let feedDone = false
  let failed = false
  let coverRank = Infinity
  let seenRefresh = $refreshSignal
  const HINT_KEY = 'redditMatrix:hint:longpress'
  let hintTimer: ReturnType<typeof setTimeout> | undefined

  function cancelRequest() {
    request?.abort()
    request = null
    refreshing = false
    clearTimeout(hintTimer)
  }

  // Capture before Routify changes the header height or destroys the grid.
  $beforeUrlChange((_event: Event, _route: unknown, { url }: { url: string }) => {
    if (grid && source && $posts.length && new URL(url, location.href).href !== activeUrl) {
      saveVisit(entry, {
        source, posts: $posts, cursor, coverRank, done: feedDone, failed, repeated,
        position: grid.capturePosition()
      })
    }
    return true
  })

  function switchFeed(subreddit: string, query: string, order: SortType, span: TopRange) {
    const navigating = source?.subreddit !== subreddit || source.query !== query
    let saved: ReturnType<typeof readVisit>
    if (navigating) {
      activeUrl = location.href
      entry = feedEntry()
      const clearing = source?.subreddit === subreddit && !!source.query && !query
      saved = readVisit(entry, subreddit, query, clearing)
      // Back/Forward belongs to the original sort, even if the user chose
      // another one while searching. Do not rewrite their saved preference.
      order = saved?.source.sort ?? (source?.subreddit === subreddit ? order : savedSort(subreddit))
      span = saved?.source.range ?? span
      $sort = order
      $topRange = span
    }
    const range = order === 'top' && !query ? span : undefined
    if (!navigating && source?.sort === order && source.range === range) return
    if (source) $mode = 'idle'
    source = { subreddit, query, sort: order, range }
    cancelRequest()
    revision++
    cursor = saved?.cursor ?? ''
    repeated = saved?.repeated ?? false
    failed = saved?.failed ?? false
    feedDone = saved?.done ?? false
    position = saved?.position
    coverRank = saved?.coverRank ?? Infinity
    $posts = saved?.posts ?? []
    window.scrollTo(0, 0)
  }

  $: if ($params.subreddit) switchFeed($params.subreddit, $params.q ?? '', $sort, $topRange)
  $: if (seenRefresh !== $refreshSignal) {
    seenRefresh = $refreshSignal
    void loadPage(true)
  }

  async function loadPage(refresh = false) {
    if (refresh) {
      if (refreshing) return
      cancelRequest()
    } else if (request || feedDone) return
    const controller = new AbortController()
    request = controller
    refreshing = refresh
    if (!refresh || !$posts.length) {
      failed = repeated = false
      feedDone = false
    }
    const after = refresh ? '' : cursor
    try {
      const data = await getPosts($params.subreddit, $params.q ?? '', after, $sort, $topRange, controller.signal)
      if (request !== controller) return
      if (data === false) throw new Error('listing')
      const previous = refresh ? [] : $posts
      const ids = new Set(previous.map(post => post.id))
      const fresh = data.filter(post => {
        if (ids.has(post.id)) return false
        ids.add(post.id)
        return true
      })
      if (refresh) {
        // Replace the old grid only after the first page has actually succeeded.
        $mode = 'idle'
        position = undefined
        revision++
        cursor = ''
        coverRank = Infinity
        window.scrollTo(0, 0)
        showToast('已刷新')
      }
      feedDone = !data.length
      failed = false
      repeated = !!data.length && !fresh.length
      // Even when the last post was a duplicate, its name is the next cursor.
      if (data.length) cursor = data[data.length - 1].postName
      if (fresh.length || refresh) $posts = [...previous, ...fresh]
      if (!after && fresh.length) {
        rememberSubreddit($params.subreddit)
        if (!$params.q) scheduleHint()
      }
    } catch {
      if (request !== controller) return
      if (refresh && $posts.length) showToast('刷新失败，已保留原列表')
      else {
        failed = true
        feedDone = false
      }
    } finally {
      if (request === controller) {
        request = null
        refreshing = false
      }
    }
  }

  function loadedCover({ detail }: CustomEvent<{ rank: number; url: string }>) {
    if ($params.q || detail.rank >= coverRank || !detail.url.startsWith('https://')) return
    coverRank = detail.rank
    rememberCover($params.subreddit, detail.url)
  }

  onMount(() => {
    document.body.dataset.routify = 'scroll-lock'
    return () => { delete document.body.dataset.routify }
  })

  onDestroy(() => {
    cancelRequest()
    $mode = 'idle'
  })

  function scheduleHint() {
    if (navigator.maxTouchPoints > 0 && !readPreference(HINT_KEY)) {
      hintTimer = setTimeout(() => {
        if ($mode !== 'idle' || document.querySelector('[role="dialog"]')) return
        writePreference(HINT_KEY, '1')
        showToast('长按图片可以多选，再一起复制链接', undefined, 4200)
      }, 1800)
    }
  }

  $: empty = $posts.length === 0
</script>

<svelte:head><title>r/{$params.subreddit} · RMatrix</title></svelte:head>

<div class="feed">
  {#key revision}
    <Grid bind:this={grid} posts={$posts} done={feedDone} {position} {refreshing}
      fetching={request !== null} {failed} {repeated}
      on:cover={loadedCover} on:needMore={() => loadPage()} />
  {/key}
  {#if refreshing && !empty}
    <span class="refresh" role="status">正在刷新…</span>
  {/if}
</div>

{#if empty && feedDone}
  <div class="state">
    <span class="icon"><ImageOff /></span>
    <h2>{$params.q ? '没有搜到图片' : '这里没有可以显示的图片'}</h2>
    <p>{$params.q ? '换个关键词试试。' : '这个版块可能不存在，或者只有文字帖。'}</p>
    <button type="button" on:click={() => $goto('/')}>回到首页</button>
  </div>
{:else if empty && failed}
  <div class="state">
    <span class="icon"><CloudOff /></span>
    <h2>没有读到列表</h2>
    <p>版块可能不存在，或者扩展、代理没有在运行。滑动一下重试。</p>
  </div>
{:else if empty}
  <div class="skeleton" aria-busy="true" aria-label="正在加载">
    {#each [1.25, 0.8, 1.5, 1, 1.33, 0.75] as ratio}
      <div class="ghost" style="aspect-ratio: 1 / {ratio}" />
    {/each}
  </div>
{:else if request && !refreshing && !feedDone}
  <div class="foot"><span class="rm-spinner" /></div>
{:else if failed}
  <div class="foot note">加载失败，继续滑动重试</div>
{:else if repeated}
  <div class="foot note">这一页没有新图片，继续滑动查看更多</div>
{:else if feedDone}
  <div class="foot note">已经到底了 · 共 {$posts.length} 张</div>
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
    color: var(--faint-color);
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
      color: var(--muted-color);
      font-size: 0.92rem;
      line-height: 1.5;
    }
    button {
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
