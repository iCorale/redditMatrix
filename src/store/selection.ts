import { SvelteMap } from 'svelte/reactivity'

export type Choice = { rank: number; url: string }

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

  async function copy() {
    const snapshot = revision
    const urls = [...selected.values()].sort((a, b) => a.rank - b.rank).map(item => item.url)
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
    toggle, clear, copy
  }
}
