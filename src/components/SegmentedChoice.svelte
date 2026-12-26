<script lang="ts" generics="T extends string | boolean">
  import { choiceIndex } from './choiceKeyboard'
  import { indicator } from './choiceIndicator'

  let { label, options, value, onchange }: {
    label: string
    options: readonly { value: T; label: string }[]
    value: T
    onchange: (value: T) => void
  } = $props()

  const selectedIndex = $derived(options.findIndex(option => option.value === value))
  let group: HTMLDivElement

  export function focusFirst() {
    group.querySelector('button')?.focus()
  }

  function move(event: KeyboardEvent, index: number) {
    const next = choiceIndex(event, index, options.length)
    if (next == null) return
    group.querySelectorAll('button')[next]?.focus()
    if (next !== index) onchange(options[next].value)
  }
</script>

<div class="segmented rm-choices" role="radiogroup" aria-label={label} bind:this={group}>
  {#if selectedIndex >= 0}
    <span class="indicator" aria-hidden="true" {@attach indicator}></span>
  {/if}
  {#each options as option, index (option.value)}
    {@const selected = value === option.value}
    <button
      type="button"
      role="radio"
      tabindex={selected ? 0 : -1}
      aria-checked={selected}
      class:active={selected}
      onkeydown={event => move(event, index)}
      onclick={() => onchange(option.value)}>{option.label}</button
    >
  {/each}
</div>

<style lang="scss">
  .segmented {
    position: relative;
    display: grid;
    grid-auto-flow: column;
    grid-auto-columns: 1fr;
    border: 0.25rem solid transparent;
    border-radius: 999px;
    background: var(--choice-track, var(--surface-2));
    --choice-inset: 0;
    --choice-color: light-dark(white, #494950);
    button {
      position: relative;
      min-width: 0;
      min-height: max(var(--tap), 2.75rem);
      border: 0;
      border-radius: 999px;
      background: transparent;
      color: var(--muted-color);
      font-size: 0.92rem;
      font-weight: 600;
      cursor: pointer;
      @media (hover: hover) and (pointer: fine) {
        &:hover { color: var(--foreground-color); }
      }
      &:active { color: var(--foreground-color); }
      &.active {
        color: var(--foreground-color);
        font-weight: 700;
      }
    }
  }
</style>
