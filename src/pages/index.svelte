<script module lang="ts">
  const savedView = { names: [] as string[], value: '', expanded: false, scroll: 0 }
</script>

<script lang="ts">
  import { onMount } from 'svelte'
  import { useNavigation } from '@utils/navigation.svelte'
  import { feedPath } from '@utils/routes'
  import { subredditFrom } from '@utils/subreddit'

  // icons
  import Search from '~icons/mdi/magnify'
  import Close from '~icons/mdi/close-circle'
  import ArrowRight from '~icons/mdi/arrow-right'

  // components
  import List from '@components/List.svelte'

  const { navigate } = useNavigation()

  const previewCount = 24
  const directoryUrl = 'https://redditmetrix.com/discover.json'
  let value = $state(savedView.value)
  let expanded = $state(savedView.expanded)
  let input: HTMLInputElement
  let directory = $state.raw(savedView.names)
  let directoryFailed = $state(false)
  let directoryLoading = $state(!savedView.names.length)
  const directoryRequest = new AbortController()
  let restoring = true
  let leaving = false

  const target = $derived(subredditFrom(value))
  const filter = $derived((target || value.trim().replace(/^\/?r\//i, '')).toLowerCase())
  const visibleSubreddits = $derived(directory.filter(name => name.toLowerCase().includes(filter)))
  const shown = $derived(expanded ? visibleSubreddits : visibleSubreddits.slice(0, previewCount))
  $effect.pre(() => {
    if (value !== savedView.value) expanded = false
    savedView.value = value
    savedView.expanded = expanded
  })

  onMount(() => {
    if (!savedView.names.length) loadNames()
    const frame = requestAnimationFrame(() => {
      window.scrollTo(0, savedView.scroll)
      restoring = false
    })
    return () => {
      directoryRequest.abort()
      cancelAnimationFrame(frame)
    }
  })

  async function loadNames() {
    try {
      const { signal } = directoryRequest
      const res = await fetch(directoryUrl, { signal, redirect: 'error' })
      if (!res.ok) throw new Error('directory')
      const json = await res.json()
      if (!Array.isArray(json?.names)) throw new Error('directory')
      const names: string[] = json.names.filter(
        (name: unknown) => typeof name === 'string' && /^[A-Za-z0-9_]{2,21}$/.test(name)
      )
      if (signal.aborted) return
      savedView.names = [...new Set(names)]
      directory = savedView.names
      directoryFailed = false
    } catch {
      if (!directoryRequest.signal.aborted && !directory.length) directoryFailed = true
    } finally {
      if (!directoryRequest.signal.aborted) directoryLoading = false
    }
  }

  function rememberScroll() {
    if (!restoring && !leaving) savedView.scroll = window.scrollY
  }

  function shortcut(e: KeyboardEvent) {
    if (e.key !== '/' || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    if (e.target instanceof Element && e.target.closest('input, textarea, [contenteditable]')) return
    e.preventDefault()
    input.focus()
  }

  function openSubreddit(name: string) {
    leaving = true
    savedView.scroll = window.scrollY
    navigate(feedPath(name.trim()))
  }

  function handleKeyDown(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Enter' && target) {
      e.preventDefault()
      input.blur()
      openSubreddit(target)
    } else if (e.key === 'Escape') {
      value = ''
      input.blur()
    }
  }
</script>

<svelte:window onscroll={rememberScroll} onkeydown={shortcut} />
<svelte:head><title>RMatrix</title></svelte:head>

<main>
  <section class="hero">
    <h1>想看点什么？</h1>
    <label class="search">
      <Search />
      <input
        bind:this={input}
        bind:value
        onkeydown={handleKeyDown}
        type="search"
        enterkeyhint="go"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        placeholder="版块名或 Reddit 链接"
        aria-label="版块名或链接"
      />
      {#if value}
        <button type="button" class="clear rm-press" aria-label="清除" onclick={() => ((value = ''), input.focus())}>
          <Close />
        </button>
      {:else}
        <kbd>/</kbd>
      {/if}
    </label>
    {#if value.trim()}
      {#if target}
        <button type="button" class="go rm-press" onclick={() => openSubreddit(target)}>
          打开 <b>r/{target}</b>
          <ArrowRight />
        </button>
      {:else}
        <p class="hint">{value.includes('/') ? '请粘贴包含 /r/版块名 的单个 Reddit 版块或帖子链接。' : '版块名只含字母、数字和下划线，2 到 21 位。'}</p>
      {/if}
    {/if}
  </section>

  <List {filter} onopen={openSubreddit} />

  {#if !value.trim() && !directoryLoading && !directory.length && !directoryFailed}
    <p class="hint start">输入版块名，或从最近浏览继续。</p>
  {/if}

  {#if directoryLoading || directory.length || directoryFailed}
    <section id="discover" aria-label="发现" aria-busy={directoryLoading}>
      <div class="heading">
        <h2>发现</h2>
      </div>
      {#if directoryLoading}
        <div class="chips" aria-hidden="true">
          {#each [6.4, 5.1, 7.2, 4.6, 6.8, 5.6] as width}
            <span class="ghost" style="width: {width}rem"></span>
          {/each}
        </div>
        <p class="empty" role="status">正在读取列表</p>
      {:else if shown.length}
        <div class="chips">
          {#each shown as name (name)}
            <button type="button" class="chip" onclick={() => openSubreddit(name)}>
              <span class="prefix">r/</span>{name}
            </button>
          {/each}
          {#if visibleSubreddits.length > previewCount}
            <button type="button" class="chip more" aria-expanded={expanded} onclick={() => (expanded = !expanded)}>
              {expanded ? '收起' : `展开全部 · ${visibleSubreddits.length - previewCount}`}
            </button>
          {/if}
        </div>
      {:else}
        <p class="empty">{directoryFailed ? '暂时无法读取列表。' : '没有匹配的版块'}</p>
      {/if}
    </section>
  {/if}
</main>

<style lang="scss">
  main {
    max-width: 64rem;
    margin: 0 auto;
    --home-secondary: color-mix(in srgb, var(--foreground-color) 68%, var(--background-color));
    display: flex;
    flex-direction: column;
    gap: clamp(1.5rem, 4vw, 2rem);
    padding: 1.25rem 0 calc(1.75rem + env(safe-area-inset-bottom));
  }
  section {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
  }
  .hero {
    container-type: inline-size;
    padding: var(--space-m) var(--page-inset) 0;
    gap: 0.9rem;
  }
  h1 {
    margin: 0;
    font-size: clamp(1.75rem, 6vw, 2.5rem);
    font-weight: 800;
    letter-spacing: -0.035em;
    line-height: 1.1;
  }
  .search {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    min-height: max(3.4rem, var(--tap));
    padding: 0 0.6rem 0 1.1rem;
    border-radius: var(--radius-m);
    background: var(--surface-2);
    color: var(--muted-color);
    font-size: 1.35rem;
    transition:
      box-shadow 0.2s,
      background 0.2s;
    &:focus-within {
      background: var(--surface-1);
      box-shadow: 0 0 0 2px var(--accent-color);
    }
    input {
      flex: 1;
      min-width: 0;
      border: 0;
      outline: none;
      background: transparent;
      color: var(--foreground-color);
      font-size: 1.05rem;
      font-weight: 500;
      &::placeholder {
        color: var(--home-secondary);
      }
      &::-webkit-search-cancel-button {
        -webkit-appearance: none;
      }
    }
    kbd {
      display: grid;
      place-items: center;
      min-width: 1.6rem;
      height: 1.6rem;
      margin-right: 0.35rem;
      border: 1px solid var(--line-color);
      border-radius: 6px;
      color: var(--home-secondary);
      font-family: inherit;
      font-size: 0.8rem;
      font-weight: 600;
    }
  }
  @media (pointer: coarse), (max-width: 22.5rem) {
    .search kbd {
      display: none;
    }
  }
  @container (width < 16rem) {
    .search {
      padding-inline: var(--space-s);
      gap: var(--space-xs);
      > :global(svg) { width: var(--icon); height: var(--icon); }
      input { padding-inline: 0; }
    }
  }
  .clear {
    flex: none;
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--home-secondary);
    font-size: 1.2rem;
    cursor: pointer;
    &:hover {
      color: var(--foreground-color);
    }
  }
  .go {
    align-self: flex-start;
    max-width: 100%;
    box-sizing: border-box;
    white-space: nowrap;
    display: inline-flex;
    align-items: center;
    gap: 0.45rem;
    border: 0;
    border-radius: 999px;
    padding: 0.65rem 1.1rem;
    background: var(--accent-color);
    color: var(--on-solid-accent);
    font-size: 0.95rem;
    cursor: pointer;
    min-height: var(--tap);
    @media (hover: hover) and (pointer: fine) {
      &:hover { box-shadow: inset 0 0 0 2px color-mix(in srgb, currentColor 35%, transparent); }
    }
    &:active { box-shadow: inset 0 0 0 4rem rgb(0 0 0 / 10%); }
    b {
      overflow: hidden;
      text-overflow: ellipsis;
      font-weight: 700;
    }
  }
  .hint {
    margin: 0;
    color: var(--home-secondary);
    font-size: 0.88rem;
  }
  .hint.start {
    margin: 0 var(--page-inset);
  }

  .heading {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    margin: 0 var(--page-inset);
  }
  h2 {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 750;
    letter-spacing: -0.01em;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
    padding: 0 var(--page-inset);
  }
  .chip {
    border: 0;
    border-radius: 999px;
    min-height: var(--tap);
    max-width: 100%;
    overflow-wrap: anywhere;
    padding: 0.5rem 0.9rem;
    background: var(--surface-2);
    color: var(--foreground-color);
    font-size: 0.88rem;
    font-weight: 550;
    cursor: pointer;
    transition:
      background 0.15s,
      color 0.15s;
    &:hover {
      background: var(--accent-soft);
      color: var(--accent-color);
    }
    &:active { background: var(--surface-3); }
  }
  .more {
    background: transparent;
    box-shadow: inset 0 0 0 1px var(--accent-color);
    color: var(--accent-color);
  }
  .prefix {
    color: var(--home-secondary);
    font-weight: 700;
  }
  .chip:hover .prefix {
    color: inherit;
    opacity: 0.6;
  }
  .empty {
    margin: 0 var(--page-inset);
    color: var(--home-secondary);
  }
  .ghost {
    display: block;
    height: var(--tap);
    max-width: 100%;
    border-radius: 999px;
    background: var(--placeholder-color);
    position: relative;
    overflow: hidden;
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
