<script lang="ts">
  import { describeSample, summarize } from '@utils/viewer/diagnostics'
  import { showToast } from '@store/toast.svelte'
  import type { ViewerDiagnostics } from './measurement.svelte'

  let { diagnostics }: { diagnostics: ViewerDiagnostics } = $props()
  let expanded = $state(true)
  let manual = $state('')
  const recent = $derived([...diagnostics.samples.slice(-4), ...diagnostics.live ? [diagnostics.live] : []].reverse())
  const lines = $derived(summarize(diagnostics.samples))

  // The viewer blocks text selection, so helpers live outside it in <body>,
  // which the viewer lock leaves interactive.
  function detached(node: HTMLElement) {
    document.body.append(node)
    return { destroy: () => node.remove() }
  }

  // A LAN address is not a secure context and has no Clipboard API. Selecting
  // a field must stay inside the tap for Safari to allow the copy.
  function copyBySelection(text: string) {
    const previous = document.activeElement
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    Object.assign(field.style, { position: 'fixed', top: '0', left: '0', opacity: '0', fontSize: '16px' })
    document.body.append(field)
    field.select()
    field.setSelectionRange(0, text.length)
    let copied = false
    try {
      copied = document.execCommand('copy')
    } catch { /* unsupported */ }
    field.remove()
    if (previous instanceof HTMLElement) previous.focus({ preventScroll: true })
    return copied
  }

  async function copy() {
    const text = diagnostics.report()
    if (!window.isSecureContext || !navigator.clipboard) {
      if (copyBySelection(text)) showToast('已复制测量结果')
      else manual = text
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      showToast('已复制测量结果')
    } catch {
      manual = text
    }
  }

  function selectAll(node: HTMLTextAreaElement) {
    node.focus({ preventScroll: true })
    node.setSelectionRange(0, node.value.length)
  }
</script>

<!-- Only the buttons take touches. The viewer recognizes buttons as controls
     at touchstart, so stopping that event would turn the tap into a page tap. -->
<div class="diagnostics" role="status" aria-label="换帖测量">
  <div class="bar">
    <button type="button" onclick={() => { expanded = !expanded }}>
      测量 {diagnostics.samples.length}
    </button>
    <button type="button" onclick={copy}>复制</button>
    <button type="button" onclick={diagnostics.clear}>清空</button>
  </div>
  {#if expanded}
    {#each recent as sample, index (index)}
      <div class:live={sample === diagnostics.live}>{describeSample(sample)}</div>
    {/each}
    {#each lines as line (line)}
      <div class="summary">{line}</div>
    {/each}
  {/if}
</div>

{#if manual}
  <div class="manual-copy" use:detached role="dialog" aria-label="手动复制测量结果">
    <p>浏览器不允许自动复制。长按文字，选「全选」后拷贝。</p>
    <textarea readonly value={manual} use:selectAll></textarea>
    <button type="button" onclick={() => { manual = '' }}>完成</button>
  </div>
{/if}

<style lang="scss">
  .diagnostics {
    position: fixed;
    top: calc(0.5rem + env(safe-area-inset-top));
    left: 50%;
    transform: translateX(-50%);
    z-index: 20;
    max-width: min(28rem, calc(100vw - 7rem));
    padding: 0.25rem 0.5rem;
    border-radius: 0.5rem;
    background: rgb(0 0 0 / 62%);
    color: #fff;
    font: 11px/1.45 ui-monospace, Menlo, monospace;
    pointer-events: none;
  }
  .bar { display: flex; gap: 0.25rem; }
  button {
    min-height: 32px;
    padding: 0 0.5rem;
    border: 0;
    border-radius: 0.375rem;
    background: rgb(255 255 255 / 14%);
    color: inherit;
    font: inherit;
    pointer-events: auto;
    cursor: pointer;
  }
  .live { color: #ffd479; }
  .summary { color: #9fe0a8; }

  .manual-copy {
    position: fixed;
    inset: calc(1rem + env(safe-area-inset-top)) 1rem calc(1rem + env(safe-area-inset-bottom));
    z-index: 1001;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding: 0.75rem;
    border-radius: 0.75rem;
    background: #1c1d21;
    color: #fff;
    font-size: 0.875rem;
    p { margin: 0; }
    textarea {
      flex: 1;
      min-height: 0;
      padding: 0.5rem;
      border: 0;
      border-radius: 0.5rem;
      background: #000;
      color: #fff;
      font: 16px/1.4 ui-monospace, Menlo, monospace;
      -webkit-user-select: text;
      user-select: text;
    }
    button { min-height: 44px; font-size: 1rem; }
  }
</style>
