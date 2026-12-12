<script lang="ts">
  import { searches } from '@store/user'
  import { matchHistory } from '@utils/search'
  import CList from './CancellableList.svelte'

  let { input, onpick }: { input: string; onpick: (item: string) => void } = $props()
  const items = $derived(matchHistory($searches, input))

  function removeItem(item: string) {
    searches.update(items => items.filter(i => item !== i))
  }
</script>

<CList {items} {removeItem} {onpick}>
  {#snippet children(item)}
    <span class="item">{item}</span>
  {/snippet}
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
