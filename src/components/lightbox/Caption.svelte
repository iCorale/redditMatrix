<script lang="ts">
  import PostInfo from './PostInfo.svelte'
  import type { GalleryPosition } from '@utils/viewer/posts'
  import type { Post } from '@utils/feed/model'

  interface Props {
    current: Post
    gallery: GalleryPosition | null
    number: number
    count: number
    done: boolean
    zoomed: boolean
    hidden: boolean
  }

  let { current, gallery, number, count, done, zoomed, hidden }: Props = $props()
</script>

<div class="caption chrome" class:zoomed class:concealed={hidden}>
  <PostInfo {current} {gallery} {number} {count} {done} />
</div>

<style lang="scss">
  .caption {
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 9;
    padding: 1.5rem calc(1rem + max(env(safe-area-inset-left), env(safe-area-inset-right)))
      calc(0.75rem + env(safe-area-inset-bottom));
    background: linear-gradient(to top, rgb(0 0 0 / 72%), rgb(0 0 0 / 42%) 47%, transparent);
    color: #fff;
    text-shadow: 0 1px 3px rgb(0 0 0 / 75%);
    pointer-events: none;
    transition: opacity 0.25s;
    animation: enter 0.18s ease;
    &.zoomed, &.concealed { opacity: 0; }
  }
  @media (max-height: 420px) {
    .caption {
      padding-top: 0.5rem;
      padding-bottom: calc(0.375rem + env(safe-area-inset-bottom));
    }
  }

  @keyframes enter {
    from { opacity: 0; }
  }
</style>
