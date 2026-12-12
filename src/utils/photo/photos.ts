import { imageSize } from 'image-size'
import { readable } from 'svelte/store'
import { dropSource } from '../actions'
import { checkAbort, loadBrowserImage, makeOverview, resizedJpeg, type BrowserPhoto } from './browser'
import { decodeJpeg, type Jpeg } from './decode'
import { fitsOnCard, overviewDenominator, overviewSize, PHOTO_PRIORITY } from './grid'
import { viewportStrips, type ViewportRegion } from './viewport'

const MAX_FILE = 48 * 1024 * 1024
const touchDevice = (typeof navigator !== 'undefined' && navigator.maxTouchPoints > 0) ||
  (typeof matchMedia !== 'undefined' && matchMedia('(pointer: coarse)').matches)
const CACHE_BYTES = (touchDevice ? 24 : 64) * 1024 * 1024
const HEADER_LIMIT = 512 * 1024

type Header = Omit<Jpeg, 'file'>
export type LargePhoto = Header & { kind: 'large'; src: string; original: string; width: number; height: number }
export type Photo = BrowserPhoto | LargePhoto | { kind: 'native'; src: string } | { kind: 'error'; message: string }

type CachedFile = {
  file: Blob
  info: { width?: number; height?: number; type?: string; orientation?: number }
  nativeJpeg: boolean
}
type Entry = {
  url: string
  browserOnly?: boolean
  reload?: boolean
  listeners: Map<(value: Photo | null) => void, number>
  result?: Photo
  task?: AbortController
  original?: Blob
  bytes: number
  // File bytes kept ahead of decode, so a card can paint from disk once it is close.
  cached?: CachedFile
  targetWidth?: number
  pixels?: number
  fileAbort?: AbortController
  wantPrime?: boolean
  primeOrder?: number
  // Cost after the card unmounts and the decoded pixels are released.
  idleBytes?: number
}
const entries = new Map<string, Entry>()
const DOWNLOAD_LIMIT = touchDevice ? 2 : 3
// A soft budget for live grid surfaces. Visible cards always take precedence.
export const ACTIVE_PIXELS = (touchDevice ? 24 : 48) * 1024 * 1024

export function photoPixels(url: string) {
  return entries.get(url)?.pixels
}

// Pick the next decoder job using the *current* viewport, even if its file was
// downloaded before a long fling. Cancelled jobs release their Blob immediately.
function decodeQueue(limit: number, rank = priority) {
  let running = 0
  type Job = { entry: Entry; start: () => void }
  const waiting = new Set<Job>()
  function advance() {
    while (running < limit && waiting.size) {
      // Priorities move with the viewport. Pick just the next job, preserving
      // insertion order for ties without sorting the entire queue per decode.
      let next: Job | undefined
      let best = -Infinity
      for (const job of waiting) {
        const level = rank(job.entry)
        if (!next || level > best) {
          next = job
          best = level
        }
      }
      if (!next) return
      waiting.delete(next)
      next.start()
    }
  }
  return function schedule<T>(entry: Entry, signal: AbortSignal, work: () => Promise<T>) {
    return new Promise<T>((resolve, reject) => {
      checkAbort(signal)
      const cancel = () => {
        waiting.delete(job)
        reject(signal.reason)
      }
      const job = { entry, start() {
        signal.removeEventListener('abort', cancel)
        running++
        work().then(resolve, reject).finally(() => {
          running--
          advance()
        })
      } }
      signal.addEventListener('abort', cancel, { once: true })
      waiting.add(job)
      advance()
    })
  }
}

const scheduleOverview = decodeQueue(touchDevice ? 1 : 2)
const scheduleBrowser = decodeQueue(1, entry => {
  const level = priority(entry)
  // For slower, serialized browser decodes, a fast-moving viewport can pass
  // the current card before it finishes. Favor the predicted screen only
  // when its file is already here. Network priority stays with visible cards.
  if (entry.cached && Math.floor(level) === PHOTO_PRIORITY.predicted) return PHOTO_PRIORITY.visible + 0.5
  return level
})

// imageSize has already found the JPEG dimensions in this prefix. Walk the
// marker lengths so marker-like bytes in EXIF data cannot misclassify a photo.
function requiresNativeJpeg(header: Uint8Array) {
  let pos = 2
  while (pos + 4 <= header.length && header[pos++] === 0xff) {
    while (header[pos] === 0xff) pos++
    const marker = header[pos++]
    if (marker === 0xc2 || marker === 0xca) return true
    if (marker === 0xda || marker === 0xd9) break
    const length = (header[pos] << 8) | header[pos + 1]
    if (length < 2) break
    pos += length
  }
  return false
}

