import { clipFrame, type ClipFrame } from './preload'
import { videoSource } from '../videoSource'
import type { Post } from '../feed/model'

type Slot = { id: string; src: string; node: HTMLVideoElement; retried?: boolean; frame?: ClipFrame }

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

export type PlaybackBudget = 'blocked' | 'limited' | 'unmeasured' | 'healthy'

export function watchPlayback(node: HTMLVideoElement, set: (level: PlaybackBudget, spare: boolean) => void) {
  const controller = new AbortController()
  const options = { signal: controller.signal }
  let waiting = false
  let position = node.currentTime
  let advancing = false
  const update = (event?: Event) => {
    if (waiting || node.seeking || node.paused || event?.type === 'seeked') {
      advancing = false
      position = node.currentTime
    } else if (event?.type === 'timeupdate') {
      if (node.currentTime > position) advancing = true
      position = node.currentTime
    }
    // An empty TimeRanges is inconclusive. Require both advancing playback
    // and HAVE_ENOUGH_DATA, and never infer spare capacity for distant work.
    if (advancing && node.readyState === 4 && !node.buffered.length) return set('unmeasured', false)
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
  return { id, src, node }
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
  let borrowed = false
  let stop: (() => void) | undefined
  function clear() {
    stop?.()
    stop = undefined
    release(near)
    release(far)
    near = far = undefined
    borrowed = false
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
    // The two slots exchange roles without changing their sources. While
    // the finger is down, the borrowed slot wins over a distant prediction.
    if (near?.id !== id || near.src !== src) {
      const previous = near
      const swap = far?.id === id && far.src === src && !far.node.error
      near = swap ? far : undefined
      if (!swap) release(far)
      borrowed = budget === 'swipe' && !!previous && previous.id !== id && !previous.node.error
      far = borrowed ? previous : undefined
      if (!borrowed) release(previous)
      show(near?.frame)
      ready()
    }
    if (budget !== 'swipe') borrowed = false
    // A fast second swipe may arrive before the promoted player has a
    // first frame. Keep its existing neighbour without starting new work.
    if (budget === 'pending' && !near) return clear()
    const healthy = budget === 'healthy' || budget === 'swipe'
    const second = healthy && extra?.embedUrl && videoSource(extra.embedUrl)
    if (far && !borrowed && (far.id !== extra?.id || far.src !== second || !second)) {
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
    let active = true
    const predict = () => {
      if (active && extra && second && !far && !node.error) far = createSlot(extra.id, second, 'metadata')
    }
    const advance = () => {
      if (budget === 'swipe' || playableSeconds(node) >= 3) predict()
    }
    // Give the nearer request a head start. With ample playback in
    // reserve a slow response must not block the next quick swipe.
    const lead = spare && second && !far ? setTimeout(predict, 100) : undefined
    const loaded = () => {
      if (!active || node.error) return
      slot.frame ??= clipFrame(id, node)
      if (slot.frame) show(slot.frame)
      ready(id)
      advance()
    }
    let retry: ReturnType<typeof setTimeout> | undefined
    const failed = () => {
      if (!active || slot.retried || retry || budget === 'limited') return
      retry = setTimeout(() => {
        if (!active) return
        slot.frame = undefined
        slot.retried = true
        node.load()
      }, 350)
    }
    node.addEventListener('error', failed)
    node.addEventListener('loadeddata', loaded)
    node.addEventListener('progress', advance)
    stop = () => {
      active = false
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
    // Release can precede the reactive update for the final drag direction.
    const slot = near?.id === id ? near : far?.id === id ? far : undefined
    if (!slot || slot.node.error || (requireMetadata && slot.node.readyState < 1)) return
    stop?.()
    stop = undefined
    if (slot === near) near = undefined
    else {
      far = undefined
      if (slot.frame) show(slot.frame)
    }
    borrowed = false
    return slot.node
  }
  return { sync, take, clear }
}
