<script lang="ts">
  import { tick } from 'svelte'
  import Chevron from '~icons/mdi/chevron-down'
  import { footprints } from '@store/footprints.svelte'
  import { showToast } from '@store/toast.svelte'
  import SegmentedChoice from './SegmentedChoice.svelte'

  const modes = [
    { value: 'seen', label: '标记刷过' },
    { value: 'unseen', label: '标记未刷过' },
    { value: 'off', label: '不显示' }
  ] as const
  const periods = [7, 30, 90] as const
  type Days = typeof periods[number]
  type Confirmation = { days: Days } | { subreddit?: string }
  let expanded = $state(false)
  let boards = $state.raw<Awaited<ReturnType<typeof footprints.stats>>>()
  let readError = $state(false)
  let reload = $state(0)
  let pending = $state<Confirmation>()
  let clearing = $state(false)
  let clearError = $state(false)
  let manage = $state.raw<HTMLButtonElement>()
  let retention = $state.raw<HTMLDivElement>()
  let origin: HTMLButtonElement | undefined
  const scope = $derived(pending && 'subreddit' in pending && pending.subreddit ? ' r/' + pending.subreddit + ' 的足迹' : '全部足迹')

  // Read only on demand. A closed list or a newer clear owns the next result.
  $effect(() => {
    if (!expanded) return
    footprints.revision('')
    reload
    let active = true
    boards = undefined
    readError = false
    footprints.stats().then(result => {
      if (active) boards = result.sort((a, b) => a.subreddit.localeCompare(b.subreddit))
    }, () => { if (active) readError = true })
    return () => { active = false }
  })

  function choose(value: string) {
    const days = periods.find(day => String(day) === value)
    if (!days || days === footprints.days) return
    if (days < footprints.days) pending = { days }
    else footprints.setDays(days)
  }

  function openDialog(dialog: HTMLDialogElement) {
    dialog.showModal()
    return () => dialog.close()
  }

  function ask(button: HTMLButtonElement, subreddit?: string) {
    origin = button
    pending = { subreddit }
  }

  async function dismiss(cleared = false) {
    const period = pending && 'days' in pending
    pending = undefined
    clearError = false
    await tick()
    if (period) retention?.querySelector<HTMLButtonElement>('[aria-checked=true]')?.focus()
    else if (!cleared && origin?.isConnected) origin.focus()
    else manage?.focus()
    origin = undefined
  }

  async function confirm() {
    if (!pending || clearing) return
    if ('days' in pending) {
      footprints.setDays(pending.days)
      void dismiss()
      return
    }
    clearing = true
    clearError = false
    try {
      await footprints.clear(pending.subreddit)
      if (manage?.isConnected) {
        showToast('已清除' + scope)
        void dismiss(true)
      }
    } catch {
      clearError = true
    } finally {
      clearing = false
    }
  }
</script>

