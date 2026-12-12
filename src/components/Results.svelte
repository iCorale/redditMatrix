<script context="module" lang="ts">
  // The shared navbar imports Results even on pages without search.
  const createWorker = () => new ComlinkWorker<typeof import('../utils/search')>(
    new URL('../utils/search.ts', import.meta.url)
  )
  let sharedWorker: ReturnType<typeof createWorker>
</script>

<script lang="ts">
  import { searches } from '@store/user'
  import { onDestroy } from 'svelte'
  import { mode } from '@store/app'
  import { goto, params } from '@roxi/routify'

  // Components
  import CList from './CancellableList.svelte'

  // State
  export let input: string = ''

  let items: string[] = []
  let revision = 0

  interface Match {
    value: string
    score: number
  }

  async function updateMatches(history: string[], pattern: string) {
    const request = ++revision
    if (!pattern || !history.length) {
      items = history
      return
    }
    try {
      const worker = (sharedWorker ??= createWorker())
      const matches: Match[] = await worker.search(history, pattern)
      if (request === revision) items = matches.map(match => match.value)
    } catch {
      if (request === revision) items = history.filter(item => item.includes(pattern.toLowerCase()))
    }
  }
  $: updateMatches($searches, input.trim())
  onDestroy(() => { revision++ })

  // Methods
  function pick(item: string) {
    $goto(`/r/${$params.subreddit}?q=${encodeURIComponent(item)}`)
    $mode = 'idle'
  }

  function removeItem(item: string) {
    searches.update(items => items.filter(i => item !== i))
  }
</script>

<CList
  on:click={({ detail: item }) => pick(item)}
  {items}
  let:item
  {removeItem}
>
  <span class="item">{item}</span>
</CList>
{#if !items.length}
  <p class="empty">{input.trim() ? '回车搜索' : '还没有搜索记录'}</p>
{/if}

<style>
  .item {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    margin: 2rem 1rem;
    text-align: center;
    color: var(--faint-color);
  }
</style>
