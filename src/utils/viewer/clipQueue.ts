import { clipFrame, type ClipFrame } from './preload'
import { videoSource } from '../videoSource'
import type { Post } from '../feed/model'

type Slot = { id: string; node: HTMLVideoElement; retried?: boolean; captured?: boolean }

// Measure continuous playable time, not bytes downloaded after a gap.
// Short looping clips qualify once the whole file is buffered.
function playableSeconds(node: HTMLVideoElement) {
  if (node.readyState < 2 || node.seeking) return 0
  const ranges = node.buffered
  for (let i = 0; i < ranges.length; i++) {
    const end = ranges.end(i)
    const start = ranges.start(i)
    if (start <= node.currentTime && node.currentTime <= end) {
      if (start < 0.05 && end >= node.duration - 0.05) return Infinity
      return (end - node.currentTime) / node.playbackRate
    }
  }
  return 0
}

export type PlaybackBudget = 'blocked' | 'limited' | 'healthy'

export function watchPlayback(node: HTMLVideoElement, set: (level: PlaybackBudget, spare: boolean) => void) {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let waiting = false
  const update = () => {
    const seconds = waiting ? 0 : playableSeconds(node)
    set(seconds < 0.5 ? 'blocked' : seconds < 2 ? 'limited' : 'healthy', seconds >= 6)
  }
  node.addEventListener('waiting', () => { waiting = true; update() }, options)
  node.addEventListener('playing', () => { waiting = false; update() }, options)
  for (const event of ['loadeddata', 'progress', 'timeupdate', 'seeked', 'ratechange'])
    node.addEventListener(event, update, options)
  update()
  return () => controller.abort()
}

function createSlot(id: string, src: string, preload: 'metadata' | 'auto'): Slot {
  const node = document.createElement('video')
  node.muted = node.playsInline = true
  node.preload = preload
  node.src = src
  node.load()
  return { id, node }
}

function release(slot?: Slot) {
  if (!slot) return
  slot.node.removeAttribute('src')
  slot.node.load()
}

// Detached nodes never play. A prediction can advance from metadata to
// neighbour to foreground without assigning its URL a second time.
export function createClipQueue(show: (frame?: ClipFrame) => void, ready: (id?: string) => void) {
  let near: Slot | undefined
  let far: Slot | undefined
  let stop: (() => void) | undefined
  function clear() {
    stop?.()
    stop = undefined
    release(near)
    release(far)
    near = far = undefined
    show()
    ready()
  }

  function sync(next?: Post, extra?: Post, budget?: PlaybackBudget | 'pending' | 'swipe', spare = false) {
    const src = next?.embedUrl && videoSource(next.embedUrl)
    if (!src || !next) {
      // An uncommitted drag over a poster cannot take a player.
      if (budget !== 'swipe') clear()
      return
    }
    stop?.()
    stop = undefined
    const id = next.id
    // Dragging is provisional. Borrow the distant slot for the previous
    // prediction until the gesture commits or returns to its original side.
    const preserve = budget === 'swipe' && near && near.id !== id && !near.node.error && far?.id !== id
    if (near?.id !== id) {
      if (preserve) {
        release(far)
        far = near
        near = undefined
      } else {
        release(near)
        near = far?.id === id && !far.node.error ? far : undefined
        if (near) {
          far = undefined
          near.captured = false
        }
      }
      show()
      ready()
    }
    // A fast second swipe may arrive before the promoted player has a
    // first frame. Keep its existing neighbour without starting new work.
    if (budget === 'pending' && !near) return clear()
    const healthy = budget === 'healthy' || budget === 'swipe'
    const second = healthy && extra?.embedUrl && videoSource(extra.embedUrl)
    if (far && !preserve && (far.id !== extra?.id || !second)) {
      release(far)
      far = undefined
    }
    if (budget === 'blocked') {
      if (near && near.node.readyState < 2) {
        release(near)
        near = undefined
      } else if (near) near.node.preload = 'metadata'
      return
    }

    // Eligibility already accounts for playback pressure. A dwell timer
    // here would leave a fast swipe with no request to take over.
    const preload = budget === 'limited' ? 'metadata' : 'auto'
    near ??= createSlot(id, src, preload)
    const slot = near
    const node = slot.node
    if (node.preload !== preload) node.preload = preload
    const predict = () => {
      if (extra && second && !far && !node.error) far = createSlot(extra.id, second, 'metadata')
    }
    const advance = () => {
      if (budget === 'swipe' || playableSeconds(node) >= 3) predict()
    }
    // Give the nearer request a head start. With ample playback in
    // reserve a slow response must not block the next quick swipe.
    const lead = spare && second && !far ? setTimeout(predict, 100) : undefined
    const loaded = () => {
      if (!slot.captured) {
        const frame = clipFrame(id, node)
        if (frame) {
          slot.captured = true
          show(frame)
        }
        ready(id)
      }
      advance()
    }
    let retry: ReturnType<typeof setTimeout> | undefined
    const failed = () => {
      if (slot.retried || retry || budget === 'limited') return
      retry = setTimeout(() => {
        slot.retried = true
        node.load()
      }, 350)
    }
    node.addEventListener('error', failed)
    node.addEventListener('loadeddata', loaded)
    node.addEventListener('progress', advance)
    stop = () => {
      clearTimeout(lead)
      clearTimeout(retry)
      node.removeEventListener('error', failed)
      node.removeEventListener('loadeddata', loaded)
      node.removeEventListener('progress', advance)
    }
    if (node.error) failed()
    else if (node.readyState >= 2) loaded()
    else if (budget === 'swipe') advance()
  }

  function take(id: string, requireMetadata: boolean) {
    if (!near || near.id !== id || near.node.error) return
    // Keep the sound-authorized player when neither clip has loaded yet.
    if (requireMetadata && near.node.readyState < 1) return
    stop?.()
    const node = near.node
    near = undefined
    return node
  }
  return { sync, take, clear }
}
