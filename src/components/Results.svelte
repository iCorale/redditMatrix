<script lang="ts">
  import { searches } from '@store/user'
  import { matchHistory } from '@utils/search'
  import { mode } from '@store/app'
  import { goto, params } from '@roxi/routify'

  // Components
  import CList from './CancellableList.svelte'

  // State
  export let input: string = ''

  $: items = matchHistory($searches, input)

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
