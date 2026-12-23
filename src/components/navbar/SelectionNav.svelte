<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { feedControls } from '@store/feed.svelte'
  import { showToast } from '@store/toast.svelte'

  // icons
  import Copy from '~icons/mdi/content-copy'
  import Close from '~icons/mdi/close'

  // components
  import AppBar from './AppBar.svelte'

  const feed = feedControls()

  let cancel: HTMLButtonElement
  onMount(() => {
    if (document.activeElement === document.body) cancel.focus({ preventScroll: true })
    return () => {
      // A card toggled by keyboard keeps focus. Restore the trigger if the
      // focused toolbar button disappeared on cancel or successful copy.
      tick().then(() => {
        if (document.activeElement === document.body) {
          document.querySelector<HTMLElement>('[data-select-posts]')?.focus({ preventScroll: true })
        }
      })
    }
  })

  async function copy() {
    const result = await feed.copySelection()
    if (result.copied) showToast(`已复制 ${result.count} 个链接`)
    else if (!result.count) showToast('所选内容包含无法复制的链接')
    else showToast('复制失败，浏览器没有允许访问剪贴板')
  }
</script>

<svelte:window onkeydown={(e) => {
  if (e.key === 'Escape' && !e.isComposing) feed.dismiss()
}} />

<AppBar mode="pinned">
  {#snippet lead()}
    <button bind:this={cancel} type="button" class="bar-btn" aria-label="取消选择" onclick={feed.dismiss}>
      <Close />
    </button>
  {/snippet}
  {#snippet title()}
    <span>已选 <b class:empty={!feed.selectedCount}>{feed.selectedCount}</b> 项{#if feed.selectedImages !== feed.selectedCount}{' · 共 '}{feed.selectedImages} 张{/if}</span>
  {/snippet}
  {#snippet actions()}
    <button type="button" class="copy rm-pill rm-press" disabled={!feed.selectedCount} onclick={copy}>
      <Copy />
      复制链接
    </button>
  {/snippet}
</AppBar>

<style>
  b {
    display: inline-block;
    box-sizing: border-box;
    min-width: 1.3em;
    padding-inline: 0.2em;
    &.empty { background: var(--surface-2); color: var(--foreground-color); }
    text-align: center;
    border-radius: 999px;
    background: var(--accent-color);
    color: var(--on-solid-accent);
    font-variant-numeric: tabular-nums;
  }
  .copy {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    min-height: 2.75rem;
    margin-right: 0.35rem;
    padding: 0 1rem;
    &:enabled {
      background: var(--accent-gradient);
      color: var(--on-accent);
    }
    font-size: 0.9rem;
    font-weight: 600;
  }
</style>
