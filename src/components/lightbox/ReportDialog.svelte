<script lang="ts">
  import type { ViewerDiagnostics } from './measurement.svelte'
  import MeasureDialog from './MeasureDialog.svelte'

  let { viewer, onclose }: { viewer?: ViewerDiagnostics; onclose: () => void } = $props()
</script>

<MeasureDialog label="换帖测量" {onclose}>
  {#await import('./MeasurementReport.svelte')}
    <button class="report-state rm-glass-action" type="button" onclick={onclose}>
      <span class="rm-spinner" aria-hidden="true"></span>正在加载… 取消
    </button>
  {:then report}
    <report.default {viewer} {onclose} />
  {:catch}
    <button class="report-state rm-glass-action" type="button" onclick={onclose}>测量报告加载失败，点此关闭</button>
  {/await}
</MeasureDialog>

<style>
  .report-state {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-m);
    margin-block: auto;
  }
  .rm-spinner { width: 1rem; height: 1rem; flex: none; }
</style>
