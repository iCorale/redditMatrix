import { peekRedgifsMedia, redgifsSlug } from '../api'
import { videoSource } from '../videoSource'
import type { Post } from '../feed/model'

// A Redgifs post is playable once the session knows its file. Until then
// it is neither a forecast clip nor an embed.
export function clipSource(item?: Post): string | null {
  const link = item?.embedUrl
  if (!link) return null
  const direct = videoSource(link)
  if (direct) return direct
  const slug = redgifsSlug(link)
  return (slug && peekRedgifsMedia(slug)?.video) || null
}

export function clipLookup(item?: Post): string {
  const link = item?.embedUrl
  if (!link || videoSource(link)) return ''
  const slug = redgifsSlug(link)
  return slug && !peekRedgifsMedia(slug) ? slug : ''
}
