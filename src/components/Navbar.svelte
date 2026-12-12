<script lang="ts">
  import type { ComponentType } from 'svelte'

  // components
  import HomeNav from './navbar/HomeNav.svelte'
  import InputNav from './navbar/InputNav.svelte'
  import PageNav from './navbar/PageNav.svelte'
  import SelectionNav from './navbar/SelectionNav.svelte'
  import SubredditNav from './navbar/SubredditNav.svelte'
  import Results from './Results.svelte'

  // props/stores
  import { mode } from '@store/app'
  import { isActive, params } from '@roxi/routify'

  let activeComponent: ComponentType
  let pageTitle: string
  let query = ''

  $: onSubreddit = !!$params.subreddit
  $: {
    if ($isActive('/index')) {
      activeComponent = HomeNav
    } else if (onSubreddit && $mode === 'selection') {
      activeComponent = SelectionNav
    } else if (onSubreddit) {
      activeComponent = SubredditNav
    } else {
      activeComponent = PageNav
    }
  }
  $: pageTitle = $isActive('/settings') ? '外观' : ''

  function handleSearch() {
    query = $params.q || ''
    $mode = 'search'
  }

  function shortcut(event: KeyboardEvent) {
    if (!onSubreddit || $mode !== 'idle' || event.key !== '/' || event.defaultPrevented ||
        event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
    if (document.querySelector('[aria-modal="true"]')) return
    if (event.target instanceof Element &&
        event.target.closest('input, textarea, [contenteditable]')) return
    event.preventDefault()
    handleSearch()
  }

  function showSearch(dialog: HTMLDialogElement) {
    const root = document.documentElement
    const overflow = root.style.overflow
    root.style.overflow = 'hidden'
    dialog.showModal()
    const field = dialog.querySelector('input')
    field?.focus({ preventScroll: true })
    field?.select()
    return {
      destroy() {
        dialog.close()
        root.style.overflow = overflow
      }
    }
  }
</script>

<svelte:window on:keydown={shortcut} />

<svelte:component
  this={activeComponent}
  {...activeComponent === PageNav ? { title: pageTitle } : {}}
  on:search={handleSearch}
/>
<slot />
<!-- Keep the feed mounted so cancelling search preserves its scroll and pending page. -->
{#if onSubreddit && $mode === 'search'}
  <dialog use:showSearch aria-label="版块内搜索" on:cancel={() => $mode = 'idle'}>
    <InputNav bind:query />
    <Results input={query} />
  </dialog>
{/if}

<style>
  dialog {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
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
