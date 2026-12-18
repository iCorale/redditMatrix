import { imageSize } from 'image-size'
import { checkAbort } from './browser'

export const MAX_FILE = 48 * 1024 * 1024
const HEADER_LIMIT = 512 * 1024

// imageSize has already found the JPEG dimensions in this prefix. Walk the
// marker lengths so marker-like bytes in EXIF data cannot misclassify a photo.
function isProgressiveJpeg(header: Uint8Array) {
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
export async function readFile(url: string, signal: AbortSignal, cache: RequestCache = 'default',
  limit: () => number = () => MAX_FILE) {
  checkAbort(signal)
  const request = new AbortController()
  const abort = () => request.abort()
  signal.addEventListener('abort', abort, { once: true })
  const timeout = setTimeout(abort, 45_000)
  try {
    const response = await fetch(url, { signal: request.signal, cache, referrerPolicy: 'no-referrer' })
    return await readImageBody(response, limit)
  } finally {
    clearTimeout(timeout)
    signal.removeEventListener('abort', abort)
  }
}

async function readImageBody(response: Response, limit: () => number) {
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit()) {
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
      if (length > limit()) throw Error('原文件超过分块解码的读取上限')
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
    const progressiveJpeg = info.type === 'jpg' && isProgressiveJpeg(header.subarray(0, used))
    return { file: new Blob(parts, { type: response.headers.get('content-type') || '' }), info, progressiveJpeg }
  } finally {
    void reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
