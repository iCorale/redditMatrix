import { getAbortSignal } from 'svelte'
import { SvelteMap } from 'svelte/reactivity'
import { getRelated } from '@utils/api'

export function createRelatedCommunities(readCommunity: () => string) {
  // The dock outlives both toolbars, so selecting cards or searching the
  // same community never restarts its request.
  const RELATED_CACHE_LIMIT = 24
  const communities = new SvelteMap<string, string[]>()
  const community = $derived(readCommunity())
  const related = $derived(communities.get(community.toLowerCase()) ?? [])
  $effect(() => {
    const name = community
    const key = name.toLowerCase()
    if (!name || communities.has(key)) return
    const signal = getAbortSignal()
    void getRelated(name, signal).then(names => {
      if (signal.aborted || !names) return
      communities.set(key, names)
      if (communities.size > RELATED_CACHE_LIMIT) communities.delete(communities.keys().next().value!)
    })
  })

  return { get names() { return related } }
}
