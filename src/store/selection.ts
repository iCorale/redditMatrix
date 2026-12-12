import { get, writable } from 'svelte/store'

type Choice = { rank: number; url: string }

/** Each view has a stable feed order. A choice outlives its mounted card. */
export function createSelection() {
  const selected = writable<ReadonlyMap<string, Choice>>(new Map())

  function toggle(id: string, choice: Choice) {
    const next = new Map(get(selected))
    if (!next.delete(id)) next.set(id, choice)
    selected.set(next)
    return next.size
  }

  function clear() {
    selected.set(new Map())
  }

  async function copy() {
    const snapshot = get(selected)
    const urls = [...snapshot.values()].sort((a, b) => a.rank - b.rank).map(item => item.url)
    if (!urls.length || urls.some(url => !url)) return { copied: false, count: 0 }
    try {
      await navigator.clipboard.writeText(urls.join('\n'))
    } catch {
      return { copied: false, count: urls.length }
    }
    // A late permission prompt must never discard another feed's selection.
    return { copied: true, count: urls.length, unchanged: get(selected) === snapshot }
  }

  return { subscribe: selected.subscribe, toggle, clear, copy }
}
