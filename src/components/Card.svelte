<script lang="ts" context="module">
  import { mode } from '@store/app'
  import { feedLeaping } from '@store/feed'
  import { get, writable, derived, type Writable } from 'svelte/store'
  const cards = writable<{ checked: Writable<boolean>; url: string; rank: number }[]>([])

  export function handleDiscard() {
    get(cards).forEach((card) => {
      card.checked.set(false)
    })
    cards.set(get(cards))
    mode.set('idle')
  }

  function selection() {
    // Svelte can mount each batch in reverse order. Copy in feed order.
    return get(cards).filter(card => get(card.checked)).sort((a, b) => a.rank - b.rank)
  }

  export async function handleCopy(): Promise<{ copied: boolean; count: number }> {
    const selected = selection()
    const urls = selected.map(card => card.url).filter(Boolean)
    if (!urls.length || urls.length !== selected.length) return { copied: false, count: 0 }
    try {
      await navigator.clipboard.writeText(urls.join('\n'))
    } catch {
      return { copied: false, count: urls.length }
    }
    // Clipboard permission can resolve after navigation or a new selection.
    const current = selection()
    if (get(mode) === 'selection' && selected.length === current.length &&
        selected.every((card, i) => card === current[i])) handleDiscard()
    return { copied: true, count: urls.length }
  }

  export const selectedCards = derived(cards, (cards) =>
    cards.reduce((count, card) => {
      get(card.checked) && count++
      return count
    }, 0)
  )
</script>

<script lang="ts">
  import { onMount, createEventDispatcher } from 'svelte'
  const dispatch = createEventDispatcher()

  import { showToast } from '@store/toast'
  import { videoSource } from '@utils/videoSource'
  import { longpress, releaseImage } from '@utils/actions'
  import { getRedgifsMedia, peekRedgifsMedia, redgifsSlug, sharpCover } from '@utils/api'
  import { mountOverview, intrinsicHeight, intrinsicWidth, rememberSurface, showRecent, type PhotoSurface } from '@utils/photo/browser'
  import { PHOTO_PRIORITY } from '@utils/photo/grid'
  import { photoDisplayError, retryPhoto, watchPhoto } from '@utils/photo/photos'
  import { spinup } from '@utils/transition'

  // State
  export let checked = writable<boolean>(false)
  export let title: string, url: string
  export let embedUrl = ''
  export let isEmbed: boolean = false
  /** Attach the original only while this card is on screen or pinned. */
  export let priority = 0
  export let rank = 0
  export let targetWidth = 0
  $: active = priority > 0
  export let width = 0
  export let height = 0
  let fetched = ''
  let posterState: 'idle' | 'pending' | 'none' | 'failed' | 'done' = 'idle'
  let failedImage = false
  let failedFor = ''
  $: sharp = sharpCover(url)
  $: cover = fetched || sharp
  $: photoStore = watchPhoto(active && !isEmbed ? cover : '', priority + 0.05 / (1 + rank), targetWidth)
  $: photo = $photoStore
  $: displayUrl = isEmbed ? cover : photo && photo.kind !== 'error' ? photo.src : ''
  $: if (failedImage && (fetched || sharp) !== failedFor) failedImage = false
  $: if (!active && posterState === 'failed') posterState = 'idle'
  $: if (active && isEmbed && posterState === 'idle') {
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
  }
  let loaded = false
  let learnedW = 0
  let learnedH = 0
  let heldW = 0
  let heldH = 0

  let surface: PhotoSurface | undefined
  $: if (!active && loaded) {
    if (surface && !document.hidden) rememberSurface(cover, surface)
    surface = undefined
    loaded = false
  }
  // Learning a ratio mid-leap resizes the column and makes the glide hitch.
  $: if (!$feedLeaping && heldW > 0) {
    learnedW = heldW
    learnedH = heldH
    heldW = 0
    heldH = 0
  }
  $: ratioCss =
    learnedW > 0 && learnedH > 0
      ? `${learnedW} / ${learnedH}`
      : width > 0 && height > 0
        ? `${width} / ${height}`
        : '1 / 1'

  // Icons
  import Check from '~icons/mdi/check-circle'

  function learn(e: Event) {
    const host = e.currentTarget as HTMLElement
    const img = host instanceof HTMLDivElement ? host.querySelector('canvas') : host as PhotoSurface
    if (!img) return
    surface = img
    const w = intrinsicWidth(img), h = intrinsicHeight(img)
    loaded = true
    const resized = !(width > 0 && height > 0) && w > 0 && h > 0 &&
      (!learnedW || w * learnedH !== h * learnedW)
    if (resized) {
      if (get(feedLeaping)) {
        heldW = w
        heldH = h
      } else {
        learnedW = w
        learnedH = h
      }
    }
    dispatch('load', { resized, url: cover, width: w, height: h })
  }

  function handleSelection() {
    if (!$checked && !record.url) {
      showToast('此项没有可复制的直链')
      return
    }
    $checked = !$checked
    $cards = $cards
    $mode = $selectedCards ? 'selection' : 'idle'
  }

  function activate() {
    if ($mode === 'selection') handleSelection()
    else dispatch('view')
  }

  const record = { checked, rank, url: '' }
  $: record.url = isEmbed ? videoSource(embedUrl) ?? '' : url
  $: missingPoster = isEmbed && !cover && (posterState === 'none' || posterState === 'done' || posterState === 'failed')
  $: pending = active && !loaded && !failedImage && !missingPoster && photo?.kind !== 'error'
  onMount(() => {
    $cards.push(record)
    return () => {
      const index = $cards.indexOf(record)
      if (index >= 0) $cards.splice(index, 1)
      if (get(checked)) $cards = $cards
    }
  })
