import { imageSize } from 'image-size'
import { readable } from 'svelte/store'
import { decodeJpeg, type Jpeg, type Region } from './decode'

const NATIVE_PIXELS = 32_000_000
const MAX_FILE = 48 * 1024 * 1024
const CACHE_BYTES = 64 * 1024 * 1024
const HEADER_LIMIT = 512 * 1024

type Header = Omit<Jpeg, 'file'>
export type LargePhoto = Header & { kind: 'large'; src: string; original: string; width: number; height: number }
export type Photo = LargePhoto | { kind: 'native'; src: string } | { kind: 'error'; message: string }

type Entry = {
  url: string
  smallHint: boolean
  listeners: Map<(value: Photo | null) => void, number>
  result?: Photo
  task?: AbortController
  bytes: number
}
const entries = new Map<string, Entry>()
const originals = new Map<string, Blob>()
let running = 0

function keepOriginal(url: string, blob: Blob) {
  originals.delete(url)
  originals.set(url, blob)
  let bytes = 0
  for (const [key, file] of [...originals].reverse()) {
    bytes += file.size
    if (bytes > CACHE_BYTES) originals.delete(key)
  }
}

// Read the original once. Never attach an uninspected remote URL, even if the
// listing supplied dimensions (those may describe a smaller rendition).
async function readFile(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal, referrerPolicy: 'no-referrer' })
  if (!response.ok || !response.body) throw Error('原图暂时无法读取')
  if (Number(response.headers.get('content-length')) > MAX_FILE) throw Error('原文件太大，暂时无法在页面内显示')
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
      if (length > MAX_FILE) throw Error('原文件太大，暂时无法在页面内显示')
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
      if (info && info.width * info.height > NATIVE_PIXELS && info.type !== 'jpg') {
        throw Error('这种大图暂时无法分块显示')
      }
      nextProbe = Math.min(HEADER_LIMIT, used * 2)
    }
    if (!info) {
      try { info = imageSize(header.subarray(0, used)) }
      catch { throw Error('无法确认这张图片的尺寸') }
    }
    if (!(info.width > 0 && info.height > 0)) throw Error('无法确认这张图片的尺寸')
    return { file: new Blob(parts, { type: response.headers.get('content-type') || '' }), info }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}

// Some hosts allow ordinary <img> display but deny fetch. Only try a detached
// metadata probe for a card reported as small. Never draw or call decode() on
// the probe, and verify its intrinsic dimensions before mounting the real img.
function nativeSizeProbe(url: string, signal: AbortSignal): Promise<Photo> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    const finish = () => {
      clearInterval(timer)
      signal.removeEventListener('abort', abort)
      img.onload = img.onerror = null
      img.removeAttribute('src')
    }
    const abort = () => { finish(); reject(signal.reason) }
    const check = () => {
      if (!img.naturalWidth || !img.naturalHeight) return
      const pixels = img.naturalWidth * img.naturalHeight
      finish()
      if (pixels <= NATIVE_PIXELS) resolve({ kind: 'native', src: url })
      else reject(Error('原图来源不允许读取放大所需的细节'))
    }
    const timer = setInterval(check, 40)
    img.decoding = 'async'
    img.referrerPolicy = 'no-referrer'
    img.onload = check
    img.onerror = () => { finish(); reject(Error('原图暂时无法读取')) }
    signal.addEventListener('abort', abort, { once: true })
    img.src = url
  })
}

