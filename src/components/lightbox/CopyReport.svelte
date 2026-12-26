<script lang="ts">
  import { onDestroy } from 'svelte'
  import Copy from '~icons/mdi/content-copy'
  import { createClipboardSession, type ClipboardSession } from './clipboard'
  import { diagnosticsReport } from '@utils/viewer/report'
  import { records, type ViewerDiagnostics } from './measurement.svelte'
  import MeasureDialog from './MeasureDialog.svelte'

  let { viewer, full = false, clipboard = createClipboardSession() }: {
    viewer?: ViewerDiagnostics
    full?: boolean
    clipboard?: ClipboardSession
  } = $props()
  let manual = $state('')
  let copied = $state(false)
  let release: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout>
  onDestroy(() => { release?.(); clearTimeout(timer) })

  function success(request: ReturnType<ClipboardSession['start']>) {
    if (!request.current()) return
    if (!full) return request.notify('已复制测量结果')
    copied = true
    clearTimeout(timer)
    timer = setTimeout(() => { copied = false }, 2000)
  }

  // A LAN address is not a secure context and has no Clipboard API. Selecting
  // a field must stay inside the tap for Safari to allow the copy.
  function copyBySelection(text: string) {
    const previous = document.activeElement
    const field = document.createElement('textarea')
    field.value = text
    field.setAttribute('readonly', '')
    Object.assign(field.style, { position: 'fixed', top: '0', left: '0', opacity: '0', fontSize: '16px' })
    const parent = document.querySelector('dialog:modal') ?? document.body
    parent.append(field)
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
    const text = diagnosticsReport(records.snapshot(viewer), '本标签页 · 全部记录', records.visits)
    const request = clipboard.start()
    release = request.release
    if (!window.isSecureContext || !navigator.clipboard) {
      if (copyBySelection(text)) success(request)
      else if (request.current()) manual = text
      return
    }
    try {
      await navigator.clipboard.writeText(text)
      success(request)
    } catch {
      if (request.current()) manual = text
    }
  }

  function selectAll(node: HTMLTextAreaElement) {
    // WebKit resets the selection when showModal moves focus.
    queueMicrotask(() => {
      if (!node.isConnected) return
      node.focus({ preventScroll: true })
      node.setSelectionRange(0, node.value.length)
    })
  }
</script>

<button class={full ? 'rm-pill rm-primary full' : 'rm-glass-action'} type="button" onclick={copy}>
  {#if !full}<Copy />{/if}
  {copied ? '已复制测量结果' : full ? '复制完整报告' : '复制'}
</button>
{#if manual}
  <MeasureDialog label="手动复制测量结果" onclose={() => manual = ''}>
    <div class="manual-copy">
      <h2>手动复制</h2>
      <p>浏览器不允许自动复制。长按文字，选「全选」后拷贝。</p>
      <textarea aria-label="测量报告内容" readonly value={manual} use:selectAll></textarea>
      <button class="rm-pill rm-primary" type="button" onclick={() => manual = ''}>完成</button>
    </div>
  </MeasureDialog>
{/if}

<style>
  button.full { flex: 1.6 1 auto; }
  .manual-copy { display: flex; flex-direction: column; height: 100%; min-height: 0; gap: var(--space-m); }
  h2 { margin: 0; font-size: 1.25rem; }
  p { margin: 0; font-size: var(--text-note); color: var(--muted-color); }
  textarea {
    flex: 1;
    min-height: 0;
    min-width: 0;
    padding: min(12px, var(--space-m));
    font: max(16px, 1rem)/1.6 var(--font-sans);
    font-variant-numeric: tabular-nums;
    color: var(--foreground-color);
    background: var(--control-face), var(--surface-1);
    border: 1px solid var(--line-color);
    border-radius: var(--radius-m);
    resize: none;
    user-select: text;
    -webkit-user-select: text;
    overscroll-behavior: contain;
  }
  textarea:focus-visible { outline-color: var(--muted-color); }
  @media (orientation: landscape) and (max-height: 420px) {
    .manual-copy {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      grid-template-rows: auto minmax(0, 1fr);
      align-items: center;
      gap: var(--space-xs) var(--space-s);
    }
    .manual-copy h2 { display: none; }
    .manual-copy button { grid-area: 1 / 2; }
    .manual-copy textarea { grid-column: 1 / -1; align-self: stretch; padding: var(--space-xs); }
  }
</style>