{#snippet marker(partial = false)}
  <span class="sample" role="img" aria-label={partial ? '空心圆点' : '实心圆点'}>
    <span class="rm-footprint-dot" class:partial></span>
  </span>
{/snippet}

<section aria-labelledby="footprints-heading">
  <h2 id="footprints-heading">浏览足迹</h2>
  <p id="record-note">{footprints.configured && !footprints.recording
    ? '记录已暂停，已有足迹会保留至到期。'
    : '图片滑过就算，视频播出画面才算。仅在此浏览器保存版块、媒体和图集标识及时间。'}</p>
  <div class="options">
    <button type="button" class="rm-plain toggle" role="switch" aria-checked={footprints.recording}
      aria-describedby="record-note" onclick={() => footprints.setRecording(!footprints.recording)}>
      记录浏览足迹 <i></i>
    </button>
  </div>
  {#if footprints.configured}
    <div class="modes">
      <div class="row">
        <h3>标记方式</h3>
        <small>重进版块或刷新时更新</small>
      </div>
      <SegmentedChoice label="足迹标记方式" options={modes} value={footprints.mode} onchange={footprints.setMode} />
      <p id="show-note" aria-live="polite" aria-atomic="true">
        {#if footprints.mode === 'seen'}
          <span class="hint">{@render marker()}刷过单图或整组，播过视频</span>
          <span class="hint">{@render marker(true)}只刷过图集中的部分图片</span>
        {:else if footprints.mode === 'unseen'}
          <span class="hint">
            {@render marker()}
            <span>只标记没有足迹的卡片<br />整个版块无足迹时不标记</span>
          </span>
        {:else}
          隐藏圆点和上次续看位置。<br />{footprints.recording ? '仍会记录浏览足迹。' : '本次选图仍可续看。'}
        {/if}
      </p>
    </div>
    <div class="row">
      <h3>保留时间</h3>
      <button type="button" class="rm-plain manage" bind:this={manage} aria-expanded={expanded}
        onclick={() => expanded = !expanded}>管理足迹 <Chevron aria-hidden="true" /></button>
    </div>
    <div bind:this={retention}>
      <SegmentedChoice label="足迹保留时间" options={periods.map(days => ({ value: String(days), label: days + ' 天' }))}
        value={String(footprints.days)} onchange={choose} />
    </div>
    {#if expanded && !readError}
      <div class="list" role="region" aria-label="按版块管理足迹">
        {#if boards?.length}
          <div class="row">
            <h3>{boards.length} 个版块 · {boards.reduce((n, board) => n + board.count, 0)} 条</h3>
            <button type="button" class="rm-plain remove" onclick={event => ask(event.currentTarget)}>清除全部足迹</button>
          </div>
          {#each boards as board (board.subreddit)}
            <div class="row">
              <span>r/{board.subreddit} <small>{board.count} 条</small></span>
              <button type="button" class="rm-plain remove" aria-label={'清除 r/' + board.subreddit + ' 的足迹'}
                onclick={event => ask(event.currentTarget, board.subreddit)}>清除</button>
            </div>
          {/each}
        {:else}
          <p role="status">{boards ? '还没有浏览足迹' : '正在读取足迹…'}</p>
        {/if}
      </div>
    {/if}
  {/if}
  {#if footprints.error || (expanded && readError)}
    <div class="row error">
      <span role="alert">{footprints.error || '暂时无法读取足迹'}</span>
      <button type="button" class="rm-pill" onclick={() => { footprints.retry(); reload++ }}>重试</button>
    </div>
  {/if}
</section>

{#if pending}
  <dialog {@attach openDialog} aria-labelledby="footprints-question" aria-describedby="footprints-warning"
    oncancel={event => { event.preventDefault(); if (!clearing) void dismiss() }}>
    {#if 'days' in pending}
      <h3 id="footprints-question">仅保留最近 {pending.days} 天？</h3>
      <p id="footprints-warning">所有版块中超过 {pending.days} 天的浏览足迹都会被清除，无法恢复。</p>
    {:else}
      <h3 id="footprints-question">清除{scope}？</h3>
      <p id="footprints-warning">图集续看位置也会清除，无法恢复。最近浏览的版块和搜索记录会保留。</p>
      {#if clearError}<p role="alert">清除失败，请重试。</p>{/if}
    {/if}
    <div class="row">
      <button type="button" class="rm-pill" disabled={clearing} onclick={() => dismiss()}>取消</button>
      <button type="button" class="rm-pill remove" disabled={clearing} onclick={confirm}>
        {'days' in pending ? '确认更改' : clearing ? '正在清除…' : '确认清除'}
      </button>
    </div>
  </dialog>
{/if}

<style>
  h2, h3 { margin: 0; font-size: 0.8rem; font-weight: 700; color: var(--muted-color); }
  h2 { letter-spacing: 0.08em; }
  p { margin: 0.4rem 0 0.75rem; color: var(--muted-color); font-size: var(--text-note); line-height: 1.5; }
  .options, .list { background: var(--surface-1); border-radius: var(--radius-m); }
  .row, .toggle { display: flex; gap: var(--space-s); align-items: center; justify-content: space-between; }
  button { font-size: var(--text-control); font-weight: 600; min-width: var(--tap); min-height: var(--tap); }
  .toggle {
    box-sizing: border-box;
    width: 100%;
    text-align: left;
    padding: var(--space-m) var(--page-inset);
    color: var(--foreground-color);
    border-radius: var(--radius-m);
  }
  .toggle i {
    flex: none;
    width: 38px;
    padding: 3px;
    border-radius: 999px;
    background: color-mix(in srgb, var(--foreground-color) 54%, var(--glass-body));
    box-shadow: inset 0 1px 3px rgb(var(--shadow-color) / 0.2);
    transition: background 160ms;
  }
  .toggle i::before {
    content: '';
    display: block;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    background: var(--background-color);
    box-shadow: var(--control-shadow);
    transition: transform 300ms var(--ease-spring), scale var(--release-duration) var(--ease-spring);
  }
  .toggle:active i::before { scale: 1.18 1.08; transition-duration: var(--press-duration); }
  [aria-checked=true] i { background: var(--accent-color); }
  [aria-checked=true] i::before { background: var(--on-solid-accent); transform: translateX(18px); }
  @media (forced-colors: active) {
    .toggle i { outline: 1px solid ButtonText; }
    .toggle[aria-checked] i::before { forced-color-adjust: none; background: ButtonText; }
  }
  .modes { container-type: inline-size; margin-top: 1rem; }
  .modes .row { margin-bottom: var(--space-s); flex-wrap: wrap; }
  .modes :global(.segmented button) {
    font-size: min(0.92rem, 5.7cqi);
    padding-inline: 0;
  }
  #show-note { margin: var(--space-s) 0 var(--space-xs); min-height: 3em; }
  .hint { display: flex; align-items: start; gap: var(--space-s); }
  .sample {
    display: grid;
    place-items: center;
    flex: none;
    width: 14px;
    height: 14px;
    margin-top: calc(0.75em - 7px);
    border-radius: 3px;
    background: rgb(0 0 0 / 64%);
  }
  .manage { display: flex; gap: var(--space-xs); align-items: center; }
  .manage :global(svg) { flex: none; width: var(--icon-small); height: var(--icon-small); }
  .manage, .list button { padding: 0 var(--space-s); border-radius: 999px; font-size: var(--text-note); }
  .manage { margin-right: calc(-1 * var(--space-s)); }
  .manage[aria-expanded=true] :global(svg) { rotate: 180deg; }
  .list { margin-top: var(--space-m); padding: var(--space-xs) var(--space-s) var(--space-xs) var(--space-m); }
  .list .row + .row { border-top: 1px solid var(--line-color); }
  .list span { font-size: var(--text-control); overflow-wrap: anywhere; }
  small { white-space: nowrap; font-size: var(--text-meta); color: var(--muted-color); }
  .list button, .error button { flex: none; }
  .list p { margin-block: var(--space-s); }
  .remove, .error span, [role=alert] { color: var(--status-bad); }
  .error { margin-top: var(--space-s); font-size: var(--text-note); }
  dialog {
    box-sizing: border-box;
    max-width: min(23rem, 100% - 2rem);
    max-height: calc(100dvh - 2rem);
    overscroll-behavior: contain;
    padding: 1.25rem;
    border: 0;
    border-radius: var(--radius-l);
    background: light-dark(var(--glass-body), var(--surface-2));
    color: var(--foreground-color);
    box-shadow: 0 12px 40px rgb(var(--shadow-color) / 0.24);
  }
  dialog::backdrop { background: rgb(0 0 0 / 45%); }
  dialog h3 { color: inherit; font-size: 1.05rem; line-height: 1.4; overflow-wrap: anywhere; }
  dialog p { margin-block: var(--space-s) var(--page-inset); }
  dialog button { flex: 1; padding: var(--space-s); }
</style>
