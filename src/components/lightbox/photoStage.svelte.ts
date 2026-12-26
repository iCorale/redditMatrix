import type { VisitSummary } from '@utils/viewer/deepVisit'
import { on } from 'svelte/events'
import { SvelteMap } from 'svelte/reactivity'
import type { PhotoSurface } from '@utils/photo/browser'
import { displaySurface, type ImagePhoto } from '@utils/photo/surface'

// One registry per mounted viewer. The keyed list owns the DOM lifetime;
// the cache owns the bytes and may still be warming a released surface.
export function createPhotoStage(onFailure: (source: string, src: string) => void, resources?: Pick<VisitSummary, 'photos' | 'releasedPhotos'>) {
  const boxes = new SvelteMap<string, HTMLDivElement>()
  const surfaces = new SvelteMap<string, { node: PhotoSurface; loaded: boolean }>()

  // During an animated swap the two nodes can mount, load and leave in any
  // order. Read readiness from the selected surface, never from its neighbour.
  function trackBox(node: HTMLDivElement, id: string) {
    boxes.set(id, node)
    return { destroy() { if (boxes.get(id) === node) boxes.delete(id) } }
  }

  function trackImage(node: PhotoSurface, id: string) {
    const loaded = node instanceof HTMLImageElement && node.complete && !!node.naturalWidth
    if (resources) resources.photos++
    surfaces.set(id, { node, loaded })
    const off = on(node, 'load', () => {
      if (surfaces.get(id)?.node !== node) return
      if (node instanceof HTMLImageElement) node.classList.add('visible')
      surfaces.set(id, { node, loaded: true })
    })
    return { destroy() {
      off()
      if (resources) resources.releasedPhotos++
      if (surfaces.get(id)?.node === node) surfaces.delete(id)
    } }
  }

  function reportError(id: string, node: Element, source: string, src: string) {
    if (surfaces.get(id)?.node === node) onFailure(source, src)
  }

  type ImageSlide = {
    id: string; source: string; photo: ImagePhoto; title: string
    active: boolean; fit: boolean
  }

  function mountImage(host: HTMLSpanElement, slide: ImageSlide) {
    const { node, release } = displaySurface(slide.photo)
    const track = trackImage(node, slide.id)
    const failed = () => reportError(slide.id, node, slide.source, slide.photo.src)
    const off = on(node, 'error', failed)
    function update({ active, fit, title }: ImageSlide) {
      const visible = node.complete && node.naturalWidth > 0
      node.alt = title
      node.className = ['viewer-photo', fit && 'fit', visible && 'visible'].filter(Boolean).join(' ')
      node.toggleAttribute('data-photo', active)
      node.toggleAttribute('data-region-photo', active && slide.photo.kind === 'large')
    }
    update(slide)
    host.append(node)
    if (node.complete && !node.naturalWidth) queueMicrotask(() => {
      if (node.parentNode === host) failed()
    })
    return { update, destroy() {
      off()
      track.destroy()
      release()
    } }
  }

  return {
    box: (id: string) => boxes.get(id),
    surface: (id: string) => surfaces.get(id),
    trackBox, trackImage, mountImage, reportError
  }
}
