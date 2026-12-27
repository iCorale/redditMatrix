<script module lang="ts">
  import { createVisit, type VisitStart } from '@utils/viewer/deepVisit'
  import { records, KEEP, type ViewerDiagnostics } from './measurement.svelte'

  function startVisit(info: VisitStart) {
    const visit = createVisit(info)
    records.addVisit(visit.summary)
    return visit
  }
</script>

<script lang="ts">
  import Close from '~icons/mdi/close'
  import FilterVariant from '~icons/mdi/filter-variant'
  import Check from '~icons/mdi/check'
  import SegmentedChoice from '../SegmentedChoice.svelte'
  import { measurement } from '@store/diagnostics.svelte'
  import { describeVisit, groupStats } from '@utils/viewer/report'
  import { attention, KIND_LABEL } from '@utils/viewer/diagnostics'
  import CopyReport from './CopyReport.svelte'
  import MeasurementRecord from './MeasurementRecord.svelte'

  let { viewer, onclose }: { viewer?: ViewerDiagnostics; onclose: () => void } = $props()
  const modes = [{ value: 'normal', label: '日常' }, { value: 'deep', label: '深度诊断' }] as const
  const scopes = [
    { value: 'all', label: '全部' }, { value: 'post', label: '跨帖' }, { value: 'gallery', label: '帖内' }
  ] as const
  const preparation = [
    { value: 'all', label: '全部' }, { value: 'warm', label: '已备' }, { value: 'cold', label: '未备' }
  ] as const
  let issues = $state(false)
  let showEarlierVisits = $state(false)
  let refresh = $state(0)
  // Only an open report watches the raw visit and the live media counters.
  // The player and grid never subscribe to the counters they update.
  $effect(() => {
    if (!viewer) return
    const timer = setInterval(() => { if (!document.hidden) refresh++ }, 500)
    return () => clearInterval(timer)
  })
  const report = $derived.by(() => {
    void refresh
    return {
      visits: records.visits.map(v => ({ ...v })).reverse(),
      samples: records.snapshot(viewer)
    }
  })
  const { samples, visits } = $derived(report)
  let scope = $state<(typeof scopes)[number]['value']>('all')
  let warmth = $state<(typeof preparation)[number]['value']>('all')
  let scopeControl = $state.raw<ReturnType<typeof SegmentedChoice>>()
  const filtered = $derived(samples.filter(s =>
    (scope === 'all' || scope === s.context?.scope) &&
    (warmth === 'all' || s.prepared === (warmth === 'warm'))))
  const groups = $derived(groupStats(filtered))
  const recent = $derived([...filtered].reverse())
  const filtering = $derived(scope !== 'all' || warmth !== 'all')
</script>

<header>
  <h2>换帖测量</h2>
  <button class="close rm-pill rm-press" type="button" aria-label="关闭报告" onclick={onclose}><Close /></button>
