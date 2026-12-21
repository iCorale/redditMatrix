<script lang="ts">
  import { attention, describeSample, KIND_LABEL, resultLabel } from '@utils/viewer/diagnostics'
  import { records, KEEP, type ViewerDiagnostics } from './measurement.svelte'
  import ReportDialog from './ReportDialog.svelte'

  let { diagnostics, hidden }: { diagnostics: ViewerDiagnostics; hidden: boolean } = $props()
  let expanded = $state(false)
  let report = $state(false)
  const live = $derived(diagnostics.live)
  const photo = $derived(live?.kind === 'image')
  const ms = (value?: number) => value === undefined ? '—' : value + ' ms'
</script>

<div class="diagnostics" inert={hidden} class:hidden>
  <button class="brief" title="换帖测量详情" type="button" aria-expanded={expanded} onclick={() => expanded = !expanded}>
    <span class:warn={live && !!attention(live)} class:bad={live?.outcome} class:ready={live?.frame !== undefined}>
      {#if !live}等待换帖
      {:else if live.outcome}{live.outcome === 'failed' ? '加载失败' : '不可用'}
      {:else if live.frame === undefined}{photo ? '等待图片' : '等待首帧'}
      {:else}{photo ? '图片' : '首帧'} {ms(live.frame)}{/if}
    </span>
  </button>
  {#if expanded}
    <section>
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
        <button type="button" onclick={() => report = true}>查看报告</button>
        <!-- Opening the report invalidates any pending quick-copy result. -->
        {#if !report}
          <!-- Load before the gesture so Safari can copy synchronously. -->
          {#await import('./CopyReport.svelte')}
            <button type="button" disabled>准备复制…</button>
          {:then copy}
            <copy.default {live} />
          {:catch}
            <button type="button" disabled>复制不可用</button>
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
    position: fixed;
    top: var(--lb-top);
    left: calc(12px + env(safe-area-inset-left));
    z-index: 11;
    font: 13px/1.6 var(--font-sans);
    font-variant-numeric: tabular-nums;
    color: white;
    pointer-events: none;
  }
  .hidden { visibility: hidden; }
  button { background: none; color: inherit; font: inherit; border: 0; min-height: 44px; cursor: pointer; pointer-events: auto; padding: 0; }
  .brief { display: grid; place-items: center; width: 136px; }
  .brief span {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    font-weight: 600;
    background: #19191dda;
    width: 100%;
    height: 34px;
    border-radius: 30px;
    white-space: nowrap;
  }
  span::before { content: ''; width: 7px; height: 7px; border-radius: 50%; background: #bbb; }
  .ready::before { background: #75e3bc; }
  .warn::before { background: #ffc570; }
  .bad::before { background: #ff8585; }
  span::after { content: ''; width: 5px; height: 5px; border: solid #ccc; border-width: 0 1.5px 1.5px 0; transform: rotate(45deg); }
  [aria-expanded=true] span::after { transform: rotate(225deg); }
  section { margin-top: 4px; background: #17171bf2; border-radius: 16px; width: 232px; text-align: center; }
  .live { padding: 12px 16px; color: #c6c6cd; }
  .live div { display: flex; justify-content: space-between; }
  b, strong { color: white; }
  small { display: block; text-align: left; font-size: 12px; }
  p { padding-top: 14px; }
  footer { display: grid; grid-template-columns: 1fr 1fr; border-top: 1px solid #fff2; }
  @media (pointer: coarse) {
    .brief { margin-left: 48px; width: clamp(104px, 100vw - 216px, 136px); }
  }
  @media (max-width: 350px) {
    .brief { font-size: 12px; }
    .brief span { gap: 4px; }
  }
</style>
