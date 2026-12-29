import { videoSource } from './videoSource'
import { DEFAULT_SORT, DEFAULT_TOP_RANGE, type SortType, type TopRange, type Post } from './feed/model'

type Fields = Record<string, unknown>

// Per-request input and output. getPosts still returns a plain array or false.
export type SearchPage = { readonly ref?: string; next?: string }

function fields(value: unknown): Fields | undefined {
  if (value && typeof value === 'object' && !Array.isArray(value)) return value as Fields
}

function elements(value: unknown): unknown[] | undefined {
  if (Array.isArray(value)) return value
}

function numberValue(value: unknown) {
  return typeof value === 'number' || typeof value === 'string' ? Number(value) : NaN
}

function previewSource(item: Fields) {
  const images = elements(fields(item.preview)?.images)
  return fields(fields(images?.[0])?.source)
}

/** Read the JSON listing returned by the proxy. An empty array is a valid response. */
async function redditGet(
  url: string,
  params: Record<string, string>,
  signal?: AbortSignal
) {
  const query = new URLSearchParams(params).toString()
  const apiUrl = query ? `${url}?${query}` : url

  try {
    const res = await fetch(apiUrl, { signal })
    if (!res.ok) return false
    const response = fields(await res.json())
    const data = fields(response?.data)
    const children = elements(data?.children)
    return children ? { children, reference: data?.rm_page } : false
  } catch {
    return false
  }
}

/** Width and height from a post or its preview, when Reddit provided both. */
function dimensions(x: unknown, y: unknown) {
  const width = numberValue(x), height = numberValue(y)
  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0 ? { width, height } : {}
}

function pixelSize(item: Fields) {
  const source = previewSource(item)
  return dimensions(item.width ?? source?.width, item.height ?? source?.height)
}

function postMeta(item: Fields): Partial<Post> {
  const meta: Partial<Post> = {}
  const author = item?.author
  if (typeof author === 'string' && author && author !== '[deleted]') meta.author = author
  const score = numberValue(item?.score)
  if (item?.score != null && Number.isFinite(score)) meta.score = score
  const comments = numberValue(item?.num_comments)
  if (item?.num_comments != null && Number.isFinite(comments)) meta.comments = comments
  const created = numberValue(item?.created_utc)
  if (Number.isFinite(created) && created > 0) meta.createdAt = created * 1000
  const permalink = item?.permalink
  if (typeof permalink === 'string' && permalink.startsWith('/r/')) meta.permalink = permalink
  return meta
}

/** Map Reddit MIME type to file extension */
function mimeToExt(mime: string): string {
  const map: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp'
  }
  return map[mime] ?? 'jpg'
}

