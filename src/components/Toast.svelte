<script lang="ts">
  import { reducedMotion } from '@utils/motion'
  import { onDestroy } from 'svelte'
  import { fly } from 'svelte/transition'
  import { currentToast, dismissToast, runToastAction } from '@store/toast.svelte'

  const toast = $derived(currentToast())
  onDestroy(dismissToast)
</script>

{#each toast ? [toast] : [] as item (item.id)}
  <div class="toast" role="status" in:fly={{ y: 16, duration: reducedMotion() ? 0 : 220 }} out:fly={{ y: 8, duration: reducedMotion() ? 0 : 160 }}>
    <span>{item.message}</span>
    {#if item.action}
      <button type="button" onclick={() => runToastAction(item.id)}>{item.action.label}</button>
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
    max-width: calc(100vw - 2rem);
    padding: 0.7rem 0.7rem 0.7rem 1.1rem;
    border-radius: 999px;
    background: color-mix(in srgb, var(--glass-tint) 82%, transparent);
    border: 1px solid var(--glass-line);
    box-shadow: 0 12px 36px rgb(var(--shadow-color) / 0.35);
    backdrop-filter: blur(24px) saturate(1.8);
    -webkit-backdrop-filter: blur(24px) saturate(1.8);
    color: var(--foreground-color);
    font-size: 0.9rem;
    white-space: nowrap;
  }
  span {
    overflow: hidden;
    text-overflow: ellipsis;
    padding-right: 0.4rem;
  }
  button {
    flex: none;
    border: 0;
    border-radius: 999px;
    padding: 0.35rem 0.85rem;
    background: var(--accent-gradient);
    color: var(--on-accent);
    font-size: 0.85rem;
    font-weight: 600;
    cursor: pointer;
  }
</style>
