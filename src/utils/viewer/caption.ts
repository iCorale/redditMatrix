import type { Post } from '@utils/feed/model'

/** Position inside a gallery post, which the listing splits into neighbours. */
export function galleryAt(list: Post[], index: number) {
  const name = list[index]?.postName
  if (!name) return null
  let start = index
  let end = index
  while (start > 0 && list[start - 1].postName === name) start--
  while (end < list.length - 1 && list[end + 1].postName === name) end++
  return end > start ? { at: index - start + 1, count: end - start + 1 } : null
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
