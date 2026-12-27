<script lang="ts">
  import { clearSearches, forgetSearch, recent, restoreSearches } from '@store/user'
  import { showToast } from '@store/toast.svelte'
  import { matchHistory } from '@utils/search'
  import CList from './CancellableList.svelte'

  let { input, onpick }: { input: string; onpick: (item: string) => void } = $props()
  const items = $derived(matchHistory(recent.searches, input))

  function focusSearch(from: Element | null) {
    from?.closest('dialog[open]')?.querySelector<HTMLInputElement>('#searchbar')?.focus({ preventScroll: true })
  }

  function clearAll(event: MouseEvent) {
    const previous = clearSearches()
    if (!previous.length) return
    if (event.detail === 0) focusSearch(event.currentTarget as HTMLElement)
    showToast('已清除搜索记录', {
      label: '撤销',
      run: () => {
        restoreSearches(previous)
        // Undo can outlive this dialog or be invoked from the viewer.
        focusSearch(document.activeElement?.closest('.toast') ?? null)
      }
    }, 4000)
  }
</script>

{#if recent.searches.length}
  <div class="tools">
    <button class="rm-plain" type="button" tabindex="0" onclick={clearAll}>清除全部</button>
  </div>
{/if}
<CList {items} removeItem={forgetSearch} {onpick}>
  {#snippet children(item)}
    <span class="item">{item}</span>
  {/snippet}
</CList>
{#if !items.length}
  <p class="empty" role="status">{input.trim() ? '按回车或点搜索' : '还没有搜索记录'}</p>
{/if}

<style>
  .tools {
    display: flex;
    justify-content: flex-end;
    max-width: 44rem;
    margin: 0.35rem auto 0;
    padding: 0 0.75rem;
  }
  .tools button {
    padding-inline: var(--space-m);
    border-radius: 999px;
    font: inherit;
    font-size: var(--text-control);
    font-weight: 600;
  }
  .item {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .empty {
    margin: 2rem 1rem;
    text-align: center;
    color: var(--muted-color);
  }
</style>
