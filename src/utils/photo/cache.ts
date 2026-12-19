import type { BrowserPhoto } from './browser'
import type { Jpeg, WorkTimes } from './decode'
import type { readFile } from './file'

type Header = Omit<Jpeg, 'file'>
export type LargePhoto = Header & { kind: 'large'; format: 'jpg' | 'png'; src: string; original: string; width: number; height: number }
export type Photo = BrowserPhoto | LargePhoto | { kind: 'native'; src: string } | { kind: 'error'; message: string }

/** Stage times of the latest transfer, from `performance.now()`. */
export type PhotoTrace = {
  requested: number
  received: number
  expected?: number
  downloaded?: number
  size?: number
  pixels?: number
  format?: string
  /** Why reading the bytes failed, after which the browser loads the image itself. */
  failure?: string
  decoding?: number
  decoded?: number
  /** Which decoder made the screen-sized picture, and why the browser did when it did. */
  path?: 'region' | 'browser'
  reason?: 'read' | 'format' | 'worker' | 'error'
  /** When a decoder slot became free, and the worker's own timings. */
  started?: number
  work?: WorkTimes
}

export type Entry = {
  url: string
  browserOnly?: boolean
  reload?: boolean
  listeners: Map<(value: Photo | null) => void, number>
  result?: Photo
  task?: AbortController
  original?: Blob
  bytes: number
  // File bytes kept ahead of decode, so a card can paint from disk once it is close.
  cached?: Awaited<ReturnType<typeof readFile>>
  targetWidth?: number
  pixels?: number
  fileAbort?: AbortController
  wantPrime?: boolean
  primeOrder?: number
  galleryOrder?: number
  galleryLimit?: number
  measure?: (bytes: number, ms: number) => void
  warmers?: number
  trace?: PhotoTrace
  // Cost after the card unmounts and the decoded pixels are released.
  idleBytes?: number
}

export function releaseResult(entry: Entry) {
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

export function createPhotoCache(byteBudget: number) {
  const entries = new Map<string, Entry>()

  function recentEntry(url: string) {
    const entry: Entry = entries.get(url) ?? { url, listeners: new Map(), bytes: 0 }
    entries.delete(url)
    entries.set(url, entry)
    return entry
  }

  // Keep warmed overviews drawable, but count their optional compressed
  // originals against the idle budget. A real viewer always retains its file.
  function trim() {
    let bytes = 0, count = 0
    const recent = [...entries.values()].reverse()
    // A later speculative download must not displace the next viewer original.
    // Reserve from the same budget, with recency breaking ties between neighbours.
    const near = recent.filter(entry => entry.original && entry.warmers === entry.listeners.size && entry.listeners.size)
    near.sort((a, b) => Math.max(...b.listeners.values()) - Math.max(...a.listeners.values()))
    for (const entry of near) {
      if (bytes + entry.original!.size > byteBudget) entry.original = undefined
      else bytes += entry.original!.size
    }
    for (const entry of recent) {
      if (entry.task || entry.fileAbort || entry.wantPrime || entry.galleryOrder !== undefined) continue
      if (entry.listeners.size) continue
      if (bytes + storedBytes(entry) > byteBudget) {
        entry.original = undefined
        entry.cached = undefined
      }
      const cost = storedBytes(entry)
      if (count < 48 && bytes + cost <= byteBudget && (entry.result || entry.cached)) {
        bytes += cost
        count++
        continue
      }
      releaseResult(entry)
      entry.cached = undefined
      entry.wantPrime = false
      entries.delete(entry.url)
    }
  }

  function clearIdlePhotos() {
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

  return { entries, recentEntry, trim, clearIdlePhotos }
}
