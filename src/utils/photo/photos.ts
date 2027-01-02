import { createPhotoCache, releaseResult, type Entry, type Photo, type LargePhoto, type PhotoTrace } from './cache'
import { createPhotoScheduler, decodeQueue, priority } from './scheduler'
import { readFile } from './file'
import { createTransferPace } from './pace'
import { readable } from 'svelte/store'
import { preparedSurface, prepareSurface } from './surface'
import { dropSource } from '../actions'
import { checkAbort, loadBrowserImage, makeOverview, resizedJpeg, type BrowserPhoto } from './browser'
import { decodeJpeg, decodePng, type createJpegViewport, type RegionTimes } from './decode'
import { fitsOnCard, overviewDenominator, overviewSize, PHOTO_PRIORITY } from './grid'
import { containsCrop, type ViewportRegion } from './viewport'

export type { LargePhoto, Photo } from './cache'

const touchDevice = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
  (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches)

// A 14000 × 13000 RGBA surface alone would require 694 MiB. Keep the
// regional decoder and defer native detail until zoom needs more pixels.
export function restrictFullDecode(width: number, height: number) {
  return touchDevice && width * height > 32_000_000
}

const CACHE_BYTES = (touchDevice ? 24 : 64) * 1024 * 1024
const cache = createPhotoCache(CACHE_BYTES)
const { entries, recentEntry } = cache
export const clearIdlePhotos = cache.clearIdlePhotos
let leaving = false
const schedulePump = createPhotoScheduler(cache, prepare, touchDevice ? 2 : 3, Math.floor(CACHE_BYTES / 3), () => !leaving)

// WebKit cancels fetches before pagehide, while the document is still visible.
// It resumes animation frames if navigation is cancelled (e.g. a 204 response).
if (typeof window !== 'undefined') {
  function resume() {
    if (!leaving) return
    leaving = false
    schedulePump()
  }
  window.addEventListener('beforeunload', () => {
    leaving = true
    requestAnimationFrame(resume)
  }, { passive: true })
  window.addEventListener('pagehide', () => { leaving = true })
  window.addEventListener('pageshow', resume)
}

// A soft budget for live grid surfaces. Visible cards always take precedence.
export const ACTIVE_PIXELS = (touchDevice ? 24 : 48) * 1024 * 1024

export function photoPixels(url: string) {
  return entries.get(url)?.pixels
}

export function photoPrepared(url: string) {
  return preparedSurface(entries.get(url)?.result)
}

/** A copy of the latest transfer's stage times, for measurement. */
export function photoTrace(url: string) {
  const entry = entries.get(url)
  if (!entry) return
  const ready = !!entry.result && entry.result.kind !== 'error'
  const host = /^https?:\/\/[^/]*\b(?:redd\.it|reddit\.com)\//i.test(url) ? 'reddit'
    : /^https?:\/\/[^/]*\bimgur\.com\//i.test(url) ? 'imgur' : 'other'
  return { ...entry.trace, host, active: !!(entry.fileAbort || entry.task || entry.cached), ready }
}

const scheduleOverview = decodeQueue(2)
const scheduleBrowser = decodeQueue(1, entry => {
  const level = priority(entry)
  // A fast-moving viewport can pass a card before it finishes. Favor the
  // predicted screen only for local bytes. Network priority stays unchanged.
  if (entry.cached && Math.floor(level) === PHOTO_PRIORITY.predicted) return PHOTO_PRIORITY.visible + 0.5
  return level
})

// When a host forbids reading its bytes, the first draw of a huge native
// image can block the main thread for an entire scroll gesture in WebKit.
// Delay that one operation while scrolling. Worker previews are unaffected.
let drawAfter = 0
export function noteGridMotion() {
  drawAfter = performance.now() + 100
}

async function waitForGridRest(entry: Entry, signal: AbortSignal) {
  while (priority(entry) < PHOTO_PRIORITY.landing) {
    const delay = drawAfter - performance.now()
    if (delay <= 0) return
    await new Promise(resolve => void setTimeout(resolve, Math.ceil(delay)))
    checkAbort(signal)
  }
}

