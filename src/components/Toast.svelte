<script lang="ts">
  import { reducedMotion } from '@utils/motion'
  import { fly } from 'svelte/transition'
  import { toastRows, runToastAction } from '@store/toast.svelte'

  let { viewer = false }: { viewer?: boolean } = $props()
  const rows = $derived(toastRows())
</script>

{#if rows.length}
  <div class="toast rm-glass" class:viewer role="status" in:fly={{ y: 16, duration: reducedMotion() ? 0 : 220 }} out:fly={{ y: 8, duration: reducedMotion() ? 0 : 160 }}>
    {#each rows as item (item.id)}
      <div class="row">
        <div class="messages">
          <span>{item.message}</span>
          {#if item.result}<span>{item.result}</span>{/if}
        </div>
        {#if item.action}
          <button class="rm-pill rm-primary" type="button" tabindex="0" onclick={() => runToastAction(item.id)}>{item.action.label}</button>
        {/if}
      </div>
    {/each}
  </div>
{/if}

<style lang="scss">
  .toast {
    position: fixed;
    --start: max(1rem, env(safe-area-inset-left));
    --end: max(1rem, env(safe-area-inset-right));
    left: var(--start);
    right: var(--end);
    margin-inline: auto;
    bottom: calc(1.5rem + env(safe-area-inset-bottom));
    z-index: var(--layer-toast);
    pointer-events: none;
    display: grid;
    gap: var(--space-xs);
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100% - var(--start) - var(--end));
    padding: 0.7rem 0.7rem 0.7rem 1.1rem;
    border-radius: 20px;
    --glass-floor: 62%;
    --glass-shadow: var(--control-shadow), 0 12px 36px rgb(var(--shadow-color) / 0.22);
    color: var(--foreground-color);
    font-size: var(--text-control);
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  :global([data-page-dock]) ~ .toast {
    --end: calc(max(var(--dock-edge), env(safe-area-inset-right)) + var(--tap) + 0.75rem);
  }
  .viewer {
    position: static;
    max-width: 100%;
    padding: var(--space-xs) var(--space-s);
    border-radius: var(--radius-m);
    line-height: 1.25;
    text-wrap: balance;
  }
  .messages {
    display: grid;
    gap: var(--space-xs);
    min-width: 0;
    padding-right: 0.4rem;
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    min-width: 0;
    gap: var(--space-s);
  }
  button {
    pointer-events: auto;
    flex: none;
    padding: 0.35rem 0.85rem;
    font-size: var(--text-note);
  }
</style>
