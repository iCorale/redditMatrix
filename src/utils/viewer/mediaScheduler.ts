import type { Post } from '../feed/model'
import { createClipQueue, watchPlayback, type PlaybackBudget } from './clipQueue'
import { videoSource } from '../videoSource'
import { galleryPreloader, networkConnection, prepareNeighbor, savingData, type ClipFrame } from './preload'
import type { MediaWindow } from './window'

type Demand = {
  window: MediaWindow
  active: boolean
  photoAvailable: boolean
  ready: boolean
  failed: boolean
  player?: HTMLVideoElement
  iframe: boolean
  sound: boolean
  dragging: boolean
  swipe?: Post
  settled: boolean
}

type Prediction = Parameters<ReturnType<typeof createClipQueue>['sync']>

// One scheduler owns predictions for the lifetime of an open viewer. Visible
// images and the foreground player remain independently owned by the UI.
export function createMediaScheduler(show: (frame?: ClipFrame) => void) {
  const gallery = galleryPreloader()
  let latest: Demand | undefined
  let current: Demand | undefined
  let prediction: Prediction | undefined
  let neighbor: Post | undefined
  let releasePhoto: (() => void) | undefined
  let stopWatching: (() => void) | undefined
  let buffer: PlaybackBudget | undefined
  let spare = false
  let photoId: string | undefined
  let clipId: string | undefined
  let idle = false

  function updateIdle() {
    const next = current?.window.ahead
    const available = !!current?.ready && current.settled && !current.failed &&
      buffer !== 'blocked' && buffer !== 'limited' && (!next || next.id === photoId || next.id === clipId)
    if (idle === available) return
    idle = available
    gallery.setIdle(idle)
  }
  const clips = createClipQueue(show, id => { clipId = id; updateIdle() })

  function prepare(item?: Post) {
    if (neighbor === item) return
    const previous = releasePhoto
    neighbor = item
    photoId = undefined
    releasePhoto = prepareNeighbor(item, {
      measure: gallery.measure,
      ready(id) {
        if (item !== neighbor) return
        photoId = id
        updateIdle()
      }
    })
    previous?.()
  }

  function predict(...request: Prediction) {
    const previous = prediction
    if (previous && previous.length === request.length && request.every((value, i) => value === previous[i])) return
    prediction = request
    clips.sync(...request)
  }

  function schedule() {
    if (!current) return
    // Playback may recover before the browser delivers connection.change.
    if (savingData()) return suspend()
    const { window, ready, failed, swipe, dragging, sound, iframe } = current
    const { ahead, distant, travel, catalog, index } = window
    const pending = window.current?.embedUrl && !iframe && !ready && !failed
    const available = !!window.current?.embedUrl || current.photoAvailable
    const eligible = available && !failed && buffer !== 'blocked'
    prepare(eligible ? ahead : undefined)
    const crossing = dragging && !swipe && prediction?.[2] === 'swipe'
    if (swipe?.embedUrl && videoSource(swipe.embedUrl)) {
      predict(swipe, swipe === ahead && buffer === 'healthy' ? distant : undefined, 'swipe')
    } else if (!crossing) {
      // An explicit photo target ends the video override. Only preserve it
      // while passing through the 32px threshold with no target.
      if (pending && !swipe) predict(ahead, undefined, 'pending')
      else if (!available || failed) predict()
      else predict(ahead, !sound || spare ? distant : undefined, buffer, spare)
    }
    if (failed || buffer === 'blocked') gallery.clear()
    else gallery.sync(catalog, index, travel.images, eligible, buffer === 'limited' ? undefined : distant, travel.intent)
    updateIdle()
  }

  function suspend() {
    current = undefined
    stopWatching?.()
    stopWatching = undefined
    prediction = undefined
    prepare()
    clips.clear()
    gallery.clear()
  }

  const connection = networkConnection()
  function refresh() {
    if (latest) sync(latest)
  }
  connection?.addEventListener?.('change', refresh)

  function clear() {
    connection?.removeEventListener?.('change', refresh)
    latest = undefined
    suspend()
  }

  function sync(input: Demand) {
    latest = input.active ? input : undefined
    if (!input.active || savingData()) {
      if (current) suspend()
      return
    }
    const changed = !current || current.player !== input.player ||
      current.window.current !== input.window.current || current.iframe !== input.iframe
    current = input
    if (changed) {
      stopWatching?.()
      stopWatching = undefined
      buffer = input.window.current?.embedUrl && !input.iframe ? 'blocked' : undefined
      spare = false
      if (input.player) {
        // watchPlayback delivers the initial measurement synchronously.
        let initial = true
        stopWatching = watchPlayback(input.player, (level, ample) => {
          if (level === buffer && spare === ample) return
          buffer = level
          spare = ample
          if (!initial) schedule()
        })
        initial = false
      }
    }
    schedule()
  }

  function take(id: string, requireMetadata: boolean) {
    prediction = undefined
    return clips.take(id, requireMetadata)
  }

  return { sync, take, clear }
}
