<script lang="ts">
  import type { Snippet } from 'svelte'
  import { on } from 'svelte/events'
  import { useNavigation } from '@utils/navigation.svelte'

  let { label, onclose, children }: { label: string; onclose: () => void; children: Snippet } = $props()

  useNavigation().registerDialog(() => onclose())

  function modal(node: HTMLDialogElement) {
    const trigger = document.activeElement
    document.body.append(node)
    // Dispatch delegated handlers before stopping input at this layer.
    const release = ['keydown', 'wheel', 'touchmove', 'touchstart', 'pointerdown']
      .map(name => on(node, name, e => e.stopPropagation()))
    // On WebKit closedby="any" can remove the modal on touchend and
    // deliver the compatibility click to the underlying viewer's Back
    // button. Keep the sheet in place until that click is consumed.
    function outside(event: MouseEvent) {
      if (event.target !== node) return false
      const box = node.getBoundingClientRect()
      return event.clientX < box.left || event.clientX >= box.right ||
        event.clientY < box.top || event.clientY >= box.bottom
    }
    let backdrop = false
    release.push(
      on(node, 'pointerdown', event => { backdrop = outside(event) }),
      on(node, 'click', event => {
        if (backdrop && outside(event)) onclose()
        backdrop = false
      })
    )
    node.showModal()
    return { destroy() {
      release.forEach(off => off())
      node.close()
      node.remove()
      if (document.activeElement === document.body && trigger instanceof HTMLElement) trigger.focus({ preventScroll: true })
    } }
  }
</script>

<dialog class="measure-sheet rm-glass-before rm-menu" aria-label={label} use:modal oncancel={onclose}>
  {@render children()}
</dialog>

<style>
  :global(html):has(dialog:modal) { overflow: hidden; }
  dialog {
    /* A single frosted surface. Keep fine print legible over moving clips. */
    --glass-floor: 82%;
    --muted-color: color-mix(in srgb, var(--foreground-color) 75%, var(--background-color));
    --choice-track: color-mix(in srgb, var(--foreground-color) 9%, transparent);
    position: fixed;
    isolation: isolate;
    container: measure / inline-size;
    background: transparent;
    margin: auto 0 0 auto;
    width: min(100%, 28rem);
    max-width: none;
    max-height: none;
    height: min(86dvh, 48rem);
    display: flex;
    flex-direction: column;
    box-sizing: border-box;
    border: none;
    border-radius: var(--radius-l) var(--radius-l) 0 0;
    padding: var(--space-m) max(var(--page-inset), env(safe-area-inset-right)) max(var(--space-m), env(safe-area-inset-bottom)) max(var(--page-inset), env(safe-area-inset-left));
    color: var(--foreground-color);
    font: var(--text-control)/1.5 var(--font-sans);
    font-variant-numeric: tabular-nums;
    overscroll-behavior: contain;
  }
  /* showModal may focus the container while its content is still loading.
     Actionable children keep the global :focus-visible outline. */
  dialog:focus { outline: none; }
  dialog::backdrop { background: rgb(0 0 0 / 44%); }
  /* WebKit can composite a top-layer dialog without blurring the page.
     A neutral backing keeps the underlying captions out of the readings. */
  @supports (-webkit-backdrop-filter: blur(1px)) {
    dialog { background-color: color-mix(in srgb, var(--background-color) 86%, transparent); }
  }
  @media (min-width: 46rem) {
    dialog {
      height: 100dvh;
      border-radius: var(--radius-l) 0 0 var(--radius-l);
      padding-top: max(var(--space-m), env(safe-area-inset-top));
    }
  }
  @media (width < 46rem) {
    dialog { margin-inline: auto; }
    dialog:has(:global(.scroll.empty)), dialog:has(:global(.report-state)) {
      height: fit-content;
      max-height: min(86dvh, 48rem);
    }
  }
  @media (prefers-contrast: more) { dialog { --muted-color: var(--foreground-color); } }
  dialog :global(.rm-pill:not(.rm-press)) {
    min-height: var(--tap);
    padding-inline: min(12px, var(--space-m));
    font: 600 var(--text-control)/1.3 var(--font-sans);
  }
  dialog :global(summary.rm-glass-action) {
    display: grid;
    align-items: center;
    grid-template-columns: 9px minmax(0, 1fr) auto;
    gap: var(--space-s);
    min-height: var(--tap);
    padding: var(--space-xs) var(--space-s);
    color: var(--foreground-color);
    font: 500 var(--text-control)/1.5 var(--font-sans);
  }
  dialog :global(summary::-webkit-details-marker) { display: none; }
  dialog :global(summary.rm-glass-action)::before {
    content: '';
    width: 6px;
    height: 6px;
    border: solid currentColor;
    border-width: 0 1.5px 1.5px 0;
    transform: rotate(-45deg);
    transition: transform var(--release-duration) var(--ease-out);
  }
  dialog :global(details[open] > summary.rm-glass-action)::before { transform: rotate(45deg); }
</style>
