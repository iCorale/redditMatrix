<script lang="ts">
  import Pulse from '~icons/mdi/pulse'
  import { lens } from '../GlassLens.svelte'
  import { attention, describeSample, KIND_LABEL, latest, playbackLabel, resultLabel } from '@utils/viewer/diagnostics'
  import type { ViewerDiagnostics } from './measurement.svelte'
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
  const attempt = $derived(live && latest(live))
  const photo = $derived(live?.kind === 'image')
  const ms = (value?: number) => value === undefined ? '—' : value + ' ms'
  const reading = $derived(attempt?.frameSource === 'data' ? '就绪' : live?.retry ? '恢复' : photo ? '图片' : '首帧')
  // Keep the narrow toolbar legible. Details and exports retain milliseconds.
  function shortTime(value: number) {
    if (value < 10000) return ms(value)
    if (value < 3600000) return Math.round(value / 1000) + ' s'
    return Math.round(value / 3600000) + ' h'
  }
</script>

<div class="diagnostics" inert={hidden} class:hidden>
  <button class="brief" title="换帖测量详情" type="button" aria-expanded={expanded} onclick={() => expanded = !expanded}>
    <span {@attach lens} class="measure-face rm-glass-before rm-toolbar" class:warn={live && !!attention(live)} class:bad={attempt?.outcome || attempt?.playbackFailed} class:ready={attempt?.frame !== undefined}>
      <i aria-hidden="true"></i>
      {#if !live || !attempt}等待换帖
      {:else if attempt.playbackFailed}播放故障
      {:else if live.retry && (attempt.outcome || attempt.frame === undefined)}{resultLabel(live, true)}
      {:else if attempt.outcome}{attempt.outcome === 'failed' ? '加载失败' : '不可用'}
      {:else if attempt.frame === undefined}{photo ? '等待图片' : '等待首帧'}
      {:else}{reading} {shortTime(attempt.frame)}{/if}
    </span>
  </button>
  {#if expanded}
    <section {@attach lens} class="measure-panel rm-glass-before rm-hud">
      {#if live && attempt}
        <div class="live" title={describeSample(live)}>
          <div><strong>{KIND_LABEL[live.kind]} · #{live.sequence}</strong>
            {#if live.retry}重试 {live.retries} 次{:else}{live.context?.scope === 'gallery' ? '帖内' : '跨帖'} · {live.prepared ? '已备' : '未备'}{/if}</div>
          <div>{live.retry ? '本次画面' : '首个画面'} <b>{ms(attempt.content)}</b></div>
          <div>{photo ? '图片可用' : attempt.frameSource === 'data' ? '数据回退' : '视频首帧'} <b>{resultLabel(live, true)}</b></div>
          {#if photo}
            <small>{attempt.failure ? '浏览器加载 ' + ms(attempt.decode) : '下载 ' + ms(attempt.download) + ' · 解码 ' + ms(attempt.decode)}</small>
            <small>{attempt.failure ? '直读失败 ' + attempt.failure : attempt.pixels ? attempt.pixels + ' MP · ' + (attempt.format ?? '') : '等待原图信息'}
              {attempt.details?.length ? ' · 细节 ' + attempt.detailCount + ' 块' : ''}</small>
          {:else}
            {@const status = playbackLabel(attempt)}
            <div>封面移除 <b>{ms(attempt.revealed)}</b></div>
            <small>已缓冲 {attempt.ahead ?? '—'} s · 长帧 {attempt.longFrames} 次</small>
            {#if status}<small>{status}</small>{/if}
          {/if}
        </div>
      {:else}
        <p>换帖或在图集内切图后开始计时</p>
      {/if}
      <footer>
        <button class="rm-glass-action" type="button" aria-haspopup="dialog"
          onclick={() => { clipboard.cancel(); report = true }}><Pulse />查看报告</button>
        <!-- Opening the report invalidates any pending quick-copy result. -->
        {#if !report && !hidden}
          <!-- Load before the gesture so Safari can copy synchronously. -->
          {#await import('./CopyReport.svelte')}
            <button class="rm-glass-action" type="button" disabled>准备复制…</button>
          {:then copy}
            <copy.default viewer={diagnostics} {clipboard} />
          {:catch}
            <button class="rm-glass-action" type="button" disabled>复制不可用</button>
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
    opacity: 0;
    position: absolute;
    margin-top: 0;
  }
  .brief {
    display: grid;
    place-items: center;
    width: 136px;
    min-height: var(--tap);
    padding: 0;
    color: inherit;
    font: inherit;
    border: 0;
    background: none;
    cursor: pointer;
    pointer-events: auto;
  }
  .measure-face, .measure-panel { position: relative; isolation: isolate; }
  .brief span {
    transition: scale var(--release-duration) var(--ease-spring);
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
    font-variant-numeric: tabular-nums;
  }
  @media (hover: hover) and (pointer: fine) {
    .brief:hover span { outline: 1px solid var(--glass-line); outline-offset: -1px; }
  }
  .brief:focus-visible { outline: none; }
  .brief:focus-visible span { outline: 2px solid currentColor; outline-offset: -2px; }
  .brief:active span { --glass-floor: 80%; scale: 0.96; transition-duration: var(--press-duration); }
  .brief i { flex: none; width: 7px; height: 7px; border-radius: 50%; background: var(--muted-color); }
  .brief .ready i { background: var(--status-good); }
  .brief .warn i { background: var(--status-warn); }
  .brief .bad i { background: var(--status-bad); }
  span::after { content: ''; width: 5px; height: 5px; border: solid currentColor; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  [aria-expanded=true] span::after { transform: rotate(225deg); }
  section {
    --glass-floor: 70%;
    margin-top: 4px;
    border-radius: var(--radius-m);
    width: var(--measure-width);
    text-align: center;
  }
  .live { padding: 10px 14px; color: color-mix(in srgb, var(--foreground-color) 82%, var(--background-color)); }
  .live div { display: flex; justify-content: space-between; }
  b, strong { color: var(--foreground-color); }
  small { display: block; text-align: left; font-size: 12px; }
  p { padding: 14px 8px; margin: 0; }
  footer { display: grid; grid-template-columns: 1fr 1fr; padding: 4px; gap: 2px; border-top: 1px solid var(--line-color); }
  footer :global(.rm-glass-action) {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 6px;
    min-width: 0;
    padding: 0 4px;
    border-radius: 10px;
    pointer-events: auto;
    font-size: 14px;
  }
  footer :global(svg) { width: 18px; height: 18px; }
  footer :global(button:disabled) { opacity: 0.55; cursor: default; background: none; }
  footer :global(button:focus-visible) { outline-offset: -2px; }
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
      display: grid;
      grid-template-columns: minmax(0, 1fr) 68px;
    }
    .live { padding: 5px 8px; line-height: 1.28; }
    footer :global(svg) { display: none; }
    footer :global(.rm-glass-action) { font-size: 13px; padding: 0 2px; }
    footer {
      grid-template-columns: 1fr;
      grid-template-rows: 1fr 1fr;
      border-top: 0;
      border-left: 1px solid var(--line-color);
    }
  }
  @media (max-height: 600px) {
    /* Six video readings fit next to the two full-height action buttons. */
    :global(.has-timeline) .live { padding: 3px 8px; line-height: 1.2; }
  }
</style>
