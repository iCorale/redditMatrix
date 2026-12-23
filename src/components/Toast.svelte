<script lang="ts">
  import { reducedMotion } from '@utils/motion'
  import { fly } from 'svelte/transition'
  import { currentToast, runToastAction } from '@store/toast.svelte'

  const toast = $derived(currentToast())
</script>

{#each toast ? [toast] : [] as item (item.id)}
  <div class="toast rm-glass" role="status" in:fly={{ y: 16, duration: reducedMotion() ? 0 : 220 }} out:fly={{ y: 8, duration: reducedMotion() ? 0 : 160 }}>
    <span>{item.message}</span>
    {#if item.action}
      <button class="rm-pill" type="button" onclick={() => runToastAction(item.id)}>{item.action.label}</button>
    {/if}
  </div>
{/each}

<style lang="scss">
  .toast {
    position: fixed;
    left: 50%;
    bottom: calc(1.5rem + env(safe-area-inset-bottom));
    transform: translateX(-50%);
    z-index: 2000;
    display: flex;
    align-items: center;
    gap: 0.9rem;
    box-sizing: border-box;
    width: max-content;
    max-width: calc(100vw - 2rem);
    padding: 0.7rem 0.7rem 0.7rem 1.1rem;
    border-radius: 20px;
    --glass-floor: 62%;
    --glass-shadow: var(--control-shadow), 0 12px 36px rgb(var(--shadow-color) / 0.22);
    color: var(--foreground-color);
    font-size: 0.9rem;
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  span {
    min-width: 0;
    padding-right: 0.4rem;
  }
  button {
    min-height: 44px;
    flex: none;
    padding: 0.35rem 0.85rem;
    background: var(--accent-gradient);
    color: var(--on-accent);
    font-size: 0.85rem;
    font-weight: 600;
  }
</style>
