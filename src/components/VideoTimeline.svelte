<script lang="ts">
  import { lens } from '@components/GlassLens.svelte'
  import type { Snippet } from 'svelte'
  import Play from '~icons/mdi/play'
  import Pause from '~icons/mdi/pause'
  import PostInfo from './lightbox/PostInfo.svelte'
  import { beginDrag, moveDrag } from '@utils/videoScrub'
  import type { Post } from '@utils/feed/model'

  interface Props {
    controls?: Snippet
    pageProgress?: Snippet
    current: Post
    index: number
    count: number
    done: boolean
    time: number
    duration: number
    paused: boolean
    hidden: boolean
    clean: boolean
    seeking: boolean
    waiting: boolean
    onbegin: () => void
    onend: (target: number | null) => void
    onfollow: (time: number) => void
    onseek: (time: number) => void
    ontoggle: () => void
    onwake: () => void
  }

  let {
    controls, pageProgress, current, index, count, done, time, duration, paused, hidden, clean, seeking, waiting,
    onbegin, onend, onfollow, onseek, ontoggle, onwake
  }: Props = $props()

  let rail: HTMLDivElement
  let pointer: number | null = null
  // A second tap on an already focused rail can leave :focus-visible set.
  // Keep arrow-key seeking available without pinning the keyboard indicator.
  let pointerFocus = $state(false)
  let drag = $state.raw<ReturnType<typeof beginDrag> | null>(null)
  let hover = $state<number | null>(null)
  let left = 0
  let lift = $state(0)
  const ready = $derived(Number.isFinite(duration) && duration > 0)
  const played = $derived(ready ? Math.min(1, time / duration) : 0)
  const position = $derived(drag?.fraction ?? played)
  const preview = $derived(drag?.fraction ?? (seeking ? played : hover))
  const quiet = $derived(hidden && !paused && preview === null)

  // Arrow keys belong to the viewer once a pointer-focused rail fades.
  // Keyboard focus holds the controls open and keeps slider semantics.
  $effect(() => {
    if (quiet && pointerFocus && document.activeElement === rail) {
      rail.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true })
    }
  })

  function followFrame() {
    if (drag) onfollow(drag.fraction * duration)
  }

  function clock(seconds: number, precise = false) {
    const whole = Math.floor(seconds)
    const mm = String(Math.floor(whole / 60)).padStart(2, '0')
    const ss = String(whole % 60).padStart(2, '0')
    return mm + ':' + ss + (precise ? '.' + Math.floor(seconds * 10) % 10 : '')
  }

  function start(e: PointerEvent) {
    e.stopPropagation()
    e.preventDefault()
    if (!ready || !e.isPrimary || e.button !== 0 || pointer !== null) return
    const rect = rail.getBoundingClientRect()
    if (!rect.width) return
    rail.focus({ preventScroll: true })
    pointerFocus = document.activeElement === rail
    rail.setPointerCapture(e.pointerId)
    pointer = e.pointerId
    left = rect.left
    hover = null
    lift = 0
    drag = beginDrag(e.clientX - left, e.clientY, rect.width, played)
    onbegin()
    followFrame()
  }

  function move(e: PointerEvent) {
    if (pointer === e.pointerId && drag) {
      lift = Math.max(0, drag.startY - e.clientY)
      drag = moveDrag(drag, e.clientX - left, e.clientY)
      followFrame()
    } else if (pointer === null && ready && e.pointerType === 'mouse') {
      const rect = rail.getBoundingClientRect()
      hover = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width))
    }
  }

  function finish(e?: PointerEvent) {
    if (!drag || (e && pointer !== e.pointerId)) return
    const commit = e?.type === 'pointerup'
    // The release seeks once. A follow seek here would still be in flight when playback resumes.
    if (commit) drag = moveDrag(drag, e.clientX - left, e.clientY)
    const target = commit ? drag.fraction * duration : null
    const id = pointer
    drag = null
    pointer = null
    lift = 0
    if (id !== null && rail.hasPointerCapture(id)) rail.releasePointerCapture(id)
    onend(target)
  }

  export function cancel() {
    hover = null
    finish()
  }

  function keydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || !ready || drag) return
    const step = e.shiftKey ? 5 : 1
    const times: Record<string, number> = {
      ArrowLeft: time - step, ArrowRight: time + step,
      ArrowDown: time - step, ArrowUp: time + step,
      Home: 0, End: duration
    }
    if (!Object.hasOwn(times, e.key)) return
    e.stopPropagation()
    e.preventDefault()
    pointerFocus = false
    hover = null
    onwake()
    onseek(Math.max(0, Math.min(duration, times[e.key])))
  }
