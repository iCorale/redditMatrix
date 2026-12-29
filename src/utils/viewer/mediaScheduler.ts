import type { Post } from '../feed/model'
import { createClipQueue, watchPlayback, type PlaybackBudget, type ClipCounts } from './clipQueue'
import { getRedgifsMedia } from '../api'
import { clipLookup, clipSource } from './clipSource'
import { galleryPreloader, prepareNeighbor, type ClipFrame } from './preload'
import type { MediaWindow } from './window'
import type { Playback } from './playback'

type Demand = {
  window: MediaWindow
  active: boolean
  photoAvailable: boolean
  // Allows observing the foreground buffer before the first frame is visible.
  decoded: boolean
  failed: boolean
  player?: HTMLVideoElement
  playback?: Playback
  unplayable: boolean
  sound: boolean
  dragging: boolean
  swipe?: Post
  settled: boolean
}

const LOOKUP_LIMIT = 3

type Prediction = Parameters<ReturnType<typeof createClipQueue>['sync']>

// One scheduler owns predictions for the lifetime of an open viewer. Visible
// images and the foreground player remain independently owned by the UI.
export function createMediaScheduler(show: (frame?: ClipFrame) => void, resolved?: () => void, resources?: ClipCounts) {
  const gallery = galleryPreloader()
  // One lookup per file and activation. A failure waits for the post to
  // become current, where the lightbox asks again. A few run at once so a
  // new nearest post never queues behind a long forecast.
  let requested = new Set<string>()
  let queued: Post[] = []
  let running = 0

  function lookup(items: Post[]) {
    queued = [...items]
    const asked = requested
    while (running < LOOKUP_LIMIT && queued.length) {
      const slug = clipLookup(queued.shift())
      if (!slug || asked.has(slug)) continue
      asked.add(slug)
      running++
      void getRedgifsMedia(slug).then(media => {
        if (asked !== requested) return
        running--
        if (media && media.video) resolved?.()
        lookup(queued)
      })
    }
  }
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
    const available = !!current?.decoded && current.settled && !current.failed &&
      (buffer === undefined || buffer === 'healthy') && (!next || next.id === photoId || next.id === clipId)
    if (idle === available) return
    idle = available
    gallery.setIdle(idle)
  }
  const clips = createClipQueue(show, id => { clipId = id; updateIdle() }, resources)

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
    const { window, decoded, failed, swipe, dragging, sound, unplayable } = current
    const { ahead, videos, photos, travel, catalog, index } = window
    const [first, second] = videos
    const pending = window.current?.embedUrl && !unplayable && !decoded && !failed
    const available = !!window.current?.embedUrl || current.photoAvailable
    const restricted = buffer === 'blocked' || buffer === 'hold'
    const eligible = available && !failed && !restricted
    // The small next cover need not wait for this video's first frame.
    prepare(eligible || (pending && ahead?.embedUrl) ? ahead : undefined)
    if (!failed) lookup(window.lookups)
    const rapidPosts = travel.rapid && travel.intent === 'posts'
    const crossing = dragging && !swipe && prediction?.[2] === 'swipe'
    const preview = clipSource(swipe)
    const room = spare || (buffer === undefined && decoded && !unplayable)
    const expand = eligible && room && travel.intent !== 'images'
    const budget = buffer ?? 'healthy'
    const replenish = !!pending && rapidPosts && first === ahead && !!first
    if (preview && swipe === first && replenish) {
      predict(first, second, 'swipe')
    } else if (preview && swipe === first && (pending || !available) && clips.matchesNear(first)) {
      predict(first, second, 'pending')
    } else if (preview) {
      predict(swipe, swipe === first && budget === 'healthy' ? second : undefined, 'swipe', room, rapidPosts)
    } else if (!crossing) {
      // A new foreground image can still be decoding while the next video
      // is already buffered. Preserve matching work through that transition.
      if ((pending || !available) && (!swipe || swipe === ahead) && !failed)
        predict(first, second, 'pending', false, replenish)
      else if (failed || !available) predict()
      else if (budget === 'hold') predict(first, second, 'hold')
      else if (first !== ahead && budget !== 'healthy') predict(first, undefined, 'blocked')
      else predict(first, !sound || room ? second : undefined, budget, room, rapidPosts)
    }
    if (!crossing) {
      const keep = pending || !available || expand || budget === 'hold'
      clips.plan(keep && !failed && (!preview || swipe === first) ? videos : [], expand)
    }
    if (failed || restricted) gallery.clear()
    else {
      const extra = budget === 'healthy' ? photos.filter(item => item !== ahead) : []
      gallery.sync(catalog, index, travel.images, eligible, extra, travel.intent, travel.rapid)
    }
    updateIdle()
  }

  function clear() {
    requested = new Set()
    queued = []
    running = 0
    current = undefined
    stopWatching?.()
    stopWatching = undefined
    prediction = undefined
    prepare()
    clips.clear()
    gallery.clear()
  }

  function sync(input: Demand) {
    if (!input.active) {
      if (current) clear()
      return
    }
    const changed = !current || current.player !== input.player || current.playback !== input.playback ||
      current.window.current !== input.window.current || current.unplayable !== input.unplayable
    current = input
    if (changed) {
      stopWatching?.()
      stopWatching = undefined
      buffer = input.window.current?.embedUrl && !input.unplayable ? 'blocked' : undefined
      spare = false
      if (input.player) {
        // watchPlayback delivers the initial measurement synchronously.
        let initial = true
        stopWatching = watchPlayback(input.player, (level, ample) => {
          if (level === buffer && spare === ample) return
          buffer = level
          spare = ample
          if (!initial) schedule()
        }, input.playback)
        initial = false
      }
    }
    schedule()
  }

  function take(id: string, requireMetadata: boolean, src: string | null) {
    prediction = undefined
    return clips.take(id, requireMetadata, src)
  }

  return { sync, take, clear, nextVideo: clips.nextVideo }
}
