<script lang="ts">
  import { onMount, tick } from 'svelte'
  import { mode } from '@store/app'
  import { feedControls } from '@store/feed'
  import { showToast } from '@store/toast'

  // icons
  import Copy from '~icons/mdi/content-copy'
  import Close from '~icons/mdi/close'

  // components
  import AppBar from './AppBar.svelte'

  const { selection } = feedControls()
  $: selectedCards = $selection.size

  function handleDiscard() {
    selection.clear()
    $mode = 'idle'
  }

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
    const result = await selection.copy()
    if (result.unchanged && $mode === 'selection') handleDiscard()
    if (result.copied) showToast(`已复制 ${result.count} 个链接`)
    else if (!result.count) showToast('所选内容包含无法复制的链接')
    else showToast('复制失败，浏览器没有允许访问剪贴板')
  }
</script>

<svelte:window on:keydown={(e) => {
  if (e.key === 'Escape' && !e.isComposing) handleDiscard()
}} />

<AppBar pinned>
  <button bind:this={cancel} slot="lead" type="button" class="bar-btn" aria-label="取消选择" on:click={handleDiscard}>
    <Close />
  </button>
  <span slot="title">已选 <b>{selectedCards}</b> 项</span>
  <button slot="actions" type="button" class="copy" disabled={!selectedCards} on:click={copy}>
    <Copy />
    复制链接
  </button>
</AppBar>

<style>
  b {
    color: var(--accent-color);
  }
  .copy:disabled { opacity: 0.5; cursor: default; }
  .copy {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    height: 2.4rem;
    margin-right: 0.35rem;
    padding: 0 1rem;
    border: 0;
    border-radius: 999px;
    background: var(--accent-gradient);
    color: var(--on-accent);
    font-size: 0.9rem;
    font-weight: 600;
    cursor: pointer;
  }
</style>
