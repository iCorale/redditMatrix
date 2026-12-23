<script lang="ts">
  import type { ViewerDiagnostics } from './measurement.svelte'
  import MeasureDialog from './MeasureDialog.svelte'

  let { viewer, onclose }: { viewer?: ViewerDiagnostics; onclose: () => void } = $props()
</script>

<MeasureDialog label="换帖测量" {onclose}>
  {#await import('./MeasurementReport.svelte')}
    <button class="rm-pill" type="button" onclick={onclose}>正在加载… 取消</button>
  {:then report}
    <report.default {viewer} {onclose} />
  {:catch}
    <button class="rm-pill" type="button" onclick={onclose}>测量报告加载失败，点此关闭</button>
  {/await}
</MeasureDialog>
