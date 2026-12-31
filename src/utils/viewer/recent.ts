import type { PostIndex } from './posts'

// Owned by a single visit. Never keep a second list of images or URLs.
export function rememberPhoto(ids: string[], id: string) {
  const previous = ids.indexOf(id)
  if (previous === 0) return
  if (previous > 0) ids.splice(previous, 1)
  ids.unshift(id)
  if (ids.length > 40) ids.pop()
}

// Resolve only while the picker is open. Prefix eviction can shift every
// index and a later page may extend an earlier gallery past other posts.
export function recentIndices(catalog: PostIndex, ids: readonly string[]) {
  const wanted = new Map(ids.map(id => [id, -1]))
  if (!wanted.size) return []
  for (const [index, item] of catalog.media.entries()) {
    if (!item.embedUrl && wanted.has(item.id)) wanted.set(item.id, index)
  }
  return [...wanted.values()].filter(index => index >= 0)
}
