<script lang="ts">
  import { attention, describeSample, KIND_LABEL, resultLabel } from '@utils/viewer/diagnostics'
  import { records, KEEP, type ViewerDiagnostics } from './measurement.svelte'
  import ReportDialog from './ReportDialog.svelte'
  import type { ClipboardSession } from './clipboard'

  let { diagnostics, clipboard, hidden }: {
    diagnostics: ViewerDiagnostics
    clipboard: ClipboardSession
    hidden: boolean
  } = $props()
  let expanded = $state(false)
  let report = $state(false)
  const live = $derived(diagnostics.live)
  const photo = $derived(live?.kind === 'image')
  const ms = (value?: number) => value === undefined ? '—' : value + ' ms'
</script>

<div class="diagnostics" inert={hidden} class:hidden>
  <button class="brief" title="换帖测量详情" type="button" aria-expanded={expanded} onclick={() => expanded = !expanded}>
    <span class="rm-glass" class:warn={live && !!attention(live)} class:bad={live?.outcome} class:ready={live?.frame !== undefined}>
      {#if !live}等待换帖
      {:else if live.outcome}{live.outcome === 'failed' ? '加载失败' : '不可用'}
      {:else if live.frame === undefined}{photo ? '等待图片' : '等待首帧'}
      {:else}{photo ? '图片' : '首帧'} {ms(live.frame)}{/if}
    </span>
  </button>
  {#if expanded}
    <section class="rm-glass">
      {#if live}
        <div class="live" title={describeSample(live)}>
          <div><strong>{KIND_LABEL[live.kind]} · #{Math.min(KEEP, records.samples.length + 1)}</strong>
            {live.prepared ? '已备' : '未备'}{attention(live) ? ' · ' + attention(live) : ''}</div>
          <div>首个画面 <b>{ms(live.content)}</b></div>
          <div>{photo ? '图片可用' : '视频首帧'} <b>{resultLabel(live, true)}</b></div>
          {#if photo}
            <small>{live.failure ? '浏览器加载 ' + ms(live.decode) : '下载 ' + ms(live.download) + ' · 解码 ' + ms(live.decode)}</small>
            <small>{live.failure ? '直读失败 ' + live.failure : live.pixels ? live.pixels + ' MP · ' + (live.format ?? '') : '等待原图信息'}
              {live.details?.length ? ' · 细节 ' + live.details.length + ' 块' : ''}</small>
          {:else}
            <div>封面移除 <b>{ms(live.revealed)}</b></div>
            <small>已缓冲 {live.ahead ?? '—'} s · 长帧 {live.longFrames} 次</small>
          {/if}
        </div>
      {:else}
        <p>上下换帖后开始计时</p>
      {/if}
      <footer>
        <button class="rm-pill" type="button" onclick={() => { clipboard.cancel(); report = true }}>查看报告</button>
        <!-- Opening the report invalidates any pending quick-copy result. -->
        {#if !report && !hidden}
          <!-- Load before the gesture so Safari can copy synchronously. -->
          {#await import('./CopyReport.svelte')}
            <button class="rm-pill" type="button" disabled>准备复制…</button>
          {:then copy}
            <copy.default {live} {clipboard} />
          {:catch}
            <button class="rm-pill" type="button" disabled>复制不可用</button>
          {/await}
        {/if}
      </footer>
    </section>
  {/if}
</div>

{#if report}
  <ReportDialog viewer={diagnostics} onclose={() => report = false} />
{/if}

<style>
  .diagnostics {
    position: absolute;
    top: 0;
    left: 0;
    font: 13px/1.6 var(--font-sans);
    font-variant-numeric: tabular-nums;
    color: var(--foreground-color);
  }
  /* Keep the brief in the toolbar. Only its open panel reserves space
     next to a notice, so a lone notice stays centred. */
  .diagnostics:has(section) {
    position: static;
    margin-top: calc(-1 * var(--status-offset));
  }
  /* Stay out of flow while hidden. WebKit still needs a styled box for
     glass changes made in another tab while the menu is open. */
  .diagnostics.hidden, :global(.overlay:has(.speed-feedback)) .diagnostics {
    visibility: hidden;
    position: absolute;
    margin-top: 0;
  }
  button { color: inherit; font: inherit; border: 0; min-height: var(--tap); cursor: pointer; pointer-events: auto; padding: 0; }
  .brief { background: none; display: grid; place-items: center; width: 136px; }
  .brief span {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    font-weight: 600;
    --glass-floor: 58%;
    width: 100%;
    height: 34px;
    border-radius: 30px;
    white-space: nowrap;
  }
  @media (hover: hover) and (pointer: fine) {
    .brief:hover span { outline: 1px solid var(--glass-line); outline-offset: -1px; }
  }
  .brief:active span { --glass-floor: 80%; scale: 0.96; }
  span::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: var(--muted-color); }
  .ready::before { background: var(--status-good); }
  .warn::before { background: var(--status-warn); }
  .bad::before { background: var(--status-bad); }
  span::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  [aria-expanded=true] span::after { transform: rotate(225deg); }
  section { margin-top: 4px; --glass-floor: 68%; border-radius: 16px; width: 232px; text-align: center; }
  .live { padding: 12px 16px; color: var(--muted-color); }
  .live div { display: flex; justify-content: space-between; }
  b, strong { color: var(--foreground-color); }
  small { display: block; text-align: left; font-size: 12px; }
  p { padding-top: 14px; }
  footer { display: grid; grid-template-columns: 1fr 1fr; border-top: 1px solid var(--line-color); }
  @media (pointer: coarse) {
    .brief { margin-left: 48px; width: clamp(104px, 100vw - 216px, 136px); }
  }
  @media (max-width: 350px) {
    .brief { font-size: 12px; }
    .brief span { gap: 4px; }
  }
  @media (orientation: landscape) and (max-height: 420px) {
    /* Move the actions beside the readings so they keep full-height taps
       without covering the title and timeline of a short screen. */
    section {
      width: 232px;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 62px;
    }
    .live { padding: 5px 8px; line-height: 1.28; }
    footer {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 1fr;
      border-top: 0;
      border-left: 1px solid var(--line-color);
    }
  }
</style>