/** A frosted preview, watch page, or author avatar is not a usable cover. */
export function sharpCover(value: unknown): string {
  if (typeof value !== 'string' || !value) return ''
  if (/[?&]blur=/i.test(value)) return ''
  if (/snoovatar|profileicon|award_images|\/styles\/|\/emoji\//i.test(value)) return ''
  if (/redgifs\.com\/(?:watch|ifr)\//i.test(value)) return ''
  return value
}

/** `gone` means Redgifs reported the clip deleted. */
export type RedgifsMedia = { poster: string; video: string; gone?: boolean }

const redgifsCache = new Map<string, RedgifsMedia>()
const redgifsInflight = new Map<string, Promise<RedgifsMedia | false>>()

export function redgifsSlug(embedUrl: string): string {
  return /\/ifr\/([a-z0-9-]+)/i.exec(embedUrl)?.[1] || ''
}

export function peekRedgifsMedia(slug: string): RedgifsMedia | undefined {
  return redgifsCache.get(slug.toLowerCase())
}

function videoFile(value: unknown): string {
  if (typeof value !== 'string' || !/^https:\/\/media\.redgifs\.com\//i.test(value)) return ''
  if (!/\.mp4(\?|$)/i.test(value)) return ''
  // A promoted preload compares against the element's normalized src.
  try {
    return new URL(value).href
  } catch {
    return ''
  }
}

/**
 * Poster plus HD file. `false` when the lookup failed and can be retried.
 * `fresh` asks again when a cached answer has a poster but no file, which an
 * older Surge script also returned for rate limits.
 */
export async function getRedgifsMedia(slug: string, fresh = false): Promise<RedgifsMedia | false> {
  const key = slug.toLowerCase()
  const cached = redgifsCache.get(key)
  if (cached && (cached.video || cached.gone || !fresh)) return cached
  let pending = redgifsInflight.get(key)
  if (!pending) {
    pending = fetchRedgifsMedia(slug).finally(() => redgifsInflight.delete(key))
    redgifsInflight.set(key, pending)
  }
  return pending
}

// Measurement only: the latest lookup per file, from `performance.now()`.
const redgifsTimes = new Map<string, { started: number; finished?: number; failed?: boolean }>()

export function redgifsLookupTimes(slug: string) {
  const times = redgifsTimes.get(slug.toLowerCase())
  return times && { ...times }
}

async function fetchRedgifsMedia(slug: string): Promise<RedgifsMedia | false> {
  const key = slug.toLowerCase()
  const times: { started: number; finished?: number; failed?: boolean } = { started: performance.now() }
  redgifsTimes.delete(key)
  redgifsTimes.set(key, times)
  if (redgifsTimes.size > 200) redgifsTimes.delete(redgifsTimes.keys().next().value!)
  const result = await requestRedgifsMedia(slug)
  times.finished = performance.now()
  times.failed = result === false
  return result
}

async function requestRedgifsMedia(slug: string): Promise<RedgifsMedia | false> {
  try {
    const res = await fetch(
      `https://www.reddit.com/svc/rm/redgifs-poster.json?slug=${encodeURIComponent(slug)}`
    )
    // Reddit itself also answers 404 when Surge is off. Only the script's body
    // marks a deleted clip.
    const json = await res.json().catch(() => null)
    if (res.status === 404 && json?.error === 'gone') {
      const gone = { poster: '', video: '', gone: true }
      redgifsCache.set(slug.toLowerCase(), gone)
      return gone
    }
    if (!res.ok || typeof json?.url !== 'string') return false
    const media = { poster: json.url, video: videoFile(json.video) }
    redgifsCache.set(slug.toLowerCase(), media)
    return media
  } catch {
    return false
  }
}

/** Non-image hosts that should be skipped */
const SKIP_URL_PREFIXES = [
  'https://macdesktops.com/index.phtml',
  'https://gfycat.com',
  'https://v.redd.it',
  'https://youtu.be'
]

/**
 * Convert a single raw Reddit post into zero, one, or many Post objects.
 * Gallery posts are expanded into individual images.
 */
function extractPosts(raw: unknown, subreddit: string): Post[] | false {
  const item = fields(fields(raw)?.data)
  if (item?.is_self) return []
  if (typeof item?.name !== 'string' || !item.name ||
      typeof item.url !== 'string' || !item.url) return false
  const meta = postMeta(item)
  const title = typeof item.title === 'string' ? item.title : ''
  const url = item.url

  // Skip links back to the same subreddit's comment threads
  if (item.url.startsWith(`https://www.reddit.com/r/${subreddit}/comments`))
    return []

  // Skip non-image hosting sites
  if (SKIP_URL_PREFIXES.some(p => url.startsWith(p))) return []
  if (item.url.endsWith('.gifv')) return []

  // ── Gallery post (multiple images) ────────────────────────────────────────
  if (item.is_gallery) {
    const items = elements(fields(item.gallery_data)?.items)
    const metadata = fields(item.media_metadata)
    if (!items || !metadata) return false
    const images: Post[] = []
    let malformed = false

    for (const rawEntry of items) {
      const entry = fields(rawEntry)
      if (entry?.is_deleted) continue
      if (typeof entry?.media_id !== 'string' || !entry.media_id) {
        malformed = true
        continue
      }
      const { media_id } = entry

      const media = fields(metadata[media_id])
      if (!media) {
        malformed = true
        continue
      }
      if (media.status !== 'valid' || media.e !== 'Image') continue

      const source = fields(media.s)
      const direct = typeof source?.u === 'string' ? source.u.replace(/&amp;/g, '&') : ''
      const preview = fields(elements(media.p)?.at(-1))?.u
      const thumbnailUrl = typeof preview === 'string' && preview ? preview.replace(/&amp;/g, '&') : direct
      if (!thumbnailUrl) {
        malformed = true
        continue
      }

      // Both views prefer the original.
      const ext = mimeToExt(typeof media.m === 'string' ? media.m : '')
      const fullUrl = direct.startsWith('https://i.redd.it/')
        ? direct
        : `https://i.redd.it/${media_id}.${ext}`

      images.push({
        id: `${item.name}_${media_id}`,
        postName: item.name,
        title,
        url: thumbnailUrl,
        fullUrl,
        ...dimensions(source?.x, source?.y),
        ...meta
      })
    }

    return malformed && !images.length ? false : images
  }

  // ── Redgifs post ───────────────────────────────────────────────────────────
  // Matches all known URL shapes:
  //   https://www.redgifs.com/watch/<slug>
  //   https://redgifs.com/watch/<slug>
  //   http://v3.redgifs.com/watch/<slug>
  const redgifsMatch = item.url.match(
    /https?:\/\/(?:\w+\.)?redgifs\.com\/watch\/([a-z0-9-]+)/i
  )
  if (redgifsMatch) {
    const slug = redgifsMatch[1]

    const rawThumbnail =
      fields(fields(item.media)?.oembed)?.thumbnail_url ??
      fields(fields(item.secure_media)?.oembed)?.thumbnail_url ??
      ''
    const oembedThumb = typeof rawThumbnail === 'string' ? rawThumbnail : ''
    const preview = previewSource(item)?.url
    const fromPreview = typeof preview === 'string' ? preview.replace(/&amp;/g, '&') : undefined
    const fromThumbnail =
      typeof item.thumbnail === 'string' && item.thumbnail.startsWith('https://')
        ? item.thumbnail
        : ''
    const thumbUrl = [fromPreview, oembedThumb, fromThumbnail].find((value) => sharpCover(value)) || ''

    return [
      {
        id: item.name,
        postName: item.name,
        title,
        url: thumbUrl,
        embedUrl: `https://www.redgifs.com/ifr/${slug}`,
        ...pixelSize(item),
        ...meta
      }
    ]
  }

  // Keep the media URL out of the image decoder, including when there is no cover.
  const video = videoSource(item.url)
  if (video) {
    const preview = previewSource(item)?.url
    const thumbnail = typeof item.thumbnail === 'string' && item.thumbnail.startsWith('https://')
      ? sharpCover(item.thumbnail) : ''
    return [{
      id: item.name, postName: item.name, title,
      url: sharpCover(preview).replace(/&amp;/g, '&') || thumbnail,
      embedUrl: video, ...pixelSize(item), ...meta
    }]
  }

  // ── Single image post ──────────────────────────────────────────────────────
  // Skip gallery index pages that slipped through
  if (item.url.startsWith('https://www.reddit.com/gallery')) return []

  return [
    { id: item.name, postName: item.name, title, url: item.url, ...pixelSize(item), ...meta }
  ]
}

export const getPosts = async (
  subreddit: string,
  query: string,
  after: string,
  sort: SortType = DEFAULT_SORT,
  range: TopRange = DEFAULT_TOP_RANGE,
  signal?: AbortSignal,
  search?: SearchPage
) => {
  const params: Record<string, string> = { restrict_sr: '1' }
  if (query) {
    params.q = query
    params.sort = sort
    if (search && !after) params.rm_page = 'start'
    else if (search?.ref) params.rm_page = search.ref
  } else if (sort === 'top') {
    params.t = range
  }
  if (after) {
    params.after = after
  }

  const url = query
    ? `https://www.reddit.com/r/${subreddit}/search.json`
    : `https://www.reddit.com/r/${subreddit}/${sort}.json`

  const page = await redditGet(url, params, signal)
  if (signal?.aborted || !page) return false
  const { children: posts, reference } = page

  // A legacy adapter omits the field on the first page. Once a reference
  // was accepted, even an empty response must acknowledge that protocol.
  if (search && params.rm_page && (after || reference !== undefined)) {
    if (!posts.length) return reference === null ? [] : false
    if (typeof reference !== 'string' || !/^[a-zA-Z0-9._-]{1,128}$/.test(reference) || reference === 'start') return false
    search.next = reference
  }

  const extracted: Post[] = []
  let malformed = false
  for (const post of posts) {
    const items = extractPosts(post, subreddit)
    if (items === false) {
      malformed = true
      continue
    }
    for (const item of items) {
      if (item.url || item.embedUrl) extracted.push(item)
    }
  }
  // Keep valid neighbours. An unreadable response is not an end-of-feed signal.
  return malformed && !extracted.length ? false : extracted
}

/** Related communities from the subreddit's community info. `false` when unread. */
export async function getRelated(subreddit: string, signal?: AbortSignal): Promise<string[] | false> {
  try {
    const res = await fetch(
      `https://www.reddit.com/r/${encodeURIComponent(subreddit)}/related.json`,
      { signal }
    )
    if (!res.ok) return false
    const names = elements(fields(await res.json())?.names)
    if (!names) return false
    const seen = new Set<string>()
    return names.filter((name): name is string => {
      if (typeof name !== 'string' || !/^[A-Za-z0-9_]+$/.test(name)) return false
      const key = name.toLowerCase()
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  } catch {
    return false
  }
}