async function prepare(entry: Entry, signal: AbortSignal): Promise<Photo> {
  if (!/^https?:\/\//i.test(entry.url)) throw Error('图片链接无效')
  let source: Awaited<ReturnType<typeof readFile>>
  try {
    source = await readFile(entry.url, signal)
  } catch (error) {
    signal.throwIfAborted()
    if (entry.smallHint && error instanceof TypeError) return nativeSizeProbe(entry.url, signal)
    throw error
  }
  const { file, info } = source
  signal.throwIfAborted()
  if (info.width * info.height <= NATIVE_PIXELS) {
    entry.bytes = file.size
    return { kind: 'native', src: URL.createObjectURL(file) }
  }
  if (info.type !== 'jpg') throw Error('这种大图暂时无法分块显示')
  const orientation = info.orientation && info.orientation <= 8 ? info.orientation : 1
  const header = { rawWidth: info.width, rawHeight: info.height, orientation }
  const overview = await decodeJpeg({ ...header, file }, signal)
  signal.throwIfAborted()
  keepOriginal(entry.url, file)
  entry.bytes = overview.size
  return { kind: 'large', ...header, original: entry.url, src: URL.createObjectURL(overview),
    width: orientation >= 5 ? info.height : info.width,
    height: orientation >= 5 ? info.width : info.height }
}

// Keep one viewport patch briefly for reopening the same detail. Its decoded
// size is bounded by the region decoder (16 MiB), independent of file size.
let recentPatch: { key: string; bitmap: ImageBitmap } | undefined
let patchExpiry: ReturnType<typeof setTimeout>

export async function paintRegion(photo: LargePhoto, region: Region, canvas: HTMLCanvasElement, signal: AbortSignal) {
  const key = JSON.stringify([photo.src, region.x, region.y, region.width, region.height, region.denominator])
  if (recentPatch?.key !== key) {
    const file = originals.get(photo.original) ?? (await readFile(photo.original,
      AbortSignal.any([signal, AbortSignal.timeout(45_000)]))).file
    signal.throwIfAborted()
    keepOriginal(photo.original, file)
    const bitmap = await decodeJpeg({ ...photo, file }, signal, region)
    if (signal.aborted) {
      bitmap.close()
      signal.throwIfAborted()
    }
    recentPatch?.bitmap.close()
    recentPatch = { key, bitmap }
  }
  clearTimeout(patchExpiry)
  patchExpiry = setTimeout(() => {
    recentPatch?.bitmap.close()
    recentPatch = undefined
  }, 30_000)
  canvas.width = recentPatch.bitmap.width
  canvas.height = recentPatch.bitmap.height
  canvas.getContext('2d')!.drawImage(recentPatch.bitmap, 0, 0)
}

function trim() {
  let bytes = 0, count = 0
  for (const [key, entry] of [...entries].reverse()) {
    bytes += entry.bytes
    count++
    if (entry.listeners.size || entry.task || (bytes <= CACHE_BYTES && count <= 48)) continue
    if (entry.result && entry.result.kind !== 'error' && entry.result.src.startsWith('blob:')) {
      URL.revokeObjectURL(entry.result.src)
    }
    entries.delete(key)
  }
}

function run(entry: Entry) {
  running++
  const task = new AbortController()
  entry.task = task
  const timeout = setTimeout(() => task.abort('timeout'), 45_000)
  const publish = (result: Photo) => {
    entry.result = result
    entry.listeners.forEach((_, notify) => notify(result))
  }
  prepare(entry, task.signal).then(publish).catch(error => {
    if (!task.signal.aborted || task.signal.reason === 'timeout') {
      const message = error instanceof TypeError ? '无法读取原文件' : error.message
      publish({ kind: 'error', message: task.signal.aborted ? '原图加载超时' : message })
    }
  }).finally(() => {
    clearTimeout(timeout)
    task.abort()
    entry.task = undefined
    running--
    trim()
    pump()
  })
}

function pump() {
  const waiting = [...entries.values()].filter(e => e.listeners.size && !e.task && !e.result)
  waiting.sort((a, b) => Math.max(...b.listeners.values()) - Math.max(...a.listeners.values()))
  for (const entry of waiting) {
    if (running >= 2) break
    run(entry)
  }
}

export function retryPhoto(url: string) {
  const entry = entries.get(url)
  if (entry?.result?.kind !== 'error') return
  entry.result = undefined
  entry.listeners.forEach((_, notify) => notify(null))
  pump()
}

export function watchPhoto(url: string, width = 0, height = 0, priority = 0) {
  return readable<Photo | null>(null, set => {
    if (!url) return
    const smallHint = width > 0 && height > 0 && width * height <= NATIVE_PIXELS
    const entry: Entry = entries.get(url) ?? { url, smallHint, listeners: new Map(), bytes: 0 }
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
        if (!entry.result && entries.get(url) === entry) entries.delete(url)
        trim()
      })
    }
  })
}