// The byte and header budgets apply only to the optional region decoder.
async function readFile(url: string, signal: AbortSignal, cache: RequestCache = 'default') {
  checkAbort(signal)
  const request = new AbortController()
  const abort = () => request.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(abort, 45_000)
  try {
    const response = await fetch(url, { signal: request.signal, cache, referrerPolicy: 'no-referrer' })
    return await readImageBody(response)
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

async function readImageBody(response: Response) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > MAX_FILE) {
    void response.body?.cancel().catch(() => {})
    throw Error('无法读取分块解码所需的原文件')
  }
  const reader = response.body.getReader()
  const parts: BlobPart[] = []
  let length = 0
  let info: ReturnType<typeof imageSize> | undefined
  let header = new Uint8Array(4096)
  let used = 0, nextProbe = 32
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > MAX_FILE) throw Error('原文件超过分块解码的读取上限')
      parts.push(value as Uint8Array<ArrayBuffer>)
      if (info) continue
      const amount = Math.min(value.length, HEADER_LIMIT - used)
      if (used + amount > header.length) {
        const grown = new Uint8Array(Math.min(HEADER_LIMIT, Math.max(used + amount, header.length * 2)))
        grown.set(header)
        header = grown
      }
      header.set(value.subarray(0, amount), used)
      used += amount
      if (used < nextProbe) continue
      try { info = imageSize(header.subarray(0, used)) } catch { /* Incomplete header. */ }
      if (!info && used >= HEADER_LIMIT) throw Error('无法确认这张图片的尺寸')
      nextProbe = Math.min(HEADER_LIMIT, used * 2)
    }
    if (!info) {
      try { info = imageSize(header.subarray(0, used)) }
      catch { throw Error('无法确认这张图片的尺寸') }
    }
    if (!(info.width > 0 && info.height > 0)) throw Error('无法确认这张图片的尺寸')
    const nativeJpeg = info.type === 'jpg' && requiresNativeJpeg(header.subarray(0, used))
    return { file: new Blob(parts, { type: response.headers.get('content-type') || '' }), info, nativeJpeg }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// Release the native image before generating the next overview. The cache
