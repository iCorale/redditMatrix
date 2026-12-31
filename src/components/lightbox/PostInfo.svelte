<script lang="ts">
  import ArrowUp from '~icons/mdi/arrow-up-bold-outline'
  import CommentOutline from '~icons/mdi/comment-outline'
  import { galleryDots, compact, ago } from '@utils/viewer/caption'
  import type { GalleryPosition } from '@utils/viewer/posts'
  import type { Post } from '@utils/feed/model'

  interface Props {
    current: Post
    gallery: GalleryPosition | null
    number: number
    count: number
    done: boolean
    onpick?: (mode: 'album' | 'recent') => void
    onreturn?: () => void
    returnLabel?: string
  }

  let { current, gallery, number, count, done, onpick, onreturn, returnLabel }: Props = $props()
  const title = $derived(current.title)
  const dots = $derived(gallery && gallery.count <= 5 ? galleryDots(gallery.count, gallery.at) : [])
  const hasMeta = $derived(!!(current.author || current.score != null || current.comments != null || current.createdAt))

  function pick(event: MouseEvent, mode: 'album' | 'recent') {
    // Taps on WebKit need not focus a button. Give the sheet a return target.
    if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus({ preventScroll: true })
    onpick?.(mode)
  }
</script>

<div class="info">
  {#if dots.length}
    <div class="dots" aria-hidden="true">
      {#each dots as dot (dot.index)}
        <span class="dot {dot.size}"></span>
      {/each}
    </div>
  {/if}
  {#if title}<p class="title">{title}</p>{/if}
  {#if gallery || hasMeta || count > 1}
    <div class="foot">
      <div class="line">
        {#if gallery}
          <button type="button" class="album rm-glass rm-badge" aria-haspopup="dialog"
            aria-label={`图集速览，图集 ${gallery.at}/${gallery.count}`} onclick={event => pick(event, 'album')}>图集 {gallery.at}/{gallery.count}</button>
        {/if}
        {#if hasMeta}
          <p class="meta">
            {#if current.author}<span class="author">u/{current.author}</span>{/if}
            {#if current.score != null}<span class="stat"><ArrowUp />{compact(current.score)}</span>{/if}
            {#if current.comments != null}<span class="stat"><CommentOutline />{compact(current.comments)}</span>{/if}
            {#if current.createdAt}<span>{ago(current.createdAt)}</span>{/if}
          </p>
        {/if}
      </div>
      {#if onpick && returnLabel}
        <button type="button" class="counter resume" onclick={onreturn}>{returnLabel}</button>
      {:else if onpick && (count > 1 || gallery)}
        <button type="button" class="counter" aria-haspopup="dialog" aria-label={`本次回看，帖子 ${number} / ${count}${done ? '' : '+'}`}
          onclick={event => pick(event, 'recent')}>帖子 {number} / {count}{done ? '' : '+'}</button>
      {:else if count > 1}
        <span class="counter">帖子 {number} / {count}{done ? '' : '+'}</span>
      {/if}
    </div>
  {/if}
</div>

<style lang="scss">
  .info {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    width: 100%;
    font-variant-numeric: tabular-nums;
    pointer-events: none;
  }
  .dots {
    display: flex;
    justify-content: center;
    align-items: center;
    gap: 4px;
    height: 8px;
    filter: drop-shadow(0 1px 1px rgb(0 0 0 / 65%));
  }
  .dot {
    width: 7px;
    height: 7px;
    display: grid;
    place-items: center;
    &::before {
      content: '';
      width: 5px;
      height: 5px;
      border-radius: 50%;
      background: #fff;
      opacity: 0.55;
      transition: transform 0.2s var(--ease-out), opacity 0.2s;
    }
    &.current::before { transform: scale(1.4); opacity: 1; }
  }
  .title {
    margin: 0;
    min-width: 0;
    max-width: 48rem;
    overflow-wrap: anywhere;
    text-wrap: balance;
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1.375rem;
    display: -webkit-box;
    -webkit-line-clamp: var(--title-lines, 2);
    line-clamp: var(--title-lines, 2);
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .foot {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
    min-width: 0;
    min-height: 1.375rem;
  }
  .line {
    display: flex;
    align-items: flex-end;
    gap: 0.5rem;
    min-width: 0;
    flex: 1;
  }
  .meta {
    margin: 0;
    display: flex;
    min-width: 0;
    flex: 1;
    // Let whole fields wrap. Only the author may use an ellipsis.
    flex-wrap: wrap;
    white-space: nowrap;
    align-items: center;
    align-content: center;
    min-height: 1.375rem;
    gap: 0.2rem var(--space-s);
    line-height: 1.125rem;
    > span { flex: none; }
    font-size: var(--text-meta);
    font-weight: 500;
    color: rgb(255 255 255 / 90%);
    .author {
      flex: 0 1 auto;
      max-width: 100%;
      min-width: min(100%, 4em);
      overflow: hidden;
      text-overflow: ellipsis;
    }
    .stat {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      :global(svg) { width: 0.85rem; height: 0.85rem; }
    }
  }
  button {
    position: relative;
    pointer-events: auto;
    padding: 0;
    border: 0;
    font: inherit;
    cursor: pointer;
    &::after {
      content: '';
      position: absolute;
      inset: 50% 0 auto;
      height: max(100%, var(--tap));
      transform: translateY(-50%);
    }
    &:active { opacity: 0.72; }
    @media (hover: hover) {
      &:hover { text-decoration: underline; text-underline-offset: 2px; }
    }
  }
  .album, .counter {
    font-size: var(--text-meta);
    line-height: 1.25rem;
    white-space: nowrap;
  }
  .album {
    flex: none;
    max-width: 100%;
    box-sizing: border-box;
    padding: 0 0.5rem;
    border-radius: 999px;
    text-shadow: none;
    border: 1px solid var(--rim);
    font-weight: 700;
  }
  .counter {
    flex: none;
    line-height: 1.375rem;
    margin-left: auto;
    font-weight: 600;
    color: rgb(255 255 255 / 86%);
  }
  button.counter {
    background: transparent;
    text-shadow: inherit;
    text-decoration: underline dotted;
    text-underline-offset: 3px;
    text-decoration-color: rgb(255 255 255 / 60%);
    &.resume { color: #fff; text-decoration-style: solid; }
  }
  @media (max-width: 30rem) {
    .line, .foot { gap: var(--space-xs); }
    .meta { column-gap: 0.35rem; }
    .album + .meta { justify-content: center; }
    .album { padding-inline: 0.375rem; }
  }
  // Below this width even a single time label can overlap four-digit
  // counters. Keep both end labels anchored and use the whole row above.
  @container (width < 18rem) {
    .album, .counter { font-size: min(var(--text-meta), 6cqi); }
    .album { padding-inline: 0.45em; }
    .foot:has(.album + .meta) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      .line { display: contents; }
      .meta { grid-area: 1 / 1 / 2 / -1; }
      .album { grid-area: 2 / 1; justify-self: start; }
      .counter { grid-area: 2 / 2; }
    }
  }
  @media (max-width: 720px) {
    .title { text-align: center; }
  }
  @media (max-height: 420px) {
    .info { gap: 0.125rem; }
  }
  @media (max-height: 600px), (orientation: portrait) and (max-height: 700px) {
    // Short screens share the remaining height with a timeline or a
    // retry panel. Keep the title size and let metadata wrap by field.
    :global(.story) .info, :global(.overlay:has(.photo-error, .diagnostics section)) .info {
      --text-meta: min(0.75rem, max(15px, 5.5vmin));
      --post-row: min(1.375rem, max(28px, 9vmin));
      .title { line-height: min(1.375rem, 1em + 8px); }
      .meta, .foot { min-height: var(--post-row); }
      .meta { line-height: 1.5; gap: 0.25em 0.5em; }
      .stat :global(svg) { width: 1.13em; height: 1.13em; }
      .album { padding-inline: 0.45em; line-height: 1.4; }
      .counter { line-height: var(--post-row); }
    }
  }
  @media (orientation: landscape) and (max-height: 420px) {
    // With a readout open, give all fields one full row instead of
    // squeezing three lines of metadata between two wide counters.
    :global(.overlay:has(.diagnostics section) .caption) .info {
      gap: 2px;
      .foot:has(.album + .meta) {
        display: flex;
        flex-wrap: wrap;
        row-gap: 0;
        .line { display: contents; }
        .meta {
          order: -1;
          flex: 1 0 100%;
          flex-wrap: nowrap;
          justify-content: center;
          font-size: min(var(--text-meta), max(14px, 5.3cqi));
          min-height: 1.4em;
          line-height: 1.4;
          .author { min-width: 2.5em; }
        }
      }
    }
  }
</style>