// Release the native image before generating the next overview. The cache
// holds a small canvas and, when available, the compressed original.
function browserPhoto(entry: Entry, signal: AbortSignal, file?: Blob): Promise<Photo> {
  return scheduleBrowser(entry, signal, async (): Promise<Photo> => {
    checkAbort(signal)
    const info = entry.cached?.info
    if (file && entry.cached?.progressiveJpeg && info?.width && info.height && (info.orientation ?? 1) === 1) {
      // A screen-sized overview can cover modest zooms without a native decode.
      const limited = restrictFullDecode(info.width, info.height)
      const target = limited ? undefined : entry.targetWidth
      const overview = await resizedJpeg(file, info.width, info.height, target, signal)
      checkAbort(signal)
      if (overview) {
        entry.original = file
        entry.pixels = overview.width * overview.height
        entry.bytes = entry.pixels * 4
        return { kind: 'browser', src: entry.url, original: entry.url, width: info.width, height: info.height, overview }
      }
    }
    let src = file ? URL.createObjectURL(file) : entry.url
    let image: HTMLImageElement | undefined
    let overviewOnly = false
    try {
      try {
        image = await loadBrowserImage(src, signal)
      } catch (error) {
        checkAbort(signal)
        if (!file) throw error
        URL.revokeObjectURL(src)
        src = entry.url
        image = await loadBrowserImage(src, signal)
      }
      checkAbort(signal)
      const width = image.naturalWidth, height = image.naturalHeight
      entry.bytes = src === entry.url ? 0 : (file?.size ?? 0)
      entry.pixels = width * height
      if (fitsOnCard(width, height)) {
        entry.idleBytes = entry.bytes
        entry.bytes += width * height * 4
        return { kind: 'native', src }
      }

      const limited = restrictFullDecode(width, height)
      if (width * height > 32_000_000) await waitForGridRest(entry, signal)
      checkAbort(signal)
      const overview = makeOverview(image, limited ? undefined : entry.targetWidth)
      if (!overview) {
        if (limited) throw Error('图片过大，无法生成概览')
        entry.bytes += width * height * 4
        return { kind: 'native', src }
      }
      overviewOnly = true
      if (src !== entry.url) entry.original = file
      entry.pixels = overview.width * overview.height
      entry.bytes = entry.pixels * 4
      return { kind: 'browser', src: entry.url, original: entry.url, width, height, overview }
    } catch (error) {
      if (src.startsWith('blob:')) URL.revokeObjectURL(src)
      throw error
    } finally {
      if (image) dropSource(image)
      // Keep compressed bytes for retries, without pinning the URL of a
      // possibly full-size browser decode after its overview has been drawn.
      if (overviewOnly && src !== entry.url) URL.revokeObjectURL(src)
    }
  })
}

export async function loadDetailImage(photo: LargePhoto | BrowserPhoto, signal: AbortSignal) {
  checkAbort(signal)
  if (restrictFullDecode(photo.width, photo.height)) clearIdlePhotos()
  // A live overview can still own the complete original. Use those bytes
  // first, including offline, without waiting for a second HTTP request.
  const entry = entries.get(photo.original)
  const file = entry?.result === photo && entry.original
  if (file) {
    const src = URL.createObjectURL(file)
    const release = () => URL.revokeObjectURL(src)
    signal.addEventListener('abort', release, { once: true })
    try {
      return await loadBrowserImage(src, signal)
    } catch {
      checkAbort(signal)
      signal.removeEventListener('abort', release)
      release()
    }
  }
  return loadBrowserImage(photo.original, signal)
}

