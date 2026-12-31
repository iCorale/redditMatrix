import { dropSource } from '../actions'
import type { Photo } from './cache'

export type ImagePhoto = Extract<Photo, { kind: 'native' | 'large' }>

type Surface = {
  node: HTMLImageElement
  visible: boolean
  warmers: number
  ready?: boolean
  decoded?: Promise<boolean>
}

// The cache result identifies this exact source and overview size. A second
// visible post with the same source must still have its own DOM node.
const surfaces = new WeakMap<ImagePhoto, Surface>()

// Mirror acquire(photo, true) without borrowing or starting work. A cached
// file and another post's visible node cannot supply a ready display node.
export function preparedSurface(photo?: Photo) {
  if (photo?.kind !== 'native' && photo?.kind !== 'large') return false
  const surface = surfaces.get(photo)
  return !!surface?.ready && !surface.visible && surface.node.complete && surface.node.naturalWidth > 0
}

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

async function decode(surface: Surface) {
  const { node } = surface
  try {
    await node.decode()
  } catch {
    // Retry an interrupted decode once, on the same bytes.
    if (!surface.warmers || (node.complete && !node.naturalWidth)) return false
    await node.decode()
  }
  surface.ready = true
  return true
}

export function prepareSurface(photo: ImagePhoto) {
  const surface = acquire(photo, false)
  surface.decoded ??= decode(surface).catch(() => false)
  return { decoded: surface.decoded, release(handoff: boolean) {
    surface.warmers--
    // A keyboard step may remove the prediction before Svelte mounts the
    // display action. Let the pending viewer claim it in this same flush.
    if (handoff) queueMicrotask(() => release(photo, surface))
    else release(photo, surface)
  } }
}
