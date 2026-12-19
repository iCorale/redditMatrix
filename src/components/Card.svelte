<script lang="ts">
  import Images from '~icons/mdi/image-multiple-outline'
  import Check from '~icons/mdi/check-circle'
  import { feedControls } from '@store/feed.svelte'
  import { showToast } from '@store/toast.svelte'
  import { videoSource } from '@utils/videoSource'
  import { longpress, releaseImage } from '@utils/actions'
  import { getRedgifsMedia, peekRedgifsMedia, redgifsSlug, sharpCover } from '@utils/api'
  import { mountOverview, intrinsicHeight, intrinsicWidth, rememberSurface, showRecent, type PhotoSurface } from '@utils/photo/browser'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { photoDisplayError, retryPhoto, watchPhoto } from '@utils/photo/photos'
  import { spinup } from '@utils/transition'

  interface Props {
    postId: string
    gallery?: string[]
    title: string
    url: string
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
    postId, gallery, title, url, embedUrl = '', isEmbed = false, priority = 0, rank = 0,
    targetWidth = 0, panorama = false, onmeasure, onview
  }: Props = $props()
  const feed = feedControls()
  const checked = $derived(feed.isSelected(postId))
  const active = $derived(priority > 0)
  // Touch browsers can keep :active after release, even across a viewer round trip.
  let pressedPointer = $state<number>()
  function releasePress(event: PointerEvent) {
    if (event.pointerId === pressedPointer) pressedPointer = undefined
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

  function handleSelection() {
    const link = isEmbed ? videoSource(embedUrl) : url
    if (!link) {
      showToast('此项没有可复制的直链')
      return
    }
    feed.toggleSelection(postId, { rank, url: link, gallery })
  }

  function activate() {
    if (feed.selecting) handleSelection()
    else onview()
  }

  const missingPoster = $derived(isEmbed && !cover && (posterState === 'none' || posterState === 'done' || posterState === 'failed'))
  const pending = $derived(active && !loaded && !failedImage && !missingPoster && photo?.kind !== 'error')
</script>

<section class:checked={checked} class:pressing={pressedPointer !== undefined}>
  {#if checked}
    <div class="check">
      <div class="check-dot" transition:spinup|local>
        <Check />
      </div>
    </div>
  {/if}
  {#if gallery}
    <div class="gallery-badge" class:selected={checked} aria-hidden="true">
      <Images />{feed.selecting ? `整组 ${gallery.length} 张` : gallery.length}
    </div>
  {/if}
  {#if isEmbed}
    <div class="play-badge">
      <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M8 5.14v14l11-7-11-7z" />
      </svg>
    </div>
  {/if}
  <div
    class="img"
    role="button"
    tabindex="0"
    aria-label={gallery ? `${title || '图集'}，共 ${gallery.length} 张${feed.selecting ? '，整组选取' : ''}` : title || '查看图片'}
    aria-pressed={feed.selecting ? checked : undefined}
    class:dim={checked}
    class:onscreen={priority >= PHOTO_PRIORITY.visible}
    class:pending
    class:panorama
    use:longpress={{ callback: handleSelection }}
    onpointerdown={event => { if (event.isPrimary && event.button === 0) pressedPointer = event.pointerId }}
    onpointerup={releasePress}
    onpointercancel={releasePress}
    onpointerleave={releasePress}
    onclick={activate}
    onkeydown={(event) => {
      if (event.target !== event.currentTarget) return
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      if (!event.repeat) activate()
    }}
  >
    <div class="backdrop"></div>
    {#if pending}
      <div class="recent" use:showRecent={cover} aria-hidden="true"></div>
    {/if}
    {#if active && photo?.kind === 'error'}
      <button type="button" class="image-error" onclick={event => {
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
    transition:
      box-shadow 0.2s,
      transform 0.15s var(--ease-spring);
    * {
      grid-area: 1 / -1;
    }
    &.checked {
      box-shadow: inset 0 0 0 3px var(--accent-color);
    }
    &.pressing {
      transform: scale(0.985);
    }
  }
  div.check {
    pointer-events: none;
    padding-block-start: 0.75rem;
    padding-inline-end: 0.75rem;
    z-index: 4;
  }
  div.check-dot {
    display: grid;
    place-items: center;
    width: 1.9rem;
    height: 1.9rem;
    border-radius: 50%;
    background: var(--accent-gradient);
    color: var(--on-accent);
    font-size: 1.2rem;
    box-shadow: 0 4px 14px rgb(0 0 0 / 0.35);
  }
  .gallery-badge {
    z-index: 3;
    pointer-events: none;
    align-self: start;
    display: flex;
    align-items: center;
    gap: 0.3rem;
    margin: 0.55rem;
    padding: 0.28rem 0.5rem;
    border-radius: 0.6rem;
    background: rgb(0 0 0 / 58%);
    backdrop-filter: blur(4px);
    color: white;
    font: 600 0.82rem/1 var(--font-sans);
    font-variant-numeric: tabular-nums;
    &.selected { justify-self: start; }
    :global(svg) { width: 1rem; height: 1rem; }
  }
  div.play-badge {
    justify-self: start;
    align-self: end;
    z-index: 3;
    margin: 0.55rem;
    width: 1.85rem;
    height: 1.85rem;
    border-radius: 50%;
    background: rgb(0 0 0 / 58%);
    backdrop-filter: blur(4px);
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
    svg {
      width: 0.85rem;
      height: 0.85rem;
      color: #fff;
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
    &.dim {
      div.backdrop {
        clip-path: circle(200% at center bottom);
      }
    }
  }
  div.backdrop {
    grid-area: 1 / -1;
    z-index: 2;
    clip-path: circle(0% at center bottom);
    transition: clip-path 0.2s ease-in-out;
    background: rgb(0 0 0 / 50%);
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
    transition: transform 0.18s var(--ease-out);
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
    min-height: 44px;
    padding-inline: 1rem;
    background: var(--surface-2);
    border: 0;
    border-radius: var(--radius-s);
    cursor: pointer;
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
        transition: transform 0.25s 0.12s var(--ease-out);
        transform: scale(1.025);
      }
    }
  }
</style>