// The file stays with the same entry when a prefetch becomes a visible card.
async function prepare(entry: Entry, signal: AbortSignal): Promise<Photo> {
  if (!/^https?:\/\//i.test(entry.url)) throw Error('图片链接无效')
  const source = entry.cached
  const trace = entry.trace
  const browser = (reason: NonNullable<PhotoTrace['reason']>, file?: Blob) => {
    if (trace) Object.assign(trace, { path: 'browser', reason })
    return browserPhoto(entry, signal, file)
  }
  if (entry.browserOnly || !source) return browser('read')
  const { file, info } = source
  const width = info.width ?? 0
  const height = info.height ?? 0
  if (!(width > 0 && height > 0)) throw Error('无法确认这张图片的尺寸')
  if (fitsOnCard(width, height)) {
    entry.pixels = width * height
    entry.idleBytes = file.size
    entry.bytes = file.size + width * height * 4
    return { kind: 'native', src: URL.createObjectURL(file) }
  }
  // On desktop, even a single 96 MP RGBA decode exceeds 360 MiB.
  const limited = restrictFullDecode(width, height) || width * height > 96_000_000
  const png = info.type === 'png' && limited
  const jpeg = info.type === 'jpg' && (limited || !source.progressiveJpeg)
  if (!png && !jpeg) return browser('format', file)
  if (typeof Worker === 'undefined') return browser('worker', file)
  const orientation = info.orientation && info.orientation <= 8 ? info.orientation : 1
  const header = { rawWidth: width, rawHeight: height, orientation }
  const targetWidth = entry.targetWidth
  let overview: Blob
  try {
    const request = { ...header, file, targetWidth }
    // Two small baseline JPEG workers can overlap. Keep memory-heavy
    // sources serialized on touch devices and for very large progressives.
    const heavy = png || source.progressiveJpeg || (touchDevice && file.size > 12 * 1024 * 1024)
    overview = await scheduleOverview(entry, signal, () => {
      if (trace) trace.started = performance.now()
      return png ? decodePng(request, signal) : decodeJpeg(request, signal, times => { if (trace) trace.work = times })
    }, heavy ? 2 : 1)
  } catch {
    checkAbort(signal)
    return browser('error', file)
  }
  checkAbort(signal)
  if (trace) trace.path = 'region'
  entry.original = file
  const denominator = png ? 1 : overviewDenominator(width, height)
  const w = Math.ceil((orientation >= 5 ? height : width) / denominator)
  const h = Math.ceil((orientation >= 5 ? width : height) / denominator)
  const size = overviewSize(w, h, targetWidth)
  entry.pixels = size.width * size.height
  entry.idleBytes = overview.size
  entry.bytes = overview.size + 4 * entry.pixels
  return { kind: 'large', format: png ? 'png' : 'jpg', ...header, original: entry.url, src: URL.createObjectURL(overview),
    width: orientation >= 5 ? height : width,
    height: orientation >= 5 ? width : height }
}

export async function paintRegion(photo: LargePhoto, region: ViewportRegion, canvas: HTMLCanvasElement,
  signal: AbortSignal, jpeg: ReturnType<typeof createJpegViewport>, trace?: RegionTimes, previous?: ViewportRegion) {
  // An interrupted recovery may leave the last coordinates on a cleared surface.
  if (!canvas.width) previous = undefined
  // Snapshot a contained 1:1 crop before resizing clears the canvas.
  // A tile crossing the old seam still needs the original file.
  if (previous && containsCrop(previous, region) && typeof createImageBitmap === 'function') {
    checkAbort(signal)
    const started = trace ? performance.now() : 0
    let crop: ImageBitmap | undefined
    try {
      crop = await createImageBitmap(canvas, region.x - previous.x, region.y - previous.y, region.width, region.height)
      checkAbort(signal)
      canvas.width = region.width
      canvas.height = region.height
      canvas.getContext('2d')!.drawImage(crop, 0, 0)
      if (trace) {
        trace.overlap = 100
        trace.draw = performance.now() - started
      }
      return
    } catch {
      checkAbort(signal)
      // Fall through to the region decoder. Resizing already erased the
      // old pixels if the snapshot succeeded but drawing it failed.
      if (crop) {
        canvas.width = canvas.height = 0
        previous = undefined
      }
    } finally {
      crop?.close()
    }
  }
  const started = trace ? performance.now() : 0
  const entry = entries.get(photo.original)
  const cached = entry?.original
  const file = cached ?? (await readFile(photo.original, signal)).file
  checkAbort(signal)
  if (entry?.result === photo) entry.original = file
  const loaded = trace ? performance.now() : 0
  if (trace) {
    trace.cached = !!cached
    trace.read = loaded - started
  }
  const strips = previous && photo.orientation === 1 ? jpeg.exposed(file, previous, region) : undefined
  const image = photo.format === 'png'
    ? await decodePng({ ...photo, file }, signal, region)
    : await jpeg.draw({ ...photo, file }, signal, strips ? { ...region, strips } : region, trace)
  const ready = trace ? performance.now() : 0
  try {
    checkAbort(signal)
    const context = canvas.getContext('2d')!
    // Do not touch the old canvas until every strip has arrived and the
    // request is still current. The canvas copies its own overlapping pixels.
    if (previous && strips && image instanceof ArrayBuffer) {
      context.drawImage(canvas, previous.x - region.x, previous.y - region.y)
      let offset = 0
      for (const { x, y, width, height } of strips) {
        const pixels = new Uint8ClampedArray(image, offset, width * height * 4)
        context.putImageData(new ImageData(pixels, width, height), x, y)
        offset += pixels.byteLength
      }
      if (trace) trace.overlap = Math.round(100 * (1 - offset / (canvas.width * canvas.height * 4)))
    } else {
      canvas.width = region.outputWidth
      canvas.height = region.outputHeight
      if (image instanceof ArrayBuffer) context.putImageData(new ImageData(new Uint8ClampedArray(image), canvas.width, canvas.height), 0, 0)
      else context.drawImage(image, 0, 0)
    }
  } finally {
    if (image instanceof ImageBitmap) image.close()
  }
  if (trace) {
    trace.worker = ready - loaded
    trace.draw = performance.now() - ready
  }
}

export function primePhoto(url: string, order = 0) {
  if (!/^https?:\/\//i.test(url)) return
  const entry = recentEntry(url)
  entry.primeOrder = order
  entry.wantPrime = !entry.cached && !entry.result && !entry.browserOnly
  schedulePump()
}

export function releasePrime(url: string) {
  const entry = entries.get(url)
  if (!entry) return
  entry.wantPrime = false
  schedulePump(entry)
}

// A grid owns one prefetch window. Overlap only changes queue order, so
// refused or evicted files wait for a new window or a real subscriber.
export function createPrimeWindow() {
  let previous: string[] = []
  return (urls: string[]) => {
    if (urls.length === previous.length && urls.every((url, i) => url === previous[i])) return
    const keep = new Set(urls)
    const existing = new Set(previous)
    for (const url of previous) if (!keep.has(url)) releasePrime(url)
    // Insert the nearest last so the idle cache drops the far files first.
    for (let i = urls.length - 1; i >= 0; i--) {
      const url = urls[i]
      if (!existing.has(url)) primePhoto(url, i)
      else if (entries.has(url)) recentEntry(url).primeOrder = i
    }
    previous = urls
  }
}

export function retryPhoto(url: string) {
  const entry = entries.get(url)
  if (entry?.result?.kind !== 'error') return
  entry.reload = true
  entry.browserOnly = false
  entry.cached = undefined
  releaseResult(entry)
  entry.listeners.forEach((_, notify) => notify(null))
  schedulePump()
}

// A fetched Blob can still fail in the <img> decoder. Retry the original
// through the browser once, and share the outcome between card and lightbox.
export function photoDisplayError(url: string, src: string) {
  const entry = entries.get(url)
  const photo = entry?.result
  if (!entry || !photo || photo.kind === 'error' || photo.src !== src) return
  // If a canvas allocation fails under memory pressure, the browser can
  // still draw the original directly in the visible card or the lightbox.
  if (photo.kind === 'browser') {
    if (restrictFullDecode(photo.width, photo.height)) {
      releaseResult(entry)
      entry.result = { kind: 'error', message: '图片过大，无法显示概览' }
      entry.listeners.forEach((_, notify) => notify(entry.result!))
      return
    }
    const nativeSrc = entry.original ? URL.createObjectURL(entry.original) : src
    entry.pixels = photo.width * photo.height
    entry.bytes = (entry.original?.size ?? 0) + entry.pixels * 4
    entry.original = undefined
    photo.overview.width = photo.overview.height = 0
    entry.result = { kind: 'native', src: nativeSrc }
    entry.listeners.forEach((_, notify) => notify(entry.result!))
    return
  }
  const directFailed = src === url || entry.browserOnly
  releaseResult(entry)
  if (directFailed) entry.result = { kind: 'error', message: '原图加载失败' }
  else entry.browserOnly = true
  entry.listeners.forEach((_, notify) => notify(entry.result ?? null))
  schedulePump()
}

// A native or worker result may only be a Blob URL. Decode the display
// surface too and retain it until the neighbour changes or takes over.
export function warmPhoto(url: string, signal: AbortSignal, level = PHOTO_PRIORITY.landing - 0.1,
  measure?: Entry['measure']) {
  return subscribeWarmPhoto(url, signal, level, measure)?.decoded
}

function subscribeWarmPhoto(url: string, signal: AbortSignal, level: number, measure?: Entry['measure']) {
  if (signal.aborted || !/^https?:\/\//i.test(url)) return
  const entry = recentEntry(url)
  if (measure) entry.measure = measure
  let ready!: (photo: Photo | null) => void
  const decoded = new Promise<boolean>(resolve => {
    let prepared: ReturnType<typeof prepareSurface> | undefined
    const finish = () => {
      signal.removeEventListener('abort', finish)
      if (entry.measure === measure) entry.measure = undefined
      if (entry.listeners.delete(ready)) entry.warmers = (entry.warmers ?? 1) - 1
      prepared?.release(priority(entry) >= PHOTO_PRIORITY.landing)
      prepared = undefined
      if (!entry.listeners.size && entry.result?.kind === 'error') releaseResult(entry)
      schedulePump(entry)
      resolve(false)
    }
    ready = (photo: Photo | null) => {
      prepared?.release(false)
      prepared = undefined
      if (!photo) return
      if (photo.kind === 'error') return finish()
      if (photo.kind === 'browser') return resolve(true)
      const surface = prepared = prepareSurface(photo)
      void surface.decoded.then(success => {
        if (prepared === surface) resolve(success)
      })
    }
    signal.addEventListener('abort', finish, { once: true })
    entry.warmers = (entry.warmers ?? 0) + 1
    entry.listeners.set(ready, level)
    if (entry.result) ready(entry.result)
    else schedulePump()
  })
  function setPriority(next: number) {
    if (!entry.listeners.has(ready) || entry.listeners.get(ready) === next) return
    entry.listeners.set(ready, next)
    schedulePump(entry)
  }
  return { decoded, setPriority }
}

// Keep overlap across swipes. Only the nearest two and one behind own
// display surfaces. More distant files compete for the normal idle cache.
export function createGalleryWindow() {
  const warm = new Map<string, { controller: AbortController; setPriority: (level: number) => void }>()
  const files = new Set<string>()
  let timer: ReturnType<typeof setTimeout> | undefined

  const pace = createTransferPace()
  const decoded = new Set<string>()
  let forward: string[] = []
  let far: string[] = []
  let idle = false
  let armed = false
  let postFiles: string[] = []
  let followingPosts = false

  function measure(bytes: number, ms: number) {
    pace.record(bytes, ms)
    capacity()
  }

  function release(url: string) {
    const entry = entries.get(url)
    if (entry) {
      entry.galleryOrder = undefined
      entry.galleryLimit = undefined
      if (entry.measure === measure) entry.measure = undefined
      schedulePump(entry)
    }
    files.delete(url)
  }

  function capacity() {
    const available = idle && forward.every(url => decoded.has(url))
    const limit = available ? pace.limit() : 1
    // Do not discard overlapping transfers just because a finger touched
    // the screen. New work outside the basic window needs fresh evidence.
    const targets = far.slice(0, limit === 4 ? 6 : 3)
    if (limit >= (followingPosts || !far.length ? 2 : 3))
      targets.splice(followingPosts ? 0 : targets.length, 0, ...postFiles)
    if (armed) {
      for (let order = targets.length - 1; order >= 0; order--) {
        const url = targets[order]
        if (files.has(url) || !/^https?:\/\//i.test(url)) continue
        files.add(url)
        const entry = recentEntry(url)
        if (!entry.cached && !entry.result && !entry.browserOnly) {
          entry.galleryOrder = order
          entry.measure = measure
        }
      }
    }
    for (const url of files) {
      const entry = entries.get(url)
      if (entry?.galleryOrder === undefined) continue
      const order = targets.indexOf(url)
      if (order < 0 && !entry.fileAbort) {
        release(url)
        continue
      }
      if (order >= 0) entry.galleryOrder = order
      entry.galleryLimit = limit
    }
    if (files.size) schedulePump()
  }

  function setIdle(value: boolean) {
    idle = value
    capacity()
  }

  function update(ahead: string[], behind?: string, options: {
    ready?: boolean; posts?: string[]; rapid?: boolean; intent?: 'posts' | 'images'
  } = {}) {
    const { ready = true, posts, intent } = options
    clearTimeout(timer)
    armed = false
    forward = ahead.slice(0, 2)
    const near = behind ? [...forward, behind] : forward
    far = ahead.slice(2, 8).filter(url => !near.includes(url))
    postFiles = [...new Set(posts)].filter(url => !near.includes(url) && !far.includes(url))
    followingPosts = intent === 'posts'
    for (const [url, { controller, setPriority }] of warm) {
      if (near.includes(url)) {
        // The second neighbour can become first without a new subscription.
        setPriority(levelFor(url))
        continue
      }
      const entry = entries.get(url)
      if (entry?.fileAbort && far.includes(url)) {
        entry.galleryOrder = far.indexOf(url)
        files.add(url)
      }
      controller.abort()
      warm.delete(url)
      decoded.delete(url)
    }
    for (const url of files) {
      if (!far.includes(url) && !postFiles.includes(url)) release(url)
    }

    function levelFor(url: string) {
      return url === near[0] ? PHOTO_PRIORITY.landing - 0.1 : PHOTO_PRIORITY.visible - 0.1
    }
    function decode(url: string) {
      if (warm.has(url)) return
      const controller = new AbortController()
      const subscription = subscribeWarmPhoto(url, controller.signal, levelFor(url), measure)
      if (!subscription) return
      warm.set(url, { controller, setPriority: subscription.setPriority })
      void subscription.decoded.then(success => {
        if (!success || controller.signal.aborted) return
        decoded.add(url)
        capacity()
      })
    }
    // The previous image and a file entering the decode window may
    // already be live. Claim them before the scheduler releases them.
    near.forEach(url => {
      const entry = entries.get(url)
      if (entry?.result || entry?.fileAbort || entry?.task) decode(url)
    })
    capacity()
    if (!ready || (!near.length && !postFiles.length)) return
    if (forward.length) decode(forward[0])
    if (options.rapid && intent === 'images' && forward[1]) decode(forward[1])
    timer = setTimeout(() => {
      near.forEach(decode)
      armed = true
      capacity()
    }, intent ? 40 : 100)
  }
  return { update, setIdle, measure }
}

export function watchPhoto(url: string, priority = 0, targetWidth?: number) {
  return readable<Photo | null>(null, set => {
    if (!url) return
    const entry = recentEntry(url)
    if (targetWidth) entry.targetWidth = targetWidth
    entry.listeners.set(set, priority)
    set(entry.result ?? null)
    schedulePump()
    return () => {
      entry.listeners.delete(set)
      schedulePump(entry)
    }
  })
}
