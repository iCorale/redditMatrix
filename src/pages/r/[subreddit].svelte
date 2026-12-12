<script lang="ts">
  // components
  import Grid from '@components/Grid.svelte'

  // icons
  import ImageOff from '~icons/mdi/image-off-outline'
  import CloudOff from '~icons/mdi/cloud-off-outline'

  // props/stores
  import { goto, params } from '@roxi/routify'
  import { mode, posts, sort, refreshSignal, topRange } from '@store/app'
  import { rememberCover, rememberSubreddit } from '@store/user'
  import { showToast } from '@store/toast'
  import type { SortType } from '@utils/api'

  // methods
  import { getPosts, getRedgifsMedia, redgifsSlug, sharpCover } from '@utils/api'
  import { readPreference, writePreference } from '@utils/preferences'
  import { onDestroy } from 'svelte'

  let cursor = ''
  let repeated = false
  let request: AbortController | null = null
  let feedDone = false
  let failed = false

  // The listing cursor belongs to the returned page, even if its last
  // post was a duplicate. A page with no additions waits for another gesture.
  async function handleNeedMore() {
    if (request || feedDone) return
    const controller = new AbortController()
    request = controller
    failed = repeated = false
    try {
      const data = await getPosts($params.subreddit, $params.q ?? '', cursor, $sort, $topRange, controller.signal)
      // A fetch interceptor may ignore cancellation and still resolve later.
      if (request !== controller) return
      if (data === false) {
        failed = true
        return
      }
      if (!data.length) {
        feedDone = true
        return
      }
      if (!cursor) {
        rememberSubreddit($params.subreddit)
        if (!$params.q) {
          rememberPageCover($params.subreddit, data)
          scheduleHint()
        }
      }
      cursor = data[data.length - 1].postName
      const ids = new Set($posts.map(post => post.id))
      const fresh = data.filter(post => {
        if (ids.has(post.id)) return false
        ids.add(post.id)
        return true
      })
      if (fresh.length) $posts = [...$posts, ...fresh]
      else repeated = true
    } catch {
      if (request === controller) failed = true
    } finally {
      if (request === controller) request = null
    }
  }

  function cancelRequest() {
    request?.abort()
    request = null
    clearTimeout(hintTimer)
  }

  const SORT_KEY = (sub: string) => `redditMatrix:sort:${sub.toLowerCase()}`
  const HINT_KEY = 'redditMatrix:hint:longpress'
  let hintTimer: ReturnType<typeof setTimeout> | undefined

  onDestroy(() => {
    cancelRequest()
    $mode = 'idle'
  })

  // ── Sort persistence ──────────────────────────────────────────────────────
  // Problem: routify reuses the same component instance when navigating between
  // subreddits (only $params changes). A naive "$: save $sort" would write the
  // *previous* subreddit's sort into the *new* subreddit's key before the
  // restore runs, corrupting stored preferences.
  //
  // Fix: track which subreddit is "active". When it changes, restore first,
  // then let subsequent $sort changes save to the correct key.
  let _activeSub = ''

  $: if ($params.subreddit && $params.subreddit !== _activeSub) {
    // Subreddit changed (or initial load): restore saved sort, then update tracker
    _activeSub = $params.subreddit
    const saved = readPreference(SORT_KEY(_activeSub)) ?? readPreference(`redditMatrix:sort:${_activeSub}`)
    $sort = saved && ['best', 'hot', 'new', 'top', 'rising'].includes(saved) ? saved as SortType : 'hot'
  }

  // Persist sort — always keyed to _activeSub so a mid-navigation $sort value
  // can never be written to the wrong subreddit
  $: if (_activeSub) {
    writePreference(SORT_KEY(_activeSub), $sort)
  }

  // Change in sort, subreddit, query, or refreshSignal clears the feed and
  // starts again from the first page.
  $: range = $sort === 'top' && !$params.q ? $topRange : ''
  $: identifier = `${$params.subreddit}|${$params.q ?? ''}|${$sort}|${range}|${$refreshSignal}`
  let seenIdentifier = ''
  let coverGeneration = 0
  $: if (identifier !== seenIdentifier) {
    if (seenIdentifier) $mode = 'idle'
    seenIdentifier = identifier
    coverGeneration += 1
    cancelRequest()
    cursor = ''
    repeated = false
    $posts = []
    feedDone = false
    failed = false
  }

  function rememberPageCover(name: string, data: { url: string; embedUrl?: string }[]) {
    const generation = coverGeneration
    const picture = data.find(post => !post.embedUrl && sharpCover(post.url))
      ?? data.find(post => sharpCover(post.url))
    if (picture) {
      rememberCover(name, picture.url)
      return
    }
    // A gif page shows this poster only after the card asks for it.
    const slug = data.map(post => redgifsSlug(post.embedUrl || '')).find(Boolean)
    if (!slug) return
    void getRedgifsMedia(slug).then(result => {
      if (generation !== coverGeneration || !result || !result.poster.startsWith('https://')) return
      rememberCover(name, result.poster)
    })
  }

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
  <Grid posts={$posts} done={feedDone} fetching={request !== null} on:needMore={handleNeedMore} />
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
{:else if request && !feedDone}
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
