<script lang="ts">
  import ArrowUp from '~icons/mdi/arrow-up-bold-outline'
  import CommentOutline from '~icons/mdi/comment-outline'
  import { galleryAt, compact, ago } from '@utils/viewer/caption'
  import type { Post } from '@utils/feed/model'

  interface Props {
    posts: Post[]
    offset: number
    currentIndex: number
    done: boolean
    zoomed: boolean
    hidden: boolean
    cornerArrows: boolean
  }

  let { posts, offset, currentIndex, done, zoomed, hidden, cornerArrows }: Props = $props()
  const current = $derived(posts[currentIndex])
  const title = $derived(current.title)
  const gallery = $derived(galleryAt(posts, currentIndex))
</script>

<div class="caption chrome" class:zoomed class:concealed={hidden} class:corner-arrows={cornerArrows}>
  <div class="text">
    {#if title}<p class="title">{title}</p>{/if}
    {#if gallery || current.author || current.score != null || current.comments != null || current.createdAt}
      <p class="meta">
        {#if gallery}<span class="album">图集 {gallery.at}/{gallery.count}</span>{/if}
        {#if current.author}<span>u/{current.author}</span>{/if}
        {#if current.score != null}<span class="stat"><ArrowUp />{compact(current.score)}</span>{/if}
        {#if current.comments != null}<span class="stat"><CommentOutline />{compact(current.comments)}</span>{/if}
        {#if current.createdAt}<span>{ago(current.createdAt)}</span>{/if}
      </p>
    {/if}
  </div>
  {#if posts.length > 1}
    <span class="counter">{offset + currentIndex + 1} / {offset + posts.length}{done ? '' : '+'}</span>
  {/if}
</div>

<style lang="scss">
  .caption {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 9;
    display: flex;
    align-items: flex-end;
    gap: 1rem;
    padding: 3rem 1.25rem calc(1rem + env(safe-area-inset-bottom));
    background: linear-gradient(to top, rgb(0 0 0 / 0.7), rgb(0 0 0 / 0.3) 60%, transparent);
    color: #fff;
    pointer-events: none;
    transition: opacity 0.25s;
    animation: enter 0.18s ease;
    &.zoomed, &.concealed {
      opacity: 0;
    }
  }
  .text {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 0.35rem;
  }
  .meta {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
    font-size: 0.75rem;
    font-weight: 500;
    color: rgb(255 255 255 / 0.68);
    font-variant-numeric: tabular-nums;
    .stat {
      display: inline-flex;
      align-items: center;
      gap: 0.2rem;
      :global(svg) { font-size: 0.85rem; }
    }
    .album {
      padding: 0.1rem 0.5rem;
      border-radius: 999px;
      background: var(--accent-gradient);
      color: var(--on-accent);
      font-weight: 700;
    }
  }
  .title {
    margin: 0;
    max-width: 48rem;
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1.45;
    text-shadow: 0 1px 3px rgb(0 0 0 / 0.5);
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .counter {
    flex: none;
    margin-left: auto;
    font-size: 0.78rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
    color: rgba(255,255,255,0.65);
    letter-spacing: 0.04em;
  }
  @media (max-width: 720px) {
    .caption.corner-arrows {
      padding-left: 4.25rem;
      padding-right: 4.25rem;
    }
    .caption {
      flex-direction: column;
      align-items: center;
      gap: 0.35rem;
      text-align: center;
    }
    .text {
      align-items: center;
      width: 100%;
    }
    .meta {
      justify-content: center;
    }
    .counter {
      margin: 0;
    }
  }

  @keyframes enter {
    from { opacity: 0; }
  }
</style>
