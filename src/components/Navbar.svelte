<script lang="ts">
  import type { Snippet } from 'svelte'

  // components
  import HomeNav from './navbar/HomeNav.svelte'
  import InputNav from './navbar/InputNav.svelte'
  import PageNav from './navbar/PageNav.svelte'
  import SubredditNav from './navbar/SubredditNav.svelte'
  import Results from './Results.svelte'
  import Toast from './Toast.svelte'

  import { feedControls } from '@store/feed.svelte'
  import { useNavigation } from '@utils/navigation.svelte'
  import { rememberSearch } from '@store/user'
  import { feedPath } from '@utils/routes'

  const navigation = useNavigation()
  const feed = feedControls()

  let { children }: { children: Snippet } = $props()
  let query = $state('')
  let searchField: HTMLInputElement | null = null
  let scrollRestore = 0
  const onSubreddit = $derived(navigation.route.kind === 'feed')

  // Removing a focused input can make WebKit scroll the next visit to zero
  // after its grid has restored. Release it while the dialog is still mounted.
  navigation.beforeNavigate(() => searchField?.blur())

  function handleSearch() {
    query = navigation.route.q
    feed.startSearch()
  }

  function submitSearch(input: string) {
    const text = input.trim()
    if (!text) return
    rememberSearch(text)
    // Close first so the feed scroll is restored before the new list jumps to the top.
    feed.dismiss()
    scrollRestore++
    navigation.navigate(feedPath(navigation.route.subreddit, text))
  }

  function shortcut(event: KeyboardEvent) {
    if (!onSubreddit || feed.mode !== 'idle' || event.key !== '/' || event.defaultPrevented ||
        event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
    if (event.target instanceof Element &&
        event.target.closest('input, textarea, [contenteditable]')) return
    event.preventDefault()
    handleSearch()
  }

  function showSearch(dialog: HTMLDialogElement) {
    const entry = navigation.route.entry
    const id = ++scrollRestore
    const root = document.documentElement
    const overflow = root.style.overflow
    const y = window.scrollY
    root.style.overflow = 'hidden'
    dialog.showModal()
    searchField = dialog.querySelector('input')
    searchField?.focus({ preventScroll: true })
    searchField?.select()
    return () => {
      searchField = null
      dialog.close()
      root.style.overflow = overflow
      // WebKit can jump the locked feed when the dialog releases overflow.
      // A new visit owns its own anchor, even before its first paint.
      if (id !== scrollRestore || entry !== navigation.route.entry) return
      const correction = new AbortController()
      const stop = () => correction.abort()
      for (const type of ['keydown', 'pointerdown', 'touchmove', 'wheel']) {
        window.addEventListener(type, stop, { capture: true, passive: true, signal: correction.signal })
      }
      const restore = () => {
        if (correction.signal.aborted || id !== scrollRestore || entry !== navigation.route.entry || feed.mode !== 'idle') return
        if (Math.abs(window.scrollY - y) > 2000) window.scrollTo(0, y)
      }
      restore()
      queueMicrotask(restore)
      requestAnimationFrame(() => {
        restore()
        requestAnimationFrame(() => {
          restore()
          stop()
        })
      })
    }
  }
</script>

<svelte:window onkeydown={shortcut} />

{#if navigation.route.kind === 'home'}
  <HomeNav />
{:else if onSubreddit}
  <SubredditNav onsearch={handleSearch} />
{:else}
  <PageNav title={navigation.route.kind === 'settings' ? '外观与浏览' : ''} />
{/if}
{@render children()}
<!-- Keep the feed mounted so cancelling search preserves its scroll and pending page. -->
{#if onSubreddit && feed.mode === 'search'}
  <dialog {@attach showSearch} aria-label="版块内搜索" oncancel={feed.dismiss}>
    <InputNav bind:query subreddit={navigation.route.subreddit} onsubmit={submitSearch} oncancel={feed.dismiss} />
    <Results input={query} onpick={submitSearch} />
    <Toast />
  </dialog>
{/if}

<style>
  dialog {
    box-sizing: border-box;
    margin: 0;
    padding: 0 env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left);
    border: 0;
    width: 100%;
    height: 100%;
    max-width: none;
    max-height: none;
    overflow-y: auto;
    overscroll-behavior: contain;
    color: inherit;
    background: var(--background-color);
  }
</style>