</script>

<svelte:window onblur={cancel} onresize={cancel} />

<div class="dock" inert={clean} class:quiet class:pointer-focus={pointerFocus} class:active={preview !== null}
    style:--position={position * 100 + '%'} onfocusin={onwake}>
  {@render pageProgress?.()}
  <div class="story" class:off={preview !== null}>
    <PostInfo {current} gallery={null} number={index + 1} {count} {done} />
  </div>
  <div class="tools">
    <div class="details" class:compact={!!controls} class:off={preview !== null && !waiting}>
      <button {@attach lens} type="button" class="rm-press rm-glass-before" aria-label={paused ? '播放' : '暂停'} onclick={ontoggle}>
        {#if paused}<Play />{:else}<Pause />{/if}
      </button>
      {#if waiting}
        <span class="time" role="status">正在定位</span>
      {:else}
        <span class="time">{clock(time)} <span>/ {ready ? clock(Math.round(duration)) : '--:--'}</span></span>
      {/if}
      {#if controls}
        <div {@attach lens} class="playback-tools rm-glass-before">{@render controls()}</div>
      {/if}
    </div>
    <div class="scrub" bind:this={rail}
    role="slider" tabindex={ready ? 0 : -1} aria-label="播放进度"
    aria-valuemin="0" aria-valuemax={ready ? duration : 0}
    aria-valuenow={ready ? position * duration : 0}
    aria-valuetext={ready ? clock(position * duration, true) + ' / ' + clock(Math.round(duration)) : '正在加载'}
    aria-disabled={!ready}
    onblur={() => pointerFocus = false}
    onkeydown={keydown}
    onpointerdown={start}
    onpointermove={move}
    onpointerup={finish}
    onpointercancel={finish}
    onlostpointercapture={finish}
    onpointerleave={() => hover = null}
  >
    <div class="line"><div class="fill"></div></div>
    <span class="thumb"></span>
    {#if preview !== null}
      <div {@attach lens} class="preview rm-glass-before rm-hud" class:waiting style:--fraction={preview} style:--lift={lift + 'px'}>
        <strong>{clock(preview * duration, true)} <span>/ {clock(Math.round(duration))}</span></strong>
        {#if drag}
          <small>{drag.gain === 1 ? '上移精调' : '精调 ×' + drag.gain}</small>
        {/if}
      </div>
    {/if}
    </div>
  </div>
</div>

<style lang="scss">
  .dock {
    --bottom: env(safe-area-inset-bottom, 0px);
    position: absolute;
    bottom: var(--bottom);
    left: 0;
    right: 0;
    color: white;
    line-height: 1.25;
    user-select: none;
    -webkit-user-select: none;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
    transition: opacity 150ms;
    &[inert] { opacity: 0; }
    &::before {
      content: '';
      position: absolute;
      inset: -70px -100vw calc(-1 * var(--bottom));
      background: linear-gradient(transparent, rgb(0 0 0 / 62%) 70px, rgb(0 0 0 / 76%));
    }
    &.quiet:is(:not(:focus-within), .pointer-focus)::before { opacity: 0; }
  }
  .story {
    position: relative;
    box-sizing: border-box;
    margin: 0 0 0.35rem;
    padding: 0 calc(1rem + max(env(safe-area-inset-left), env(safe-area-inset-right)));
    color: #fff;
    text-shadow: 0 1px 3px rgb(0 0 0 / 75%);
    transition: opacity 120ms;
    &.off, .quiet:is(:not(:focus-within), .pointer-focus) & { opacity: 0; }
  }
  .tools {
    --face-inset: calc((var(--tap) - var(--float-face)) / 2);
    position: relative;
    width: min(900px, calc(100% - 36px - env(safe-area-inset-left, 0px) - env(safe-area-inset-right, 0px)));
    margin: 0 auto;
  }
  .details {
    position: relative;
    // The rail's hit area overlaps by 6px. A press on a button is not a seek.
    z-index: 1;
    display: flex;
    gap: 10px;
    align-items: center;
    margin: 0 0 -6px -9px;
    transition: opacity 120ms;
    .time { margin-left: auto; }
    &.off, .quiet:is(:not(:focus-within), .pointer-focus) & {
      opacity: 0;
      button { pointer-events: none; }
    }
  }
  .details.compact {
    display: grid;
    grid-template-columns: var(--tap) minmax(0, 1fr) auto;
    gap: 0 4px;
    .time { margin-left: 0; font-variant-numeric: tabular-nums; }
    &.off .playback-tools,
    .quiet:is(:not(:focus-within), .pointer-focus) & .playback-tools { visibility: hidden; }
  }
  .playback-tools, .details button {
    position: relative;
    isolation: isolate;
    &::before { inset: var(--face-inset); }
  }
  .playback-tools {
    color: var(--foreground-color);
    border-radius: 999px;
    display: flex;
    align-items: center;
    pointer-events: auto;
  }
  button {
    display: grid;
    place-items: center;
    width: var(--tap);
    height: var(--tap);
    padding: 0;
    border: 0;
    border-radius: 50%;
    background: none;
    color: var(--foreground-color);
    :global(svg) { width: var(--icon); height: var(--icon); }
    cursor: pointer;
    pointer-events: auto;
    @media (hover: hover) { &:hover { --glass-floor: 55%; } }
  }
  .time { font-size: 13px; white-space: nowrap; }
  .time span { color: #eee; }
  .scrub {
    container-type: inline-size;
    position: relative;
    display: flex;
    align-items: center;
    height: 56px;
    cursor: pointer;
    touch-action: none;
    pointer-events: auto;
    // The 56px hit area is invisible. Draw keyboard focus on the thumb instead.
    &:focus-visible { outline: none; }
  }
  .line {
    width: 100%;
    height: 3px;
    border-radius: 9px;
    background: rgb(255 255 255 / 35%);
    box-shadow: 0 0 3px rgb(0 0 0 / 38%);
    transition: height 120ms;
    overflow: hidden;
  }
  .fill { width: var(--position); height: 100%; background: var(--progress-gradient); }
  .thumb {
    position: absolute;
    left: var(--position);
    width: 16px;
    height: 16px;
    transform: translateX(-50%);
    border-radius: 50%;
    background: white;
    box-shadow: 0 1px 5px #0009;
    opacity: 0;
  }
  .active, .dock:not(.pointer-focus) .scrub:focus-visible {
    .line { height: 6px; }
    .thumb { opacity: 1; }
  }
  .dock:not(.pointer-focus) .scrub:focus-visible .thumb {
    outline: 2px solid white;
    outline-offset: 3px;
    box-shadow: 0 0 0 6px rgb(0 0 0 / 72%);
    @media (forced-colors: active) { outline-color: Highlight; }
  }
  .preview {
    --room: calc(100dvh - var(--bottom) - env(safe-area-inset-top, 0px));
    position: absolute;
    bottom: calc(68px + clamp(0px, var(--lift), var(--room) - 120px));
    &.waiting { bottom: calc(58px + var(--tap)); }
    --x: calc(100cqw * var(--fraction));
    left: var(--x);
    transform: translateX(clamp(calc(-1 * var(--x)), -50%, calc(100cqw - var(--x) - 100%)));
    width: max-content;
    padding: 10px 16px;
    border-radius: 22px;
    text-shadow: var(--glass-text-shadow);
    color: var(--foreground-color);
    pointer-events: none;
    text-align: center;
    font-size: 13px;
    white-space: nowrap;
    small { display: block; margin-top: 4px; font-weight: 550; }
  }
</style>
