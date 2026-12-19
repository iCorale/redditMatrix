<script lang="ts">
  import { onMount } from 'svelte'
  import { dropSource } from '@utils/actions'
  import { loadDetailImage, paintRegion, type LargePhoto } from '@utils/photo/photos'
  import { checkAbort, intrinsicWidth, type BrowserPhoto, type PhotoSurface } from '@utils/photo/browser'
  import { createJpegViewport } from '@utils/photo/decode'
  import { viewportRegion, type ViewportRegion } from '@utils/photo/viewport'
  import type { DetailSample } from '@utils/viewer/diagnostics'

  interface Props {
    photo: LargePhoto | BrowserPhoto
    image: PhotoSurface
    viewport: HTMLElement
    fit: boolean
    suspended: boolean
    onFailure: () => void
    /** Milliseconds from requesting a patch to drawing it, and which decoder drew it. */
    onDrawn?: (sample: DetailSample) => void
  }

  let { photo, image, viewport, fit, suspended, onFailure, onDrawn }: Props = $props()
  let surface: HTMLCanvasElement
  let nativeHost: HTMLDivElement
  let nativeVisible = $state(false)
  let current: ViewportRegion | undefined
  let position = $state('display:none')
  let task: AbortController | undefined
  let pending = $state.raw<ViewportRegion>()
  export const status = { get loading() { return !!pending } }
  let frame: number | undefined
  let stopped = false

  const jpeg = createJpegViewport()
  let browserDetail = false
  let source: { task: AbortController; image: Promise<HTMLImageElement> } | undefined

  function releaseSource() {
    jpeg.release()
    if (!source) return
    source.task.abort()
    nativeHost.replaceChildren()
    nativeVisible = false
    void source.image.then(dropSource, () => {})
    source = undefined
  }

  async function drawRegion(region: ViewportRegion, signal: AbortSignal, trace?: DetailSample) {
    const started = trace ? performance.now() : 0
    if (photo.kind === 'large' && !browserDetail) {
      try {
        await paintRegion(photo, region, surface, signal, jpeg, trace, current)
        return
      } catch {
        checkAbort(signal)
        jpeg.release()
        browserDetail = true
        if (trace) trace.failed = performance.now() - started
      }
    }
    const waiting = trace ? performance.now() : 0
    if (trace) trace.path = 'browser'
    if (!source) {
      const task = new AbortController()
      source = { task, image: loadDetailImage(photo, task.signal) }
    }
    const img = await source.image
    checkAbort(signal)
    const ready = trace ? performance.now() : 0
    // WebKit can silently paint a transparent canvas when drawImage crops a
    // large progressive JPEG from a Blob URL, even after img.decode() succeeds.
    // Let its image renderer paint the original inside the viewport-sized patch.
    const w = Math.ceil(photo.width / region.denominator), h = Math.ceil(photo.height / region.denominator)
    img.style.width = `${100 * w / region.width}%`
    img.style.height = `${100 * h / region.height}%`
    img.style.left = `${-100 * region.x / region.width}%`
    img.style.top = `${-100 * region.y / region.height}%`
    if (img.parentNode !== nativeHost) {
      img.decoding = 'auto'
      nativeHost.replaceChildren(img)
    }
    nativeVisible = true
    if (trace) {
      trace.browser = ready - waiting
      trace.draw = performance.now() - ready
    }
  }

  export function retry() {
    releaseSource()
    stopped = false
    schedule()
  }

  async function refine() {
    if (stopped || suspended) return
    const rect = image.getBoundingClientRect(), view = viewport.getBoundingClientRect()
    if (!rect.width || !rect.height || rect.width * devicePixelRatio <= intrinsicWidth(image)) {
      task?.abort()
      releaseSource()
      position = 'display:none'
      current = undefined
      return
    }
    const region = viewportRegion(photo.width, photo.height, rect, view, devicePixelRatio, 64)
    const d = region.denominator
    if (region.width <= 0 || region.height <= 0) return
    const visible = viewportRegion(photo.width, photo.height, rect, view, devicePixelRatio, 0)
    // A second pinch can require more screen pixels at the same JPEG sampling level.
    const epsilon = 1e-7
    if (current?.denominator === d && (nativeVisible ||
        (surface.width / current.width >= (region.outputWidth - 1) / region.width &&
         surface.height / current.height >= (region.outputHeight - 1) / region.height)) &&
        current.x <= visible.x + epsilon && current.y <= visible.y + epsilon &&
        current.x + current.width + epsilon >= visible.x + visible.width &&
        current.y + current.height + epsilon >= visible.y + visible.height) {
      task?.abort()
      return
    }

    // Finish an overlapping request while the viewport moves, then service the
    // newest position. A fling to a disjoint area cancels obsolete decode work.
    if (pending?.denominator === d && task && !task.signal.aborted &&
        pending.x < visible.x + visible.width && pending.x + pending.width > visible.x &&
        pending.y < visible.y + visible.height && pending.y + pending.height > visible.y) return
    task?.abort()
    pending = region
    const controller = new AbortController()
    task = controller
    // Snapshot the unpadded viewport before an overlapping pan can move it.
    const trace: DetailSample | undefined = onDrawn && {
      ms: 0, path: 'region', fit, denominator: d,
      scale: Math.abs(rect.width * devicePixelRatio - photo.width) < 0.5 ? 1 : rect.width * devicePixelRatio / photo.width,
      x: (visible.x + visible.width / 2) / Math.ceil(photo.width / d),
      y: (visible.y + visible.height / 2) / Math.ceil(photo.height / d)
    }
    const requested = trace ? performance.now() : 0
    try {
      await drawRegion(region, controller.signal, trace)
      checkAbort(controller.signal)
      if (trace) {
        trace.ms = Math.round(performance.now() - requested)
        onDrawn?.(trace)
      }
      const w = Math.ceil(photo.width / d), h = Math.ceil(photo.height / d)
      position = `left:${100 * region.x / w}%;top:${100 * region.y / h}%;width:${100 * region.width / w}%;height:${100 * region.height / h}%`
      current = region
    } catch {
      if (!controller.signal.aborted) { stopped = true; onFailure() }
    } finally {
      if (task === controller) {
        task = undefined
        pending = undefined
        schedule()
      }
    }
  }

  function schedule() {
    if (stopped || suspended || frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      void refine()
    })
  }

  // During a pinch stop obsolete crops but keep the one native source.
  // Rebuilding an image element for every gesture can overlap huge decodes.
  $effect(() => {
    if (suspended) task?.abort()
    else schedule()
  })

  onMount(() => {
    const observer = new ResizeObserver(schedule)
    observer.observe(image)
    observer.observe(viewport)
    viewport.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      stopped = true
      if (frame !== undefined) cancelAnimationFrame(frame)
      task?.abort()
      releaseSource()
      observer.disconnect()
      viewport.removeEventListener('scroll', schedule)
      surface.width = surface.height = 0
    }
  })
</script>

<canvas class="detail" aria-hidden="true" bind:this={surface} style={nativeVisible ? 'display:none' : position}></canvas>
<div class="detail native" aria-hidden="true" bind:this={nativeHost} style={nativeVisible ? position : 'display:none'}></div>

<style>
  .detail { position: absolute; pointer-events: none; }
  canvas.detail { background: black; }
  .native { contain: strict; overflow: hidden; }
  .native :global(img) { position: absolute; max-width: none; max-height: none; }
</style>
