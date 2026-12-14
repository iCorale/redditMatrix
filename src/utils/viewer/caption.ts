import type { Post } from '@utils/feed/model'
import { postSpan } from './posts'

/** Position inside a gallery post, which the listing splits into neighbours. */
export function galleryAt(list: Post[], index: number) {
  const span = postSpan(list, index)
  return span && span.count > 1 ? { at: span.at, count: span.count } : null
}

export type GalleryDot = { index: number; size: 'current' | 'near' | 'edge' }

const DOTS = 5

/** A short window of marks. The current one stays large; an edge shrinks when more images sit beyond it. */
export function galleryDots(count: number, at: number): GalleryDot[] {
  if (count < 2 || at < 1 || at > count) return []
  const active = at - 1
  const width = Math.min(DOTS, count)
  const start = count <= DOTS ? 0 : Math.min(Math.max(active - 2, 0), count - DOTS)
  const end = start + width - 1
  const dots: GalleryDot[] = []
  for (let index = start; index <= end; index++) {
    const overflow = (index === start && start > 0) || (index === end && end < count - 1)
    dots.push({ index, size: index === active ? 'current' : overflow ? 'edge' : 'near' })
  }
  return dots
}

export function compact(n: number) {
  if (Math.abs(n) >= 10000) return `${(n / 10000).toFixed(1).replace(/\.0$/, '')}万`
  return String(n)
}

export function ago(ms: number) {
  const minutes = Math.max(0, Math.floor((Date.now() - ms) / 60000))
  if (minutes < 1) return '刚刚'
  if (minutes < 60) return `${minutes} 分钟前`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} 小时前`
  const days = Math.floor(hours / 24)
  if (days < 30) return `${days} 天前`
  if (days < 365) return `${Math.floor(days / 30)} 个月前`
  return `${Math.floor(days / 365)} 年前`
}
