<script lang="ts">
  import { useNavigation } from '@utils/navigation.svelte'
  import type { Snippet } from 'svelte'

  let { label, onclose, children }: { label: string; onclose: () => void; children: Snippet } = $props()

  useNavigation().registerDialog(() => onclose())

  // Escape and scrolling belong to this sheet, never to the viewer or feed.
  function modal(node: HTMLDialogElement) {
    const trigger = document.activeElement
    document.body.append(node)
    for (const name of ['keydown', 'wheel', 'touchmove', 'touchstart', 'pointerdown']) {
      node.addEventListener(name, e => e.stopPropagation())
    }
    node.showModal()
    return { destroy() {
      node.close()
      node.remove()
      if (document.activeElement === document.body && trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
    } }
  }
</script>

<dialog aria-label={label} use:modal oncancel={onclose} closedby="any">
  {@render children()}
</dialog>

<style>
  :global(html):has(dialog:modal) { overflow: hidden; }
  dialog {
    position: fixed;
    margin: auto 0 0 auto;
    width: min(100%, 28rem);
    max-width: none;
    max-height: none;
    height: min(86dvh, 48rem);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    border: none;
    border-radius: 22px 22px 0 0;
    padding: 12px max(18px, env(safe-area-inset-right)) max(12px, env(safe-area-inset-bottom)) max(18px, env(safe-area-inset-left));
    background: var(--background-color);
    color: var(--foreground-color);
    font: 14px/1.5 var(--font-sans);
    font-variant-numeric: tabular-nums;
    overscroll-behavior: contain;
  }
  dialog::backdrop { background: #0007; }
  @media (min-width: 46rem) {
    dialog { height: 100dvh; border-radius: 20px 0 0 20px; padding-top: max(12px, env(safe-area-inset-top)); }
  }
  @media (max-width: 46rem) {
    dialog { margin-inline: auto; }
  }
  dialog :global(button:not(.rm-pill)) { background: none; }
  dialog :global(button) {
    color: inherit;
    font: inherit;
    border: none;
    cursor: pointer;
    min-height: var(--tap);
  }
</style>
