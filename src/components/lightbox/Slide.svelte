<script lang="ts">
  import type { Post } from '@utils/feed/model'
  import { releaseImage } from '@utils/actions'
  import { drawOverview } from '@utils/photo/browser'
  import { watchPhoto } from '@utils/photo/photos'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { fittedPhoto } from '@utils/viewer/zoom'

  let { item, width, height }: { item: Post; width: number; height: number } = $props()
  const url = $derived(item.fullUrl ?? item.url)
  // Subscribe only while the neighboring slide is visible. The incoming
  // lightbox takes over the same cache entry in the next Svelte flush.
  const store = $derived(watchPhoto(item.embedUrl ? '' : url, PHOTO_PRIORITY.landing))
  const photo = $derived($store)
  const frame = $derived(photo?.kind === 'browser' || photo?.kind === 'large'
    ? fittedPhoto(photo.width, photo.height, width, height) : null)
</script>

{#if item.embedUrl}
  {#if url}
    <img class="poster" use:releaseImage src={url} alt="" referrerpolicy="no-referrer" />
  {/if}
{:else if photo?.kind === 'browser'}
  <canvas use:drawOverview={photo.overview} style:width={frame ? frame.width + 'px' : undefined}
    style:height={frame ? frame.height + 'px' : undefined}></canvas>
{:else if photo && photo.kind !== 'error'}
  <img use:releaseImage src={photo.src} alt="" referrerpolicy="no-referrer"
    style:width={frame ? frame.width + 'px' : undefined} style:height={frame ? frame.height + 'px' : undefined} />
{/if}

<style>
  img, canvas {
    display: block;
    flex: none;
    max-width: 100vw;
    max-height: var(--view-height, 100dvh);
    object-fit: contain;
  }
  .poster { width: 100%; height: 100%; }
</style>
