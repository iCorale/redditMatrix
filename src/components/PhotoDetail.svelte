<script lang="ts">
  import { onMount } from 'svelte'
  import { paintRegion, type LargePhoto } from '@utils/photo/photos'
  import type { Region } from '@utils/photo/decode'

  export let photo: LargePhoto
  export let image: HTMLImageElement
  export let viewport: HTMLElement
  export let onFailure: () => void

  let surface: HTMLCanvasElement
  let current: Region | undefined
  let position = 'display:none'
  let task: AbortController | undefined
  let pending: Region | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let stopped = false

  function regionFor(rect: DOMRect, view: DOMRect, d: number, pad: number): Region {
    const w = Math.ceil(photo.width / d), h = Math.ceil(photo.height / d)
    const x = Math.max(0, Math.floor((view.left - pad - rect.left) * w / rect.width))
    const y = Math.max(0, Math.floor((view.top - pad - rect.top) * h / rect.height))
    const right = Math.min(w, Math.ceil((view.right + pad - rect.left) * w / rect.width))
    const bottom = Math.min(h, Math.ceil((view.bottom + pad - rect.top) * h / rect.height))
    return { x, y, width: right - x, height: bottom - y, denominator: d }
  }

  async function refine() {
    if (stopped) return
    const rect = image.getBoundingClientRect(), view = viewport.getBoundingClientRect()
    if (!rect.width || !rect.height || rect.width * devicePixelRatio <= image.naturalWidth * 1.05) {
      task?.abort()
      position = 'display:none'
      current = undefined
      return
    }
    const sourcePerPixel = photo.width / (rect.width * devicePixelRatio)
    let d = [8, 4, 2, 1].find(n => n <= sourcePerPixel) ?? 1
    let region = regionFor(rect, view, d, 64)
    if (region.width * region.height > 4_194_304) region = regionFor(rect, view, d, 0)
    while (region.width * region.height > 4_194_304 && d < 8) {
      d *= 2
      region = regionFor(rect, view, d, 0)
    }
    if (region.width <= 0 || region.height <= 0) return
    const visible = regionFor(rect, view, d, 0)
    if (current?.denominator === d && current.x <= visible.x && current.y <= visible.y &&
        current.x + current.width >= visible.x + visible.width &&
        current.y + current.height >= visible.y + visible.height) {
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
    try {
      await paintRegion(photo, region, surface, controller.signal)
      controller.signal.throwIfAborted()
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
    if (stopped || timer !== undefined) return
    timer = setTimeout(() => {
      timer = undefined
      void refine()
    }, 60)
  }

  onMount(() => {
    const observer = new ResizeObserver(schedule)
    observer.observe(image)
    observer.observe(viewport)
    viewport.addEventListener('scroll', schedule, { passive: true })
    schedule()
    return () => {
      stopped = true
      clearTimeout(timer)
      task?.abort()
      observer.disconnect()
      viewport.removeEventListener('scroll', schedule)
      surface.width = surface.height = 0
    }
  })
</script>

<canvas aria-hidden="true" bind:this={surface} style={position}></canvas>

<style>
  canvas { position: absolute; pointer-events: none; }
</style>
