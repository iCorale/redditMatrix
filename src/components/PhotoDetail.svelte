<script lang="ts">
  import { onMount, untrack } from 'svelte'
  import { dropSource } from '@utils/actions'
  import { loadDetailImage, paintRegion, type LargePhoto } from '@utils/photo/photos'
  import { checkAbort, intrinsicWidth, type BrowserPhoto, type PhotoSurface } from '@utils/photo/browser'
  import { createJpegViewport } from '@utils/photo/decode'
  import { MAX_PATCH_PIXELS, viewportPatches, viewportRegion, type ViewportRegion } from '@utils/photo/viewport'
  import type { DetailSample } from '@utils/viewer/diagnostics'

  interface Props {
    photo: LargePhoto | BrowserPhoto
    image: PhotoSurface
    viewport: HTMLElement
    density: number
    fit: boolean
    suspended: boolean
    /** Milliseconds from requesting a patch to drawing it, and which decoder drew it. */
    onDrawn?: (sample: DetailSample) => void
  }

  let { photo, image, viewport, density, fit, suspended, onDrawn }: Props = $props()
  let patchHost: HTMLDivElement
  const surfaces: { canvas: HTMLCanvasElement; paper?: HTMLElement; region?: ViewportRegion }[] = []
  let nativeHost: HTMLDivElement
  let nativeVisible = $state(false)
  let current: ViewportRegion | undefined
  let position = $state('display:none')
  let task: AbortController | undefined
  let pending = $state.raw<ViewportRegion>()
  let failed = $state(false)
  export const status = { get loading() { return !!pending }, get failed() { return failed } }
  let frame: number | undefined
  let stopped = false

  const jpeg = createJpegViewport()
  let browserDetail = false
  let source: { task: AbortController; image: Promise<HTMLImageElement> } | undefined

  function releasePatches(keep = 0) {
    while (surfaces.length > keep) {
      const { canvas, paper } = surfaces.pop()!
      paper?.remove()
      canvas.remove()
      canvas.width = canvas.height = 0
    }
  }

  function placement(region: ViewportRegion) {
    const w = Math.ceil(photo.width / region.denominator), h = Math.ceil(photo.height / region.denominator)
    return `left:${100 * region.x / w}%;top:${100 * region.y / h}%;width:${100 * region.width / w}%;height:${100 * region.height / h}%`
  }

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
        const patches = viewportPatches(region)
        // A partially updated set cannot stand in for the old viewport if
        // the user reverses. Each canvas keeps its own overlap coordinates.
        if (patches.length > 1 || surfaces.length > 1) current = undefined
        releasePatches(patches.length)
        for (const [index, patch] of patches.entries()) {
          const surface = surfaces[index] ??= {
            canvas: document.createElement('canvas'),
            paper: photo.format === 'png' ? document.createElement('span') : undefined
          }
          const { canvas } = surface
          const sample = trace && { ...trace }
          const requested = sample ? performance.now() : 0
          // One worker request at a time. Reuse the same surfaces on a pan
          // and place each finished patch at its own original coordinates.
          await paintRegion(photo, patch, canvas, signal, jpeg, sample, surface.region)
          checkAbort(signal)
          surface.region = patch
          canvas.style.cssText = placement(patch)
          if (surface.paper) {
            surface.paper.style.cssText = placement(patch) +
              `;--paper-x:${-patch.x / patch.width};--paper-y:${-patch.y / patch.height}`
          }
          if (!canvas.parentNode) {
            canvas.className = 'detail'
            if (surface.paper) patchHost.append(surface.paper)
            patchHost.append(canvas)
          }
          if (sample) {
            sample.canvas = { width: canvas.width, height: canvas.height, index: index + 1, count: patches.length }
            sample.ms = Math.round(performance.now() - requested)
            onDrawn?.(sample)
          }
        }
        return
      } catch {
        checkAbort(signal)
        jpeg.release()
        releasePatches()
        current = undefined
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
    if (!failed) return
    releaseSource()
    browserDetail = false
    failed = false
    schedule()
  }

  // A failed, smaller original may keep this component mounted at fit.
  // Retry on the next explicit zoom, never on a scroll or layout change.
  $effect(() => {
    if (!fit) untrack(() => { if (failed) retry() })
  })

  async function refine() {
    if (stopped || suspended || failed) return
    const rect = image.getBoundingClientRect(), view = viewport.getBoundingClientRect()
    if (!rect.width || !rect.height || rect.width * density <= intrinsicWidth(image)) {
      task?.abort()
      releaseSource()
      releasePatches()
      position = 'display:none'
      current = undefined
      return
    }
    const region = viewportRegion(photo.width, photo.height, rect, view, density, 64)
    const d = region.denominator
    if (region.width <= 0 || region.height <= 0) return
    const visible = viewportRegion(photo.width, photo.height, rect, view, density, 0)
    // A tiled viewport has no spare border. Shrinking the window must
    // retire its excess canvases even if they still cover the new view.
    const sameSize = (prior: ViewportRegion) => prior.outputWidth * prior.outputHeight <= MAX_PATCH_PIXELS ||
      (prior.outputWidth === region.outputWidth && prior.outputHeight === region.outputHeight)
    // A second pinch can require more screen pixels at the same JPEG sampling level.
    const epsilon = 1e-7
    if (current?.denominator === d && sameSize(current) && (nativeVisible ||
        (current.outputWidth / current.width >= (region.outputWidth - 1) / region.width &&
         current.outputHeight / current.height >= (region.outputHeight - 1) / region.height)) &&
        current.x <= visible.x + epsilon && current.y <= visible.y + epsilon &&
        current.x + current.width + epsilon >= visible.x + visible.width &&
        current.y + current.height + epsilon >= visible.y + visible.height) {
      task?.abort()
      return
    }

    // Finish an overlapping request while the viewport moves, then service the
    // newest position. A fling to a disjoint area cancels obsolete decode work.
    if (pending?.denominator === d && sameSize(pending) && task && !task.signal.aborted &&
        pending.x < visible.x + visible.width && pending.x + pending.width > visible.x &&
        pending.y < visible.y + visible.height && pending.y + pending.height > visible.y) return
    task?.abort()
    pending = region
    const controller = new AbortController()
    task = controller
    // Snapshot the unpadded viewport before an overlapping pan can move it.
    const trace: DetailSample | undefined = onDrawn && {
      ms: 0, path: 'region', fit, denominator: d,
      scale: Math.abs(rect.width * density - photo.width) < 0.5 ? 1 : rect.width * density / photo.width,
      x: (visible.x + visible.width / 2) / Math.ceil(photo.width / d),
      y: (visible.y + visible.height / 2) / Math.ceil(photo.height / d)
    }
    const requested = trace ? performance.now() : 0
    try {
      await drawRegion(region, controller.signal, trace)
      checkAbort(controller.signal)
      if (trace && nativeVisible) {
        trace.ms = Math.round(performance.now() - requested)
        onDrawn?.(trace)
      }
      if (nativeVisible) position = placement(region)
      current = region
    } catch {
      if (!controller.signal.aborted) {
        releaseSource()
        failed = true
      }
    } finally {
      if (task === controller) {
        task = undefined
        pending = undefined
        schedule()
      }
    }
  }

  function schedule() {
    if (stopped || suspended || failed || frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      void refine()
    })
  }

  // During a pinch stop obsolete crops but keep the one native source.
  // Rebuilding an image element for every gesture can overlap huge decodes.
  $effect(() => {
    if (suspended) task?.abort()
    else if (density > 0) schedule()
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
      releasePatches()
    }
  })
