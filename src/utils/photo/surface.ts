import { dropSource } from '../actions'
import type { Photo } from './cache'

export type ImagePhoto = Extract<Photo, { kind: 'native' | 'large' }>

type Surface = {
  node: HTMLImageElement
  visible: boolean
  warmers: number
  decoded?: Promise<boolean>
}

// The cache result identifies this exact source and overview size. A second
// visible post with the same source must still have its own DOM node.
const surfaces = new WeakMap<ImagePhoto, Surface>()

function acquire(photo: ImagePhoto, visible: boolean) {
  let surface = surfaces.get(photo)
  if (!surface || (visible && surface.visible)) {
    const node = new Image()
    node.referrerPolicy = 'no-referrer'
    node.decoding = 'async'
    node.src = photo.src
    surface = { node, visible: false, warmers: 0 }
    if (!surfaces.has(photo)) surfaces.set(photo, surface)
  }
  if (visible) surface.visible = true
  else surface.warmers++
  return surface
}

function release(photo: ImagePhoto, surface: Surface) {
  if (surface.visible || surface.warmers) return
  if (surfaces.get(photo) === surface) surfaces.delete(photo)
  dropSource(surface.node)
}

export function displaySurface(photo: ImagePhoto) {
  const surface = acquire(photo, true)
  const node = surface.node
  return { node, release() {
    node.remove()
    node.removeAttribute('style')
    surface.visible = false
    release(photo, surface)
  } }
}

export function prepareSurface(photo: ImagePhoto) {
  const surface = acquire(photo, false)
  const node = surface.node
  // Retry an interrupted decode once, on the same bytes. A failed file
  // follows the normal display error path instead of looping in the queue.
  surface.decoded ??= node.decode().then(() => true, async () => {
    if (!surface.warmers || (node.complete && !node.naturalWidth)) return false
    await node.decode()
    return true
  }).catch(() => false)
  return { decoded: surface.decoded, release(handoff: boolean) {
    surface.warmers--
    // A keyboard step may remove the prediction before Svelte mounts the
    // display action. Let the pending viewer claim it in this same flush.
    if (handoff) queueMicrotask(() => release(photo, surface))
    else release(photo, surface)
  } }
}
