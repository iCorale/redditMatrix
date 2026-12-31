<script lang="ts">
  import { backdrop, backgrounds, checks, type Background } from '@store/backdrop.svelte'
  import { choiceIndex } from './choiceKeyboard'

  const choices = Object.keys(backgrounds) as Background[]
  function move(event: KeyboardEvent, index: number) {
    const next = choiceIndex(event, index, choices.length)
    if (next == null || !(event.currentTarget instanceof HTMLElement)) return
    backdrop.set(choices[next])
    event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
  }
</script>

<section>
  <h2>图片背景</h2>
  <p>仅用于灯箱中的图片。棋盘格可辨认透明区域。</p>
  <div role="radiogroup" aria-label="图片背景">
    {#each choices as choice, index (choice)}
      {@const selected = backdrop.value === choice}
      <button type="button" role="radio" class="rm-press" aria-checked={selected} tabindex={selected ? 0 : -1}
        onclick={() => backdrop.set(choice)} onkeydown={event => move(event, index)}>
        <span style:background={choice === 'checker' ? checks : 'rgb(' + backgrounds[choice].rgb + ')'}></span>
        {backgrounds[choice].label}
      </button>
    {/each}
  </div>
</section>

<style>
  h2 { margin: 0; font-size: 0.8rem; letter-spacing: 0.08em; color: var(--muted-color); }
  p { margin: 0.35rem 0 0.75rem; font-size: var(--text-note); color: var(--muted-color); }
  div { display: grid; grid-template-columns: repeat(auto-fit, minmax(max(3.25rem, var(--tap)), 1fr)); gap: var(--space-xs); }
  button {
    display: grid;
    place-items: center;
    gap: 0.5rem;
    padding: 0.5rem 0;
    font-size: var(--text-note);
    color: var(--muted-color);
    cursor: pointer;
    border: 0;
    border-radius: var(--radius-s);
    background: transparent;
  }
  span {
    width: 2rem;
    height: 2rem;
    box-shadow: inset 0 0 0 1px rgb(127 127 127 / 42%);
    border-radius: 50%;
  }
  button[aria-checked=true] { font-weight: 700; color: var(--foreground-color); }
  button[aria-checked=true] span { outline: 2px solid var(--accent-color); outline-offset: 3px; }
  @media (hover: hover) { button:hover { background: var(--surface-2); } }
  button:active { background: var(--choice-track, var(--surface-2)); }
</style>
