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
  }

  let { current, gallery, number, count, done }: Props = $props()
  const title = $derived(current.title)
  const dots = $derived(gallery && gallery.count <= 5 ? galleryDots(gallery.count, gallery.at) : [])
  const hasMeta = $derived(!!(current.author || current.score != null || current.comments != null || current.createdAt))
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
        {#if gallery}<span class="album">图集 {gallery.at}/{gallery.count}</span>{/if}
        {#if hasMeta}
          <p class="meta">
            {#if current.author}<span class="author">u/{current.author}</span>{/if}
            {#if current.score != null}<span class="stat"><ArrowUp />{compact(current.score)}</span>{/if}
            {#if current.comments != null}<span class="stat"><CommentOutline />{compact(current.comments)}</span>{/if}
            {#if current.createdAt}<span>{ago(current.createdAt)}</span>{/if}
          </p>
        {/if}
      </div>
      {#if count > 1}
        <span class="counter">帖子 {number} / {count}{done ? '' : '+'}</span>
      {/if}
    </div>
  {/if}
</div>

<style lang="scss">
  .info {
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
    font-size: 0.95rem;
    font-weight: 600;
    line-height: 1.375rem;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }
  .foot {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    min-height: 1.375rem;
  }
  .line {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    min-width: 0;
    flex: 1;
  }
  .meta {
    margin: 0;
    display: flex;
    min-width: 0;
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    align-items: center;
    gap: 0.625rem;
    font-size: 0.75rem;
    font-weight: 500;
    color: rgb(255 255 255 / 90%);
    .author {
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
  .album, .counter {
    font-size: 0.75rem;
    line-height: 1.125rem;
    white-space: nowrap;
  }
  .album {
    flex: none;
    max-width: 100%;
    box-sizing: border-box;
    overflow: hidden;
    text-overflow: ellipsis;
    padding: 0 0.5rem;
    border-radius: 999px;
    background: rgb(0 0 0 / 46%);
    border: 1px solid rgb(255 255 255 / 32%);
    font-weight: 700;
  }
  .counter {
    flex: none;
    margin-left: auto;
    font-weight: 600;
    color: rgb(255 255 255 / 86%);
  }
  @media (max-width: 720px) {
    .title { text-align: center; }
  }
  @media (max-height: 420px) {
    .info { gap: 0.125rem; }
  }
</style>
