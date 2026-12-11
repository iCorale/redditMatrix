import { imageSize } from 'image-size'
import { readable } from 'svelte/store'
import { checkAbort, loadBrowserImage, makeOverview, type BrowserPhoto } from './browser'
import { decodeJpeg, type Jpeg } from './decode'
import { fitsOnCard, overviewDenominator } from './grid'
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
  fileTask?: Promise<CachedFile>
  fileAbort?: AbortController
  wantPrime?: boolean
  priming?: boolean
  primeAbort?: AbortController
  primeOrder?: number
  // Cost after the card unmounts and the decoded pixels are released.
  idleBytes?: number
}
const entries = new Map<string, Entry>()
let downloads = 0
// Downloading a file and decoding a full-size bitmap do not share one slot.
// The next original can start while an overview is built. Full-size browser
// decodes stay one at a time in browserPhoto.
const DOWNLOAD_LIMIT = touchDevice ? 2 : 3
const OVERVIEW_LIMIT = touchDevice ? 1 : 2

let overviewRunning = 0
const overviewWaiters: (() => void)[] = []
function scheduleOverview<T>(work: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const start = () => {
      overviewRunning++
      work().then(resolve, reject).finally(() => {
        overviewRunning--
        overviewWaiters.shift()?.()
      })
    }
    if (overviewRunning < OVERVIEW_LIMIT) start()
    else overviewWaiters.push(start)
  })
}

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
let browserQueue = Promise.resolve()
function browserPhoto(entry: Entry, signal: AbortSignal, file?: Blob): Promise<Photo> {
  const result = browserQueue.then(async (): Promise<Photo> => {
    checkAbort(signal)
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
      if (fitsOnCard(width, height)) {
        entry.idleBytes = entry.bytes
        entry.bytes += width * height * 4
        return { kind: 'native', src }
      }

      const overview = makeOverview(image)
      if (!overview) {
        entry.bytes += width * height * 4
        return { kind: 'native', src }
      }
      overviewOnly = true
      if (src !== entry.url) entry.original = file
      entry.bytes = overview.width * overview.height * 4
      return { kind: 'browser', src: entry.url, original: entry.url, width, height, overview }
    } catch (error) {
      if (src.startsWith('blob:')) URL.revokeObjectURL(src)
      throw error
    } finally {
      image?.removeAttribute('src')
      // Keep compressed bytes for retries, without pinning the URL of a
      // possibly full-size browser decode after its overview has been drawn.
      if (overviewOnly && src !== entry.url) URL.revokeObjectURL(src)
    }
  })
  browserQueue = result.then(() => {}, () => {})
  return result
}

export async function loadDetailImage(photo: LargePhoto | BrowserPhoto, signal: AbortSignal) {
  try {
    return await loadBrowserImage(photo.original, signal)
  } catch (error) {
    checkAbort(signal)
    const file = photo.kind === 'browser' && entries.get(photo.original)?.original
    if (!file) throw error
    const src = URL.createObjectURL(file)
    const release = () => URL.revokeObjectURL(src)
    signal.addEventListener('abort', release, { once: true })
    try {
      return await loadBrowserImage(src, signal)
    } catch (retryError) {
      signal.removeEventListener('abort', release)
      release()
      throw retryError
    }
  }
}

// One read serves both the early prime and the card that later displays it.
// Aborting a card leaves the read running while something further down still wants the file.
function rememberFile(entry: Entry, signal: AbortSignal): Promise<CachedFile> {
  if (entry.cached) return Promise.resolve(entry.cached)
  if (!entry.fileTask) {
    const controller = new AbortController()
    entry.fileAbort = controller
    entry.fileTask = readFile(entry.url, controller.signal, entry.reload ? 'reload' : 'default')
      .then(source => {
        entry.cached = source
        return source
      })
      .finally(() => {
        entry.fileTask = undefined
        entry.fileAbort = undefined
      })
  }
  const cancel = () => {
    if (!entry.listeners.size && !entry.wantPrime) entry.fileAbort?.abort()
  }
  if (signal.aborted) cancel()
  else signal.addEventListener('abort', cancel, { once: true })
  return entry.fileTask.finally(() => signal.removeEventListener('abort', cancel))
}

function forgetFile(entry: Entry) {
  entry.cached = undefined
  entry.wantPrime = false
  entry.primeAbort?.abort()
  entry.primeAbort = undefined
  entry.fileAbort?.abort()
}