</header>
{#if !viewer}
  <button type="button" class="toggle rm-glass-action" role="switch" aria-checked={measurement.enabled}
    onclick={() => measurement.set(!measurement.enabled)}>在此标签页测量 <i></i></button>
{/if}
<div class="scroll" class:empty={!samples.length && !visits.length}>
  {#if !viewer && measurement.enabled}
    <div class="mode">
      <SegmentedChoice label="采集模式" options={modes} value={measurement.startVisit ? 'deep' : 'normal'}
        onchange={value => measurement.setDepth(value === 'deep' ? startVisit : undefined)} />
      <p>{measurement.startVisit ? '另记开图、手势、视频前进、声音、变速、资源和返回。刷新或关闭测量后回到日常模式。' : '记录换帖与图集切换。遇到开图慢、变速回退时可选深度诊断。'}</p>
    </div>
  {/if}
  {#if visits.length}
    <div class="visits">
      <b>深度诊断</b>
      <small>最近 {visits.length} 次访问 · 单独统计</small>
      {#each (showEarlierVisits ? visits : visits.slice(0, 2)) as visit, i (visit.number)}
        {@const lines = describeVisit(visit)}
        <details open={i === 0}>
          <summary class="rm-glass-action"><span>{lines[0]}</span></summary>
          {#each lines.slice(1) as line (line)}<p>{line}</p>{/each}
        </details>
      {/each}
      {#if visits.length > 2}
        <button type="button" class="rm-glass-action" aria-expanded={showEarlierVisits} onclick={() => showEarlierVisits = !showEarlierVisits}>
          {showEarlierVisits ? '收起更早访问' : '查看更早的 ' + (visits.length - 2) + ' 次访问'}
        </button>
      {/if}
    </div>
  {/if}
  {#if !samples.length}
    <p>{measurement.enabled ? '上下换帖或在图集内切图开始计时。首项不计入换帖统计。' : '开启后，在灯箱顶部查看每次换帖的耗时。'}</p>
  {:else}
    <div class="row window">
      <small>{samples.length} / {KEEP} 条 · <span>刷新后清除</span></small>
      {#if filtering}
        <button type="button" class="rm-glass-action" onclick={event => {
          scope = warmth = 'all'
          if (!event.detail) scopeControl?.focusFirst()
        }}>重置筛选</button>
      {/if}
    </div>
    <div class="filters">
      <small>切换范围</small>
      <SegmentedChoice bind:this={scopeControl} label="切换范围" options={scopes} value={scope}
        onchange={value => scope = value} />
      <small>准备状态</small>
      <SegmentedChoice label="准备状态" options={preparation} value={warmth}
        onchange={value => warmth = value} />
    </div>
    {#each groups as stats (stats.key)}
      {@const n = stats.group.length}
      <section>
        <div class="row">
          <b>{KIND_LABEL[stats.kind]}{stats.kind === 'image' ? '可用' : '首帧'}</b>
          <small class="scope">{stats.scope} · ms</small>
          <small>有效 {stats.times.length} / {n}</small>
        </div>
        {#if stats.times.length}
          <div class="metrics">
            <span>中位数 <b>{stats.median}</b></span>
            <span>P90 <b>{stats.p90}</b></span>
            <span>P95 <b>{stats.p95}</b></span>
            <span>最慢 <b>{stats.max}</b></span>
          </div>
          <div class="chart" aria-label="首次成功耗时趋势，从旧到新">
            {#each stats.times as time, i (i)}
              <i style:height={time / Math.max(1, stats.max ?? 0) * 100 + '%'} title="{time} ms"></i>
            {/each}
          </div>
        {/if}
        <small>已备 {stats.prepared}/{n} · 转圈 {stats.spinners} · 长帧 {stats.longFrames}</small>
        <small>首个画面 {stats.content}/{n}{stats.kind === 'image' ? '' : ' · 撤封面 ' + stats.revealed + '/' + n}</small>
        <small>交接中位 / P90　{stats.handoff} ms（{stats.handoffs}/{n}）</small>
        {#if stats.kind !== 'image'}
          <small>卡顿 {stats.stalls} 次 · {stats.stallMs} ms　定位 {stats.seeks} 次</small>
          {#if stats.presented}<small>丢帧 {stats.dropped} / {stats.presented}</small>{/if}
          {#each stats.playback as line (line)}<small>{line}</small>{/each}
        {/if}
        {#if stats.outcomes}<small class="flagged">{stats.outcomes}</small>{/if}
      </section>
    {/each}
    {#if !groups.length}
      <p>没有符合筛选条件的记录</p>
    {:else}
      <small>柱形从旧到新，最高为组内最慢值。仅统计前台首试成功的图片或视频帧。首帧前干预、重试和数据就绪回退单列。</small>
    {/if}
    <div class="row recent">
      <b>最近记录</b>
      <button class="issues rm-pill" type="button" aria-pressed={issues} onclick={() => issues = !issues}>
        {#if issues}<Check />{:else}<FilterVariant />{/if}
        只看异常
      </button>
    </div>
    {#each recent as sample (sample.sequence)}
      {#if !issues || attention(sample)}
        <MeasurementRecord {sample} />
      {/if}
    {/each}
    {#if issues && !filtered.some(attention)}<p>暂无异常记录</p>{/if}
  {/if}
</div>
{#if records.removed || samples.length || visits.length}
  <footer>
    <button class="rm-pill" type="button" onclick={() => {
      if (records.removed) records.undo()
      else { records.clear(viewer); showEarlierVisits = issues = false; scope = warmth = 'all' }
    }}>{records.removed ? '撤销清空（' + records.removed + ' 条）' : '清空记录'}</button>
    {#if samples.length || visits.length}<CopyReport {viewer} full />{/if}
  </footer>
{/if}

<style>
  header, footer, .row, .toggle {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-s);
  }
  h2 { margin: 0; font-size: 1.25rem; line-height: 1.25; }
  .close {
    display: grid;
    place-items: center;
    padding: 0;
    width: var(--tap);
    height: var(--tap);
    flex: none;
  }
  .close :global(svg) { width: var(--icon); height: var(--icon); }
  .toggle { padding: 0 var(--space-xs); margin-inline: calc(-1 * var(--space-xs)); }
  .toggle i {
    box-sizing: content-box;
    width: 38px;
    flex: none;
    background: color-mix(in srgb, var(--foreground-color) 54%, var(--glass-body));
    border-radius: 999px;
    padding: 3px;
    box-shadow: inset 0 1px 3px rgb(var(--shadow-color) / 0.2);
    transition: background 160ms;
  }
  .toggle i::before {
    content: '';
    display: block;
    background: var(--background-color);
    border-radius: 50%;
    width: 20px;
    height: 20px;
    box-shadow: var(--control-shadow);
    transition: transform 300ms var(--ease-spring), scale var(--release-duration) var(--ease-spring);
  }
  .toggle:active i::before { scale: 1.18 1.08; transition-duration: var(--press-duration); }
  [aria-checked=true] i { background: var(--accent-color); }
  [aria-checked=true] i::before { background: var(--on-solid-accent); transform: translateX(18px); }
  @media (forced-colors: active) {
    .toggle i { outline: 1px solid ButtonText; }
    .toggle[aria-checked] i::before { forced-color-adjust: none; background: ButtonText; }
  }
  /* Reserve four pixels outside each control for its keyboard focus ring. */
  .scroll {
    overflow: auto;
    flex: 1;
    overscroll-behavior: contain;
    padding: var(--space-s) 4px;
    margin-inline: -4px;
    scroll-padding: var(--space-s);
  }
  small, details, p { font-size: var(--text-note); color: var(--muted-color); }
  .scroll.empty { flex: 0 1 auto; }
  p { line-height: 1.6; margin: var(--space-s) 0; text-wrap: pretty; }
  .mode { margin: var(--space-xs) 0 var(--space-m); }
  .visits { padding-block: var(--space-m); border-bottom: 1px solid var(--line-color); }
  .visits > b { color: var(--foreground-color); }
  .visits > small { margin-left: var(--space-s); }
  .visits details {
    margin-top: var(--space-s);
    padding-top: var(--space-xs);
    border-top: 1px solid var(--line-color);
    overflow-wrap: anywhere;
  }
  .visits p { padding-inline: var(--space-s); }
  .window { min-height: var(--tap); }
  .window span { white-space: nowrap; }
  .window button, .visits button { font-size: var(--text-note); padding-inline: var(--space-s); }
  .filters {
    display: grid;
    align-items: center;
    grid-template-columns: auto minmax(0, 1fr);
    gap: var(--space-s) var(--space-m);
    margin-bottom: var(--space-m);
  }
  .filters small { font-weight: 600; }
  section {
    padding: var(--space-m) var(--page-inset);
    background: color-mix(in srgb, var(--foreground-color) 6%, transparent);
    border-radius: var(--radius-m);
    margin-block: var(--space-s);
  }
  .scope { margin-right: auto; }
  section .row { flex-wrap: wrap; gap: var(--space-s); }
  section small { display: block; line-height: 1.65; }
  .metrics {
    display: grid;
    grid-template-columns: repeat(4, minmax(0, 1fr));
    gap: var(--space-s);
    margin-top: var(--space-m);
    color: var(--muted-color);
    font-size: var(--text-meta);
  }
  .metrics b { display: block; font-size: 1.125rem; color: var(--foreground-color); overflow-wrap: anywhere; }
  @media (max-width: 365px) { .metrics { grid-template-columns: repeat(2, 1fr); } }
  .chart { height: 36px; display: flex; gap: 3px; align-items: end; margin-block: var(--space-s); border-bottom: 1px solid var(--glass-line); }
  .chart i { flex: 1; max-width: 24px; min-height: 2px; border-radius: 3px 3px 0 0; background: var(--status-good); }
  .recent { margin: var(--space-m) 0 var(--space-s); }
  .issues { display: inline-flex; align-items: center; gap: var(--space-xs); }
  .issues :global(svg) { width: var(--icon-small); height: var(--icon-small); }
  .issues[aria-pressed=true] { background: var(--accent-soft); }
  .flagged { color: var(--status-warn); }
  footer { flex-wrap: wrap; padding-top: var(--space-m); border-top: 1px solid var(--line-color); }
  footer button { flex: 1 1 auto; }
  @container measure (max-width: 13.5rem) {
    .filters { grid-template-columns: minmax(0, 1fr); }
    .filters small { line-height: 1.2; }
    .row { flex-wrap: wrap; }
  }
  @media (orientation: landscape) and (max-height: 420px) {
    .scroll { padding-block: var(--space-xs); }
    footer { padding-top: var(--space-xs); }
    @container measure (min-width: 20rem) {
      .filters { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--space-xs) var(--space-s); }
      .filters small:nth-of-type(2) { grid-area: 1 / 2; }
    }
  }
</style>
