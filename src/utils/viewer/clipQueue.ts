import { clipFrame, type ClipFrame } from './preload'
import { observeMedia, playableSeconds, type Playback } from './playback'
import { clipSource } from './clipSource'
import type { Post } from '../feed/model'

type Slot = { id: string; src: string; node: HTMLVideoElement; retried?: boolean; soughtStart?: boolean; frame?: ClipFrame }
// The node keeps loading. These values describe only the instant take() succeeded.
export type ClipTransfer = Pick<Slot, 'node' | 'src'> & {
  origin: 'preload'
  readonly readyStateAtTake: number
  readonly prepared: boolean
}
export type VideoSelection = ClipTransfer | { node: HTMLVideoElement; origin: 'current' } |
  { node: HTMLVideoElement; origin: 'authorized'; resumeAt?: number }

export type PlaybackBudget = 'blocked' | 'hold' | 'limited' | 'unmeasured' | 'healthy'

export function watchPlayback(node: HTMLVideoElement, set: (level: PlaybackBudget, spare: boolean) => void,
  playback?: Playback) {
  const controller = new AbortController()
  const media = playback ?? observeMedia(node, controller.signal)
  let holding = media.blocked || media.seeking
  function update(event?: string) {
    // Loop wraparound also fires seeking. Preserve the current queue until
    // the new position is known unless there is real playback pressure.
    if (event && !holding && media.seeking && !media.blocked && event !== 'emptied') return
    const buffer = media.buffer
    // A restored clip can already be fully local when loadeddata reaches
    // the scheduler, before playing clears the initial wait. Keep matching
    // work without authorizing new downloads. Never re-enter on a later stall.
    if (holding) {
      if (event !== 'emptied' && (media.seeking || (media.blocked && event !== 'waiting')) &&
        node.loop && node.readyState === 4 && buffer?.loop) return set('hold', false)
      holding = false
    }
    // With unknown ranges we can prepare the nearest clip after actual
    // progress, but never infer spare capacity for more distant requests.
    if (!media.blocked && media.moving && node.readyState === 4 && !buffer) return set('unmeasured', false)
    const seconds = media.blocked || media.seeking ? 0 : playableSeconds(node, buffer)
    set(seconds < 0.5 ? 'blocked' : seconds < 2 ? 'limited' : 'healthy', seconds >= 6)
  }
  media.subscribe(update, controller.signal)
  update()
  return () => controller.abort()
}

// Optional counts only. Predictions never retain a visit or call the UI.
export type ClipCounts = { created: number; taken: number; ready: number; unused: number }

