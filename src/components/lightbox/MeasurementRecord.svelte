<script lang="ts">
  import { attention, describeSample, KIND_LABEL, resultLabel, SCOPE_LABEL, type Sample } from '@utils/viewer/diagnostics'
  import { describePatch, playbackLines } from '@utils/viewer/report'

  let { sample }: { sample: Sample } = $props()
  const flagged = $derived(attention(sample))
  let open = $state(false)
</script>

<details bind:open ontoggle={event => {
  const node = event.currentTarget
  if (node.open) node.scrollIntoView({ block: 'nearest' })
}}>
  <summary class="rm-glass-action">
    <span>
      <small>#{sample.sequence}</small> {KIND_LABEL[sample.kind]}
      <small>{SCOPE_LABEL[sample.context?.scope ?? 'post']} · {!sample.outcome && flagged || (sample.prepared ? '已备' : '未备')}</small>
    </span>
    <b class:flagged={!!flagged}>{resultLabel(sample, !sample.ended)}</b>
  </summary>
  <div>{describeSample(sample)}</div>
  {#if open}
    {#each [sample, sample.retry] as attempt, index (index)}
      {#if attempt?.trace}
        {#each playbackLines(attempt.trace, index === 1) as line, i (i)}
          {#if i === 0}<small>{line}</small>{:else}<p>{line}</p>{/if}
        {/each}
      {/if}
      {#if attempt?.details}
        {#if index}<small>最近重试细节</small>{/if}
        {#each attempt.details as patch, i (patch.ordinal)}
          <p>{describePatch(patch, i)}</p>
        {/each}
      {/if}
    {/each}
  {/if}
</details>

<style>
  details {
    color: var(--muted-color);
    font-size: var(--text-note);
    border-top: 1px solid var(--line-color);
    overflow-wrap: anywhere;
    line-height: 1.75;
    padding-block: var(--space-xs);
  }
  details[open] { padding-bottom: var(--space-m); }
  div, p { margin: var(--space-s) var(--space-s) 0; }
  small { color: var(--muted-color); font-size: var(--text-note); }
  b { text-align: right; max-width: 9em; }
  .flagged { color: var(--status-warn); }
</style>