</script>

<section class:checked={$checked}>
  {#if $checked}
    <div class="check">
      <div class="check-dot" transition:spinup|local>
        <Check />
      </div>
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
    aria-label={title || '查看图片'}
    aria-pressed={$mode === 'selection' ? $checked : undefined}
    class:dim={$checked}
    class:onscreen={priority >= PHOTO_PRIORITY.visible}
    class:pending
    style="aspect-ratio: {ratioCss}"
    use:longpress={{ callback: handleSelection }}
    on:click={activate}
    on:keydown|self={(event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return
      event.preventDefault()
      if (!event.repeat) activate()
    }}
  >
    <div class="backdrop" />
    {#if pending}
      <div class="recent" use:showRecent={cover} aria-hidden="true"></div>
    {/if}
    {#if active && photo?.kind === 'error'}
      <button type="button" class="image-error" on:click|stopPropagation={() => retryPhoto(cover)}>重新加载图片</button>
    {:else if active && (failedImage || missingPoster)}
      <span class="image-error poster">
        <b>{title || '视频'}</b>
        {failedImage || posterState === 'failed' ? '封面加载失败' : '无封面'} · 点击播放
      </span>
    {:else if active && photo?.kind === 'browser'}
      {#key photo.overview}
        <div class="overview" use:mountOverview={photo.overview} class:shown={loaded}
          on:load={learn} on:error={() => { if (photo?.kind === 'browser') photoDisplayError(cover, photo.src) }}
          role="img" aria-label={title}></div>
      {/key}
    {:else if active && displayUrl}
      <img
        use:releaseImage
        decoding="async"
        referrerpolicy="no-referrer"
        class:shown={loaded}
        on:error={(e) => {
          if (!isEmbed) {
            if (e.currentTarget instanceof HTMLImageElement) photoDisplayError(cover, e.currentTarget.src)
            return
          }
          failedFor = cover
          failedImage = true
        }}
        on:load={learn}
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
    display: grid;
    justify-items: end;
    border-radius: var(--radius-s);
    overflow: hidden;
    isolation: isolate;
    cursor: pointer;
    transition: box-shadow 0.2s;
    * {
      grid-area: 1 / -1;
    }
    &.checked {
      box-shadow: inset 0 0 0 3px var(--accent-color);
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
  div.play-badge {
    justify-self: start;
    align-self: end;
    z-index: 3;
    margin: 0.5rem;
    width: 1.75rem;
    height: 1.75rem;
    border-radius: 50%;
    background: rgba(0, 0, 0, 0.52);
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
    backdrop-filter: brightness(50%);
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
    transition: transform 0.6s var(--ease-out);
    &.shown {
      opacity: 1;
    }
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
        transform: scale(1.025);
      }
    }
  }
</style>
