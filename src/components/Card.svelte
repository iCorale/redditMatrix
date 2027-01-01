<script lang="ts">
  import Images from '~icons/mdi/image-multiple-outline'
  import Eye from '~icons/mdi/eye-outline'
  import type { WatchPhoto } from './footprintVisit.svelte'
  import { releaseImage } from '@utils/actions'
  import { getRedgifsMedia, peekRedgifsMedia, redgifsSlug, sharpCover } from '@utils/api'
  import { mountOverview, intrinsicHeight, intrinsicWidth, rememberSurface, showRecent, type PhotoSurface } from '@utils/photo/browser'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { photoDisplayError, retryPhoto, watchPhoto } from '@utils/photo/photos'

  interface Props {
    gallerySize?: number
    resumeAt?: number
    title: string
    url: string
    mediaId: string
    seen?: { label: string; text?: string }
    watch?: WatchPhoto
    embedUrl?: string
    isEmbed?: boolean
    /** Attach the original only while this card is on screen or pinned. */
    priority?: number
    rank?: number
    targetWidth?: number
    panorama?: boolean
    onmeasure: (size: { url: string; width: number; height: number }) => void
    onview: () => void
  }

  let {
    gallerySize, resumeAt, title, mediaId, seen, watch, url, embedUrl = '', isEmbed = false, priority = 0, rank = 0,
    targetWidth = 0, panorama = false, onmeasure, onview
  }: Props = $props()
  const badgeId = $props.id()
  const seenId = badgeId + '-seen'
  const active = $derived(priority > 0)
  // Touch browsers can keep :active after release, even across a viewer round trip.
  let pressedPointer = $state<number>()
  let started = 0
  let held = false
  function beginPress(event: PointerEvent) {
    if (!event.isPrimary || event.button !== 0) return
    pressedPointer = event.pointerId
    started = event.timeStamp
    held = false
  }
  function releasePress(event: PointerEvent) {
    if (event.pointerId !== pressedPointer) return
    pressedPointer = undefined
    // A resting finger can still produce a compatibility click on release.
    held = event.pointerType === 'touch' && event.timeStamp - started >= 700
  }
  let fetched = $state('')
  let posterState = $state<'idle' | 'pending' | 'none' | 'failed' | 'done'>('idle')
  let failedImage = $state(false)
  let failedFor = $state('')
  const sharp = $derived(sharpCover(url))
  const cover = $derived(fetched || sharp)
  const photoStore = $derived(watchPhoto(active && !isEmbed ? cover : '', priority + 0.05 / (1 + rank), targetWidth))
  const photo = $derived($photoStore)
  const displayUrl = $derived(isEmbed ? cover : photo && photo.kind !== 'error' ? photo.src : '')
  $effect.pre(() => {
    if (failedImage && cover !== failedFor) failedImage = false
  })
  $effect(() => {
    if (!active && posterState === 'failed') posterState = 'idle'
    if (!active || !isEmbed || posterState !== 'idle') return
    const slug = redgifsSlug(embedUrl)
    if (!slug) posterState = 'none'
    else {
      const known = peekRedgifsMedia(slug)
      if (known) {
        if (known.poster && !sharp) fetched = known.poster
        posterState = known.video || known.poster || sharp ? 'done' : 'none'
      } else {
        posterState = 'pending'
        const requested = slug
        getRedgifsMedia(requested).then((result) => {
          if (redgifsSlug(embedUrl) !== requested) return
          if (result === false) posterState = 'failed'
          else if (!result.video && !result.poster && !sharpCover(url)) posterState = 'none'
          else {
            if (result.poster && !sharpCover(url)) fetched = result.poster
            posterState = 'done'
          }
        })
      }
    }
  })

  let loaded = $state(false)
  let surface: PhotoSurface | undefined
  $effect.pre(() => {
    if (active || !loaded) return
    if (surface && !document.hidden) rememberSurface(cover, surface)
    surface = undefined
    loaded = false
  })

  function learn(e: Event) {
    const host = e.currentTarget as HTMLElement
    const img = host instanceof HTMLDivElement ? host.querySelector('canvas') : host as PhotoSurface
    if (!img) return
    surface = img
    const w = intrinsicWidth(img), h = intrinsicHeight(img)
    loaded = true
    onmeasure({ url: cover, width: w, height: h })
  }

  const missingPoster = $derived(isEmbed && !cover && (posterState === 'none' || posterState === 'done' || posterState === 'failed'))
  const pending = $derived(active && !loaded && !failedImage && !missingPoster && photo?.kind !== 'error')