async function prepare(entry: Entry, signal: AbortSignal, releaseDownload: () => void): Promise<Photo> {
  if (!/^https?:\/\//i.test(entry.url)) throw Error('图片链接无效')
  if (entry.browserOnly) {
    releaseDownload()
    return browserPhoto(entry, signal)
  }
  let source: CachedFile
  try {
    source = await rememberFile(entry, signal)
  } catch {
    checkAbort(signal)
    releaseDownload()
    return browserPhoto(entry, signal)
  }
  // Files already small enough for the card are drawn directly. Larger files keep
  // their bytes for the lightbox and the card draws a screen-sized picture.
  releaseDownload()
  checkAbort(signal)
  const { file, info } = source
  const width = info.width ?? 0
  const height = info.height ?? 0
  if (!(width > 0 && height > 0)) throw Error('无法确认这张图片的尺寸')
  if (fitsOnCard(width, height)) {
    entry.idleBytes = file.size
    entry.bytes = file.size + width * height * 4
    return { kind: 'native', src: URL.createObjectURL(file) }
  }
  if (info.type !== 'jpg' || source.nativeJpeg) return browserPhoto(entry, signal, file)
  const orientation = info.orientation && info.orientation <= 8 ? info.orientation : 1
  const header = { rawWidth: width, rawHeight: height, orientation }
  let overview: Blob
  try {
    overview = await scheduleOverview(() => decodeJpeg({ ...header, file }, signal))
  } catch {
    checkAbort(signal)
    return browserPhoto(entry, signal, file)
  }
  checkAbort(signal)
  entry.original = file
  const denominator = overviewDenominator(width, height)
  const sampled = Math.ceil(width / denominator) * Math.ceil(height / denominator)
  entry.idleBytes = overview.size
  entry.bytes = overview.size + 4 * sampled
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
}

function storedBytes(entry: Entry) {
  return entry.bytes + (entry.original?.size ?? 0) + (entry.cached?.file.size ?? 0)
}

// Active views own their resources. Only idle entries share this budget.
function trim(budget = CACHE_BYTES) {
  let bytes = 0, count = 0
  for (const [key, entry] of [...entries].reverse()) {
    if (entry.listeners.size || entry.task || entry.priming || entry.wantPrime) continue
    if (bytes + storedBytes(entry) > budget) {
      entry.original = undefined
      entry.cached = undefined
    }
    const cost = storedBytes(entry)
    if (budget > 0 && count < 48 && bytes + cost <= budget && (entry.result || entry.cached)) {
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
    entry.primeAbort?.abort()
  }
  trim(0)
}

function listenerPriority(entry: Entry) {
  let max = 0
  for (const value of entry.listeners.values()) if (value > max) max = value
  return max
}

function run(entry: Entry) {
  // A prime already owns the download slot for this file.
  const ownsSlot = !entry.priming
  if (ownsSlot) downloads++
  let released = false
  const releaseDownload = () => {
    if (!ownsSlot || released) return
    released = true
    downloads--
    queueMicrotask(pump)
  }
  const task = new AbortController()
  entry.task = task
  const publish = (result: Photo) => {
    entry.result = result
    if (entries.get(entry.url) !== entry) { releaseResult(entry); return }
    entry.listeners.forEach((_, notify) => notify(result))
  }
  prepare(entry, task.signal, releaseDownload).then(publish).catch(error => {
    if (!task.signal.aborted) {
      publish({ kind: 'error', message: error instanceof Error ? error.message : '原图加载失败' })
    }
  }).finally(() => {
    releaseDownload()
    task.abort()
    entry.task = undefined
    trim()
    pump()
  })
}

// Read a file before its card is close enough to decode. The decoded bitmap stays nearer the viewport.
function startPrime(entry: Entry) {
  if (entry.priming || entry.fileTask || entry.cached || entry.task || entry.result || entry.listeners.size) return
  if (downloads >= DOWNLOAD_LIMIT) return
  downloads++
  entry.priming = true
  const controller = new AbortController()
  entry.primeAbort = controller
  let released = false
  const release = () => {
    if (released) return
    released = true
    downloads--
    entry.priming = false
    entry.primeAbort = undefined
    queueMicrotask(pump)
  }
  rememberFile(entry, controller.signal).then(() => {
    entry.wantPrime = false
  }).catch(() => {
    // A slot pause aborts the read but the file is still wanted. A real failure is not.
    if (!controller.signal.aborted) entry.wantPrime = false
  }).finally(() => {
    release()
    trim()
    pump()
  })
}

function downloadCounts() {
  let listeners = 0
  let ahead = 0
  for (const entry of entries.values()) {
    if (entry.priming && !entry.listeners.size) ahead++
    else if (entry.task) listeners++
  }
  return { listeners, ahead }
}

function releaseDecoded(entry: Entry) {
  if (entry.listeners.size) return
  // The card has dropped the bitmap. Keep only the compressed picture for a later visit.
  if (entry.idleBytes != null) entry.bytes = entry.idleBytes
}

function pump() {
  const waiting = [...entries.values()].filter(e => e.listeners.size && !e.task && !e.result)
  waiting.sort((a, b) => listenerPriority(b) - listenerPriority(a))
  const primes = [...entries.values()].filter(e =>
    e.wantPrime && !e.cached && !e.fileTask && !e.task && !e.result && !e.priming && !e.listeners.size
  )
  primes.sort((a, b) => (a.primeOrder ?? 0) - (b.primeOrder ?? 0))
  const { listeners, ahead } = downloadCounts()
  // One slot stays with a file below the painted screens while pictures on screen are still loading.
  const reserveAhead = primes.length > 0 || ahead > 0
  const listenerCap = reserveAhead ? DOWNLOAD_LIMIT - 1 : DOWNLOAD_LIMIT
  const aheadCap = listeners > 0 || waiting.length > 0 ? DOWNLOAD_LIMIT - listenerCap : DOWNLOAD_LIMIT
  let paused = false
  const pauseAhead = () => {
    const extras = [...entries.values()].filter(e => e.priming && !e.listeners.size && e.primeAbort)
    extras.sort((a, b) => (b.primeOrder ?? 0) - (a.primeOrder ?? 0))
    const victim = extras[0]
    if (!victim || extras.length <= aheadCap) return false
    victim.primeAbort?.abort()
    if (!victim.listeners.size) victim.fileAbort?.abort()
    return true
  }
  if (waiting.length && downloads >= DOWNLOAD_LIMIT) {
    const needed = listenerPriority(waiting[0])
    const running = downloadCounts().listeners
    if (running < listenerCap && downloadCounts().ahead > aheadCap) paused = pauseAhead()
    else {
      const slower = [...entries.values()].find(e => e.task && !e.priming && listenerPriority(e) < needed)
      slower?.task?.abort()
    }
  }
  for (const entry of waiting) {
    if (downloads >= DOWNLOAD_LIMIT || downloadCounts().listeners >= listenerCap) break
    run(entry)
  }
  for (const entry of primes) {
    if (downloads >= DOWNLOAD_LIMIT || downloadCounts().ahead >= aheadCap) break
    startPrime(entry)
  }
  // Filling the picture slots can leave extra file reads running. Pause the farthest one.
  const counts = downloadCounts()
  if (!paused && counts.ahead > aheadCap && (waiting.length > 0 || counts.listeners > 0)) pauseAhead()
}

// `order` is distance from the viewport: smaller starts first.
export function primePhoto(url: string, order = 0) {
  if (!/^https?:\/\//i.test(url)) return
  const entry: Entry = entries.get(url) ?? { url, listeners: new Map(), bytes: 0 }
  if (entry.listeners.size || entry.task) {
    entry.wantPrime = false
    return
  }
  entries.delete(url)
  entries.set(url, entry)
  entry.primeOrder = order
  if (entry.result || entry.cached) {
    entry.wantPrime = false
    return
  }
  entry.wantPrime = true
  pump()
}

export function releasePrime(url: string) {
  const entry = entries.get(url)
  if (!entry) return
  entry.wantPrime = false
  if (entry.listeners.size) return
  entry.primeAbort?.abort()
}

export function retryPhoto(url: string) {
  const entry = entries.get(url)
  if (entry?.result?.kind !== 'error') return
  entry.reload = true
  entry.browserOnly = false
  forgetFile(entry)
  releaseResult(entry)
  entry.listeners.forEach((_, notify) => notify(null))
  pump()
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
    entry.bytes = (entry.original?.size ?? 0) + photo.width * photo.height * 4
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
  pump()
}

export function watchPhoto(url: string, priority = 0) {
  return readable<Photo | null>(null, set => {
    if (!url) return
    const entry: Entry = entries.get(url) ?? { url, listeners: new Map(), bytes: 0 }
    entries.delete(url)
    entries.set(url, entry)
    entry.listeners.set(set, priority)
    set(entry.result ?? null)
    pump()
    return () => {
      entry.listeners.delete(set)
      // Opening a card transfers its subscription to the lightbox in the same flush.
      queueMicrotask(() => {
        if (entry.listeners.size) return
        entry.task?.abort()
        if (!entry.wantPrime && !entry.priming) entry.fileAbort?.abort()
        releaseDecoded(entry)
        if (!entry.result && !entry.wantPrime && !entry.priming && entries.get(url) === entry) entries.delete(url)
        trim()
      })
    }
  })
}
