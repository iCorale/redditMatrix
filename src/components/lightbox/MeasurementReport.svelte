<script lang="ts">
  import { measurement } from '@store/diagnostics.svelte'
  import { describePatch, frameStats } from '@utils/viewer/report'
  import { attention, describeSample, KIND_LABEL, resultLabel } from '@utils/viewer/diagnostics'
  import { records, KEEP, type ViewerDiagnostics } from './measurement.svelte'
  import CopyReport from './CopyReport.svelte'

  let { viewer, onclose }: { viewer?: ViewerDiagnostics; onclose: () => void } = $props()
  let issues = $state(false)
  const live = $derived(viewer?.live)
  const samples = $derived(records.snapshot(live))
  const kinds = $derived([...new Set(samples.map(s => s.kind))])
  const recent = $derived([...samples].reverse())
</script>

<header>
  <strong>换帖测量</strong>
  <button class="rm-pill" type="button" aria-label="关闭报告" onclick={onclose}>×</button>
</header>
{#if !viewer}
  <button type="button" class="toggle" role="switch" aria-checked={measurement.enabled}
    onclick={() => measurement.set(!measurement.enabled)}>在此标签页测量 <i></i></button>
{/if}
<div class="scroll">
  {#if !samples.length}
    <p>{measurement.enabled ? '打开灯箱，上下换帖开始测量。首帖不计入。' : '开启后，在灯箱顶部查看每次换帖的耗时。'}</p>
  {:else}
    <small>{samples.length} / {KEEP} 条 · 仅保留最近记录，刷新后清除</small>
    {#each kinds as kind (kind)}
      {@const group = samples.filter(s => s.kind === kind)}
      {@const stats = frameStats(group)}
      {@const peak = Math.max(1, ...stats.times)}
      <section>
        <div class="row">
          <b>{KIND_LABEL[kind]}{kind === 'image' ? '可用' : '首帧'}</b>
          <small>有效 {stats.times.length} / {group.length}</small>
        </div>
        {#if stats.times.length}
          <div class="metrics">
            <span>中位数 <b>{stats.median}</b> ms</span>
            <span>P90 <b>{stats.p90}</b> ms</span>
          </div>
          <div class="chart" aria-label="耗时趋势，从旧到新">
            {#each stats.times as time, i (i)}
              <i style:height={time / peak * 100 + '%'} title="{time} ms"></i>
            {/each}
          </div>
        {/if}
        <small>已备 {group.filter(s => s.prepared).length}/{group.length} · 转圈 {group.filter(s => s.spinner).length}
          · 卡顿 {group.reduce((n, s) => n + s.stalls, 0)} · 长帧 {group.reduce((n, s) => n + s.longFrames, 0)}</small>
      </section>
    {/each}
    <small>柱高按各组最大耗时缩放，从左至右由旧到新。</small>
    <div class="row">
      <b>最近记录</b>
      <button class="rm-pill" type="button" aria-pressed={issues} onclick={() => issues = !issues}>{issues ? '✓ ' : ''}只看异常</button>
    </div>
    {#each recent as sample, index (index)}
      {@const flagged = attention(sample)}
      {#if !issues || flagged}
        <details>
          <summary>
            <small>#{samples.length - index}</small> {KIND_LABEL[sample.kind]}
            <small>{!sample.outcome && flagged || (sample.prepared ? '已备' : '未备')}</small>
            <b class:flagged={!!flagged}>{resultLabel(sample, sample === live)}</b>
          </summary>
          {describeSample(sample)}
          {#each sample.details ?? [] as patch, i (i)}
            <p>{describePatch(patch, i)}</p>
          {/each}
        </details>
      {/if}
    {/each}
    {#if issues && !samples.some(attention)}<p>暂无异常记录</p>{/if}
  {/if}
</div>
<footer>
  {#if records.removed || samples.length}
    <button class="rm-pill" type="button" onclick={() => {
      if (records.removed) records.undo()
      else { records.clear(viewer); issues = false }
    }}>{records.removed ? '撤销清空（' + records.removed + ' 条）' : '清空记录'}</button>
  {/if}
  {#if samples.length}<CopyReport {live} full />{/if}
</footer>

<style>
  header, footer, .row, .toggle, .metrics {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
  }
  strong { font-size: 20px; }
  header button { width: var(--tap); font-size: 24px; }
  .toggle { padding: 0; }
  .toggle i {
    box-sizing: content-box;
    width: 38px;
    flex: none;
    background: #65656c;
    border-radius: 16px;
    padding: 3px;
    box-shadow: inset 0 1px 3px #0004;
    transition: background 160ms;
  }
  .toggle i::before {
    content: '';
    display: block;
    background: white;
    border-radius: 50%;
    width: 20px;
    height: 20px;
    box-shadow: 0 1px 4px #0005;
    transition: transform 300ms var(--ease-spring), scale 300ms var(--ease-spring);
  }
  @media (hover: hover) and (pointer: fine) {
    .toggle:hover i { outline: 2px solid var(--glass-line); outline-offset: 2px; }
  }
  .toggle:active i::before {
    box-shadow: 0 1px 5px #0004;
    scale: 1.18 1.08;
  }
  [aria-checked=true] i { background: var(--accent-color); box-shadow: inset 0 0 0 1px #ffffff40; }
  [aria-checked=true] i::before { background: var(--on-solid-accent); transform: translateX(18px); }
  @media (forced-colors: active) {
    .toggle i { outline: 1px solid ButtonText; }
    .toggle[aria-checked] i::before { forced-color-adjust: none; background: ButtonText; }
  }
  .scroll { overflow: auto; flex: 1; overscroll-behavior: contain; padding-block: 8px; }
  section { padding: 14px; background: var(--surface-2); border-radius: 16px; margin: 10px 0; }
  small, details, p { font-size: 13px; color: var(--muted-color); }
  .metrics { color: var(--muted-color); margin-top: 6px; }
  .metrics b { font-size: 22px; color: var(--foreground-color); }
  .chart { height: 36px; display: flex; gap: 3px; align-items: end; margin: 6px 0; border-bottom: 1px solid var(--glass-line); }
  .chart i { flex: 1; max-width: 24px; min-height: 2px; border-radius: 3px 3px 0 0; background: var(--status-good); }
  details { border-top: 1px solid var(--line-color); overflow-wrap: anywhere; }
  details[open] { padding-bottom: 12px; }
  summary { cursor: pointer; color: var(--foreground-color); font-size: 14px; line-height: 46px; }
  summary small { display: inline-block; min-width: 30px; }
  summary b { float: right; }
  .flagged, [aria-pressed=true] { color: var(--status-warn); }
  footer:not(:empty) { padding-top: 10px; border-top: 1px solid var(--glass-line); }
</style>