</script>

<section class:pressing={pressedPointer !== undefined}>
  {#if gallerySize || (seen && !isEmbed)}
    <div class="badges" aria-hidden="true">
      {#if gallerySize}
        <div id={badgeId} class="gallery-badge rm-glass rm-badge" class:resume={resumeAt}>
          <Images />{resumeAt ? `续看 ${resumeAt}/${gallerySize}` : gallerySize}
        </div>
      {/if}
      {#if seen && !isEmbed}
        <span class="footprint rm-glass rm-badge" title={seen.label}>
          <Eye />{#if seen.text}<span>{seen.text}</span>{/if}
        </span>
        <span hidden id={seenId}>{seen.label}</span>
      {/if}
    </div>
  {/if}
  {#if isEmbed}
    <div class="play-badge rm-glass rm-badge">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M8 5.14v14l11-7-11-7z" />
      </svg>
    </div>
  {/if}
  <div
    class="img"
    role="button"
    tabindex="0"
    aria-label={gallerySize ? `${title || '图集'}，共 ${gallerySize} 张` : title || '查看图片'}
    aria-describedby={[resumeAt && badgeId, seen && seenId].filter(Boolean).join(' ') || undefined}
    {@attach watch && loaded && displayUrl && !failedImage && !isEmbed ? node => watch?.(node, mediaId) : undefined}
    class:onscreen={priority >= PHOTO_PRIORITY.visible}
    class:pending
    class:panorama
    onpointerdown={beginPress}
    onpointerup={releasePress}
    onpointercancel={releasePress}
    onpointerleave={releasePress}
    onclick={event => { if (!held || event.detail === 0) onview() }}
    onkeydown={(event) => {
      if (event.target !== event.currentTarget) return
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      if (!event.repeat) onview()
    }}
  >
    {#if pending}
      <div class="recent" use:showRecent={cover} aria-hidden="true"></div>
    {/if}
    {#if active && photo?.kind === 'error'}
      <button type="button" class="image-error rm-pill" onclick={event => {
        event.stopPropagation()
        retryPhoto(cover)
      }}>重新加载图片</button>
    {:else if active && (failedImage || missingPoster)}
      <span class="image-error poster">
        <b>{title || '视频'}</b>
        {failedImage || posterState === 'failed' ? '封面加载失败' : '无封面'} · 点击播放
      </span>
    {:else if active && photo?.kind === 'browser'}
      {#key photo.overview}
        <div class="overview" use:mountOverview={photo.overview} class:shown={loaded}
          onload={learn} onerror={() => { if (photo?.kind === 'browser') photoDisplayError(cover, photo.src) }}
          role="img" aria-label={title}></div>
      {/key}
    {:else if active && displayUrl}
      <img
        use:releaseImage
        decoding="async"
        referrerpolicy="no-referrer"
        class:shown={loaded}
        onerror={(e) => {
          if (!isEmbed) {
            if (e.currentTarget instanceof HTMLImageElement) photoDisplayError(cover, e.currentTarget.src)
            return
          }
          failedFor = cover
          failedImage = true
        }}
        onload={learn}
        alt={title}
        src={displayUrl}
        data-region-photo={photo?.kind === 'large' || undefined}
      />
    {/if}
    {#if title}
      <div class="caption" aria-hidden="true"><span>{title}</span></div>
    {/if}
  </div>
</section>

<style lang="scss">
  section {
    height: 100%;
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    justify-items: end;
    border-radius: var(--radius-s);
    overflow: hidden;
    isolation: isolate;
    cursor: pointer;
    * {
      grid-area: 1 / -1;
    }
    &.pressing :is(img, .overview) {
      scale: 0.985;
      transition-duration: var(--press-duration);
    }
  }
  .badges {
    z-index: 3;
    width: 100%;
    pointer-events: none;
    container-type: inline-size;
    align-self: start;
    display: flex;
    align-items: center;
    gap: 0.25rem;
  }
  .gallery-badge, .footprint {
    display: flex;
    align-items: center;
    margin-block: min(0.55rem, 4cqi);
    font: 600 0.82rem/1 var(--font-sans);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    :global(svg) { width: 1rem; height: 1rem; }
  }
  .gallery-badge {
    margin-inline-start: min(0.55rem, 4cqi);
    gap: 0.3rem;
    padding: 0.28rem 0.5rem;
    border-radius: 0.6rem;
  }
  .footprint {
    margin-inline: auto min(0.55rem, 4cqi);
    gap: 0.25rem;
    border-radius: 99px;
    padding: 0.28rem;
    span { margin-inline-end: 0.18rem; }
  }
  @container (width < 13.5rem) {
    .footprint span { display: none; }
  }
  @container (width < 10rem) {
    .gallery-badge {
      padding-inline: 0.35rem;
      font-size: min(0.82rem, 10cqi);
      &.resume :global(svg) { display: none; }
    }
    .footprint :global(svg) { width: min(1rem, 12cqi); height: min(1rem, 12cqi); }
  }
  div.play-badge {
    justify-self: start;
    align-self: end;
    z-index: 3;
    margin: 0.55rem;
    width: 1.85rem;
    height: 1.85rem;
    border-radius: 50%;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    svg {
      width: 0.85rem;
      height: 0.85rem;
      margin-left: 0.1rem;
    }
  }
  div.img {
    height: 100%;
    position: relative;
    display: grid;
    width: 100%;
    overflow: hidden;
    background: var(--placeholder-color);
    &.onscreen.pending::after {
      content: '';
      grid-area: 1 / -1;
      z-index: 1;
      background: linear-gradient(
        100deg,
        transparent 20%,
        color-mix(in srgb, var(--foreground-color) 6%, transparent) 50%,
        transparent 80%
      );
      animation: rm-shimmer 1.6s ease-in-out infinite;
      pointer-events: none;
    }
  }
  .recent, .overview {
    position: absolute;
    inset: 0;
    :global(canvas) {
      width: 100%;
      height: 100%;
      display: block;
      object-fit: cover;
    }
  }
  .recent {
    pointer-events: none;
    opacity: 0.85;
    :global(canvas) { object-fit: fill; }
  }
  img, .overview {
    grid-area: 1 / -1;
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
    opacity: 0;
    transition: transform 0.18s var(--ease-out), scale var(--release-duration) var(--ease-spring);
    &.shown {
      opacity: 1;
    }
  }
  .panorama img, .panorama .overview :global(canvas) {
    object-fit: contain;
  }
  .image-error {
    align-self: center;
    justify-self: center;
    padding: 0.75rem;
    color: var(--muted-color);
    font-size: 0.85rem;
  }
  .poster {
    display: grid;
    gap: 0.5rem;
    text-align: center;
    b {
      color: var(--foreground-color);
      display: -webkit-box;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
      overflow-wrap: anywhere;
    }
  }
  .img:focus-visible { outline-offset: -3px; }
  button.image-error {
    min-height: var(--tap);
    padding-inline: 1rem;
    border-radius: var(--radius-s);
  }
  .caption {
    grid-area: 1 / -1;
    z-index: 3;
    align-self: end;
    display: flex;
    align-items: flex-end;
    min-height: 40%;
    padding: 0.9rem 1rem 0.85rem;
    background: linear-gradient(to top, rgb(0 0 0 / 0.72), rgb(0 0 0 / 0.25) 55%, transparent);
    color: #fff;
    font-size: 0.88rem;
    font-weight: 600;
    line-height: 1.4;
    text-shadow: 0 1px 2px rgb(0 0 0 / 0.4);
    opacity: 0;
    transform: translateY(6px);
    transition:
      opacity 0.25s,
      transform 0.3s var(--ease-out);
    pointer-events: none;
    span {
      display: -webkit-box;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      -webkit-box-orient: vertical;
      overflow: hidden;
    }
  }
  @media (hover: hover) and (pointer: fine) {
    section:hover {
      .caption {
        opacity: 1;
        transform: none;
      }
      img.shown, .overview.shown {
        transition: transform 0.25s 0.12s var(--ease-out), scale var(--release-duration) var(--ease-spring);
        transform: scale(1.025);
      }
    }
  }
</style>
