import { SvelteMap } from 'svelte/reactivity'
import type { PostIndex } from '@utils/viewer/posts'

export type Choice = { rank: number; url: string; gallery?: string[] }

/** Each view has a stable feed order. A choice outlives its mounted card. */
export function createSelection() {
  const selected = new SvelteMap<string, Choice>()
  let revision = 0

  function toggle(id: string, choice: Choice) {
    revision++
    if (!selected.delete(id)) selected.set(id, choice)
    return selected.size
  }

  function clear() {
    revision++
    selected.clear()
  }

  function syncGalleries(index: PostIndex, offset: number) {
    for (const [id, choice] of selected) {
      const i = choice.rank - offset
      // A selection survives eviction. Only replace it if the same cover
      // is still retained and its post has gained more original files.
      if (index.media[i]?.id !== id) continue
      const group = index.gallery(i)
      if (!group || group.count === choice.gallery?.length) continue
      selected.set(id, { ...choice, gallery: index.links(index.card(i)) })
      revision++
    }
  }

  async function copy() {
    const snapshot = revision
    const urls = [...selected.values()].sort((a, b) => a.rank - b.rank).flatMap(item => item.gallery ?? [item.url])
    if (!urls.length || urls.some(url => !url)) return { copied: false, count: 0 }
    try {
      await navigator.clipboard.writeText(urls.join('\n'))
    } catch {
      return { copied: false, count: urls.length }
    }
    // A late permission prompt must never discard another feed's selection.
    return { copied: true, count: urls.length, unchanged: revision === snapshot }
  }

  return {
    has: (id: string) => selected.has(id),
    get size() { return selected.size },
    get imageCount() {
      return [...selected.values()].reduce((sum, item) => sum + (item.gallery?.length ?? 1), 0)
    },
    toggle, clear, copy, syncGalleries
  }
}