</script>

<div class="patches" aria-hidden="true" bind:this={patchHost} style:--density={density}></div>
<div class="detail native" aria-hidden="true" bind:this={nativeHost} style={nativeVisible ? position : 'display:none'}></div>

<style>
  .detail, .patches, .patches :global(canvas) { position: absolute; pointer-events: none; }
  /* Keep adjacent edges on a single physical pixel grid, even when a
     patch is 511.5 CSS pixels tall. Percentages still follow a pinch. */
  .patches {
    left: 0;
    top: 0;
    width: calc(100% * var(--density));
    height: calc(100% * var(--density));
    transform-origin: 0 0;
    transform: scale(calc(1 / var(--density)));
  }
  .native { contain: strict; overflow: hidden; }
  /* Each transparent detail must replace, not blend into, the overview.
     Keep the paper out of decoded pixels, including reused 1:1 crops. */
  .native :global(img) {
    position: absolute;
    max-width: none;
    max-height: none;
    background: var(--image-checks, var(--image-paper, black));
  }
  .patches :global(span) {
    position: absolute;
    /* A background offset of 100% is canvas size minus pattern size.
       Anchor the repeated squares to the photo through pans and tile seams. */
    --period: calc(20px * var(--density));
    background: var(--image-checks, var(--image-paper, black));
    background-size: var(--period) var(--period);
    background-position: calc((100% + var(--period)) * var(--paper-x, 0)) calc((100% + var(--period)) * var(--paper-y, 0));
  }
</style>