// holds a small canvas and, when available, the compressed original.
function browserPhoto(entry: Entry, signal: AbortSignal, file?: Blob): Promise<Photo> {
  return scheduleBrowser(entry, signal, async (): Promise<Photo> => {
    checkAbort(signal)
    const info = entry.cached?.info
    if (file && entry.cached?.nativeJpeg && info?.width && info.height && (info.orientation ?? 1) === 1) {
      const overview = await resizedJpeg(file, info.width, info.height, entry.targetWidth, signal)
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

      const overview = makeOverview(image, entry.targetWidth)
      if (!overview) {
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
  if (entry.browserOnly || !source) return browserPhoto(entry, signal)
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
  if (info.type !== 'jpg' || source.nativeJpeg) return browserPhoto(entry, signal, file)
  const orientation = info.orientation && info.orientation <= 8 ? info.orientation : 1
  const header = { rawWidth: width, rawHeight: height, orientation }
  const targetWidth = entry.targetWidth
  let overview: Blob
  try {
    overview = await scheduleOverview(entry, signal, () => decodeJpeg({ ...header, file, targetWidth }, signal))
  } catch {
    checkAbort(signal)
    return browserPhoto(entry, signal, file)
  }
  checkAbort(signal)
  entry.original = file
  const denominator = overviewDenominator(width, height)
  const w = Math.ceil((orientation >= 5 ? height : width) / denominator)
  const h = Math.ceil((orientation >= 5 ? width : height) / denominator)
  const size = overviewSize(w, h, targetWidth)
  entry.pixels = size.width * size.height
  entry.idleBytes = overview.size
  entry.bytes = overview.size + 4 * entry.pixels
  return { kind: 'large', ...header, original: entry.url, src: URL.createObjectURL(overview),
    width: orientation >= 5 ? height : width,
    height: orientation >= 5 ? width : height }
}

async function decodeViewport(jpeg: Jpeg, region: ViewportRegion, signal: AbortSignal) {
  const patch = document.createElement('canvas')
  patch.width = region.outputWidth
  patch.height = region.outputHeight
  try {
    const ctx = patch.getContext('2d')!
    for (const strip of viewportStrips(region)) {
      checkAbort(signal)
      const bitmap = await decodeJpeg(jpeg, signal, strip.crop)
      try {
        checkAbort(signal)
        ctx.drawImage(bitmap, region.x - strip.crop.x, strip.offset, region.width, strip.sourceHeight,
          0, strip.top, patch.width, strip.height)
      } finally { bitmap.close() }
    }
    return patch
  } catch (error) {
    patch.width = patch.height = 0
    throw error
  }
}

export async function paintRegion(photo: LargePhoto, region: ViewportRegion, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const entry = entries.get(photo.original)
  const file = entry?.original ?? (await readFile(photo.original, signal)).file
  checkAbort(signal)
  if (entry?.result === photo) entry.original = file
  const image = await decodeViewport({ ...photo, file }, region, signal)
  try {
    checkAbort(signal)
    canvas.width = image.width
    canvas.height = image.height
    canvas.getContext('2d')!.drawImage(image, 0, 0)
  } finally {
    image.width = image.height = 0
  }
}

function releaseResult(entry: Entry) {
  const photo = entry.result
  if (photo?.kind === 'browser') photo.overview.width = photo.overview.height = 0
  if (photo && photo.kind !== 'error' && photo.src.startsWith('blob:')) URL.revokeObjectURL(photo.src)
  entry.result = undefined
  entry.original = undefined
  entry.bytes = 0
  entry.idleBytes = undefined
  entry.pixels = undefined
}

function storedBytes(entry: Entry) {
  // Ready results take ownership of cached.file. Native blob URLs already
  // include the compressed bytes in idleBytes.
  return (entry.idleBytes ?? entry.bytes) + (entry.original?.size ?? 0) + (entry.cached?.file.size ?? 0)
}

// Active views own their resources. Only idle entries share this budget.
function trim() {
  let bytes = 0, count = 0
  for (const [key, entry] of [...entries].reverse()) {
    if (entry.listeners.size || entry.task || entry.fileAbort || entry.wantPrime) continue
    if (bytes + storedBytes(entry) > CACHE_BYTES) {
      entry.original = undefined
      entry.cached = undefined
    }
    const cost = storedBytes(entry)
    if (count < 48 && bytes + cost <= CACHE_BYTES && (entry.result || entry.cached)) {
      bytes += cost
      count++
      continue
    }
    releaseResult(entry)
    entry.cached = undefined
    entry.wantPrime = false
    entries.delete(key)
  }
}

export function clearIdlePhotos() {
  for (const entry of entries.values()) {
    if (entry.listeners.size) continue
    entry.wantPrime = false
    entry.fileAbort?.abort()
    entry.task?.abort()
    entries.delete(entry.url)
    releaseResult(entry)
    entry.cached = undefined
  }
}

function priority(entry: Entry) {
  if (!entry.listeners.size) return -1 - (entry.primeOrder ?? 0)
  return Math.max(...entry.listeners.values())
}

function run(entry: Entry) {
  const task = new AbortController()
  entry.task = task
  const publish = (result: Photo) => {
    entry.result = result
    entry.cached = undefined
    if (entries.get(entry.url) !== entry || task.signal.aborted) {
      releaseResult(entry)
      return
    }
    entry.listeners.forEach((_, notify) => notify(result))
  }
  prepare(entry, task.signal).then(publish).catch(error => {
    if (!task.signal.aborted) {
      publish({ kind: 'error', message: error instanceof Error ? error.message : '原图加载失败' })
    }
  }).finally(() => {
    entry.task = undefined
    schedulePump(entry)
  })
}

function download(entry: Entry) {
  const controller = new AbortController()
  entry.fileAbort = controller
  readFile(entry.url, controller.signal, entry.reload ? 'reload' : 'default').then(source => {
    if (!controller.signal.aborted) entry.cached = source
  }).catch(() => {
    // Unreadable bytes can still be displayed through a native image request.
    if (!controller.signal.aborted && entry.listeners.size) entry.browserOnly = true
  }).finally(() => {
    entry.fileAbort = undefined
    if (!controller.signal.aborted) entry.wantPrime = false
    schedulePump(entry)
  })
}

// Svelte publishes all card subscriptions in one flush. Wait for the complete
// set before starting a fetch or cancelling a file that just changed owners.
const released = new Set<Entry>()
let scheduled = false
function schedulePump(possiblyIdle?: Entry) {
  if (possiblyIdle && !possiblyIdle.listeners.size) released.add(possiblyIdle)
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    // A virtual window may drop dozens of cards together. Recheck ownership
    // after the Svelte flush and scan the idle cache only once for the batch.
    if (released.size) {
      for (const entry of released) {
        if (entry.listeners.size || entries.get(entry.url) !== entry) continue
        entry.task?.abort()
        if (!entry.wantPrime) entry.fileAbort?.abort()
      }
      released.clear()
      trim()
    }
    pump()
  })
}

function pump() {
  const waiting: Entry[] = [], running: Entry[] = []
  for (const entry of entries.values()) {
    if (entry.fileAbort) running.push(entry)
    else if (!entry.task && !entry.result && (entry.listeners.size || entry.wantPrime)) waiting.push(entry)
  }
  waiting.sort((a, b) => priority(b) - priority(a))
  running.sort((a, b) => priority(a) - priority(b))
  let free = DOWNLOAD_LIMIT - running.length
  for (const entry of waiting) {
    if (entry.cached || entry.browserOnly || !/^https?:\/\//i.test(entry.url)) {
      if (entry.listeners.size) run(entry)
      continue
    }
    if (free > 0) {
      download(entry)
      free--
    } else if (priority(entry) >= PHOTO_PRIORITY.visible && running.length && priority(running[0]) < PHOTO_PRIORITY.predicted) {
      // Only interrupt speculative transfers for actual demand. A cached file
      // needs no network slot, and an in-progress decode never consumes one.
      running.shift()!.fileAbort?.abort()
    }
  }
}

function recentEntry(url: string) {
  const entry: Entry = entries.get(url) ?? { url, listeners: new Map(), bytes: 0 }
  entries.delete(url)
  entries.set(url, entry)
  return entry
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