// Detached nodes never play. A prediction can advance from metadata to
// neighbour to foreground without assigning its URL a second time.
export function createClipQueue(show: (frame?: ClipFrame) => void, ready: (id?: string) => void, resources?: ClipCounts) {
  function createSlot(id: string, src: string, preload: 'metadata' | 'auto'): Slot {
    const node = document.createElement('video')
    node.muted = node.playsInline = true
    node.preload = preload
    node.src = src
    if (resources) resources.created++
    node.load()
    return { id, src, node }
  }

  function release(slot?: Slot) {
    if (!slot) return
    if (resources) resources.unused++
    slot.node.removeAttribute('src')
    slot.node.load()
  }

  let near: Slot | undefined
  let far: Slot | undefined
  // Only the two closest predictions capture frames or upgrade to auto.
  // A farther metadata request can move up without a second load().
  const reserve = new Map<string, Slot>()
  let tail: Post[] = []
  function fill() {
    if (!near || !far || borrowed || near.node.error || far.node.error) return
    for (const item of tail) {
      if (reserve.has(item.id) || near.id === item.id || far.id === item.id) continue
      const src = clipSource(item)
      if (src) reserve.set(item.id, createSlot(item.id, src, 'metadata'))
    }
  }
  function plan(videos: Post[], expand: boolean) {
    tail = expand ? videos.slice(2, 4) : []
    for (const [id, slot] of reserve) {
      if (videos.some(item => item.id === id && clipSource(item) === slot.src)) continue
      release(slot)
      reserve.delete(id)
    }
    fill()
  }
  function claim(id: string, src: string) {
    const slot = reserve.get(id)
    if (!slot) return
    reserve.delete(id)
    if (slot.src === src && !slot.node.error) return slot
    release(slot)
  }
  let borrowed = false
  let stop: (() => void) | undefined
  function clear() {
    stop?.()
    stop = undefined
    plan([], false)
    release(near)
    release(far)
    near = far = undefined
    borrowed = false
    show()
    ready()
  }

  function sync(next?: Post, extra?: Post, budget?: PlaybackBudget | 'pending' | 'swipe', spare = false, rapid = false) {
    const src = clipSource(next)
    if (!src || !next) {
      // An uncommitted drag over a poster cannot take a player.
      if (budget !== 'swipe') clear()
      return
    }
    stop?.()
    stop = undefined
    tail = []
    const id = next.id
    // The two slots exchange roles without changing their sources. While
    // the finger is down, the borrowed slot wins over a distant prediction.
    if (near?.id !== id || near.src !== src) {
      const previous = near
      const swap = far?.id === id && far.src === src && !far.node.error
      near = swap ? far : claim(id, src)
      if (!swap) release(far)
      borrowed = budget === 'swipe' && !!previous && previous.id !== id && !previous.node.error
      far = borrowed ? previous : undefined
      if (!borrowed) release(previous)
      show(near?.frame)
      ready()
    }
    if (budget !== 'swipe') borrowed = false
    // A fast second swipe may arrive before the promoted player has a
    // first frame. After repeated fast moves only, refill up to two
    // metadata slots so the requests do not start at the next release.
    if (budget === 'pending' && !near && !rapid) return clear()
    const keepSecond = budget === 'healthy' || budget === 'swipe' || budget === 'pending' || budget === 'hold'
    const second = keepSecond && clipSource(extra)
    if (far && !borrowed && (far.id !== extra?.id || far.src !== second || !second)) {
      release(far)
      far = undefined
    }
    if (extra && second && !far) far = claim(extra.id, second)
    if (budget === 'hold') return
    if (budget === 'blocked') {
      if (near && near.node.readyState < 2) {
        release(near)
        near = undefined
      } else if (near) near.node.preload = 'metadata'
      return
    }

    // Eligibility already accounts for playback pressure. A dwell timer
    // here would leave a fast swipe with no request to take over.
    const preload = budget === 'limited' || (budget === 'pending' && rapid && !near) ? 'metadata' : 'auto'
    near ??= createSlot(id, src, preload)
    const slot = near
    const node = slot.node
    if (node.preload !== preload) node.preload = preload
    let active = true
    let distant: HTMLVideoElement | undefined
    // Only the second prediction can borrow extra bandwidth. Lower
    // the hint again after its opening segment. The browser controls bytes.
    const adjustDistant = () => {
      if (!active || !distant) return
      const warm = spare && !node.error && playableSeconds(node) >= 3 &&
        !distant.error && playableSeconds(distant) < 3
      const hint = warm ? 'auto' : 'metadata'
      if (distant.preload !== hint) distant.preload = hint
    }
    const predict = () => {
      if (!active || !extra || !second || borrowed || node.error) return
      if (budget === 'pending' && !rapid) return
      far ??= createSlot(extra.id, second, 'metadata')
      fill()
      if (!distant) {
        distant = far.node
        distant.addEventListener('loadeddata', adjustDistant)
        distant.addEventListener('progress', adjustDistant)
      }
      adjustDistant()
    }
    const advance = () => {
      if (far || budget === 'swipe' || playableSeconds(node) >= 3) predict()
    }
    // Give the nearer request a head start. With ample playback in
    // reserve a slow response must not block the next quick swipe.
    if (rapid && (spare || budget === 'pending')) predict()
    const lead = spare && second && !far ? setTimeout(predict, 100) : undefined
    let reported = false
    const observe = () => {
      if (!active || node.error) return
      // If auto stopped at metadata, request the seekable opening frame
      // once. Never play a detached node or reset an in-flight download.
      if (spare && !slot.soughtStart && node.readyState === 1 && node.networkState === 1 &&
        !node.seeking && !node.buffered.length && node.seekable.length && node.seekable.start(0) === 0) {
        slot.soughtStart = true
        try { node.currentTime = 0 } catch { /* The player can still start on promotion. */ }
      }
      // Some engines expose a usable frame on progress or canplay before
      // the detached element delivers loadeddata.
      if (node.readyState >= 2 && !slot.frame) {
        slot.frame = clipFrame(id, node)
        if (slot.frame) show(slot.frame)
      }
      if (node.readyState >= 2 && !reported) {
        reported = true
        ready(id)
      }
      advance()
    }
    let retry: ReturnType<typeof setTimeout> | undefined
    const failed = () => {
      if (!active) return
      adjustDistant()
      if (slot.retried || retry || budget === 'limited') return
      retry = setTimeout(() => {
        if (!active) return
        reported = false
        slot.frame = undefined
        slot.retried = true
        node.load()
      }, 350)
    }
    node.addEventListener('error', failed)
    const events = ['loadeddata', 'canplay', 'progress', 'suspend']
    for (const event of events) node.addEventListener(event, observe)
    stop = () => {
      active = false
      clearTimeout(lead)
      clearTimeout(retry)
      node.removeEventListener('error', failed)
      for (const event of events) node.removeEventListener(event, observe)
      distant?.removeEventListener('loadeddata', adjustDistant)
      distant?.removeEventListener('progress', adjustDistant)
    }
    if (node.error) failed()
    else observe()
  }

  function take(id: string, requireMetadata: boolean, src: string | null): ClipTransfer | undefined {
    // Release can precede the reactive update for the final drag direction.
    const slot = near?.id === id ? near : far?.id === id ? far : undefined
    if (!src || !slot || slot.src !== src || slot.node.src !== src || slot.node.error) return
    const readyStateAtTake = slot.node.readyState
    if (requireMetadata && readyStateAtTake < 1) return
    const prepared = readyStateAtTake >= 2
    stop?.()
    stop = undefined
    if (slot === near) near = undefined
    else {
      far = undefined
      if (slot.frame) show(slot.frame)
    }
    borrowed = false
    if (resources) {
      resources.taken++
      if (prepared) resources.ready++
    }
    return { origin: 'preload', node: slot.node, src, readyStateAtTake, prepared }
  }
  function matchesNear(item: Post) {
    return near?.id === item.id && !near.node.error && near.src === clipSource(item)
  }
  return { sync, plan, matchesNear, take, clear, nextVideo: () => near?.node }
}
