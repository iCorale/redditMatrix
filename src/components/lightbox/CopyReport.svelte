<script lang="ts">
  import { onDestroy } from 'svelte'
  import { createClipboardSession, type ClipboardSession } from './clipboard'
  import { diagnosticsReport } from '@utils/viewer/report'
  import type { Sample } from '@utils/viewer/diagnostics'
  import { records } from './measurement.svelte'
  import MeasureDialog from './MeasureDialog.svelte'

  let { live, full = false, clipboard = createClipboardSession() }: {
    live?: Sample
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
    const environment = `${innerWidth}×${innerHeight}@${devicePixelRatio} · ${navigator.userAgent}`
    const text = diagnosticsReport(records.snapshot(live), environment)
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

<button class="rm-pill" type="button" class:full onclick={copy}>{copied ? '已复制测量结果' : full ? '复制完整报告' : '复制'}</button>
{#if manual}
  <MeasureDialog label="手动复制测量结果" onclose={() => manual = ''}>
    <div class="manual-copy">
      <p>浏览器不允许自动复制。长按文字，选「全选」后拷贝。</p>
      <textarea readonly value={manual} use:selectAll></textarea>
      <button class="rm-pill" type="button" onclick={() => manual = ''}>完成</button>
    </div>
  </MeasureDialog>
{/if}

<style>
  button {
    min-height: 44px;
    border: 0;
    color: inherit;
    font: inherit;
    cursor: pointer;
    pointer-events: auto;
  }
  button.full { flex: 1; border-radius: 14px; background: var(--foreground-color); color: var(--background-color); font-weight: 650; }
  .manual-copy { display: flex; flex-direction: column; height: 100%; }
  textarea { flex: 1; min-height: 0; padding: 12px; font-size: 16px; user-select: text; -webkit-user-select: text; }
</style>
