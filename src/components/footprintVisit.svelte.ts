import { onDestroy, untrack } from 'svelte'
import { footprints } from '@store/footprints.svelte'
import type { GridPosition } from '@utils/feed/position'
import type { PostIndex } from '@utils/viewer/posts'

type Baseline = GridPosition['footprints']
export type WatchPhoto = (node: HTMLElement, id: string) => () => void

// A retention change or a clear may remove marks, but must never light up
// this visit's own photos. A failed initial read is not an empty snapshot.
async function readPrior(name: string, original: Baseline) {
  const fresh = footprints.snapshot(name, true).catch(() => undefined)
  const before = await original?.ids
  const ids = await fresh
  if (!before || !ids) return ids
  const kept = new Set<string>()
  for (const id of before) if (ids.has(id)) kept.add(id)
  return kept
}

// A visit owns a fixed read set, independent of writes made during that visit.
// Even Back during the first database read keeps the same snapshot.
export function createFootprintVisit(subreddit: string, saved: Baseline, canSeeGrid: () => boolean) {
  const name = subreddit.toLowerCase()
  let baseline = saved
  let prior = $state.raw<ReadonlySet<string>>()
  let watch = $state.raw<WatchPhoto>()

  $effect.pre(() => {
    if (!footprints.show && !footprints.recording) return
    const revision = footprints.revision(name)
    if (!baseline || revision !== baseline.revision) {
      prior = undefined
      baseline = { revision, ids: untrack(() => readPrior(name, baseline)) }
    }
    const request = baseline
    let current = true
    void request.ids.then(ids => {
      if (current && revision === footprints.revision(name)) prior = ids
    })
    return () => { current = false }
  })

  function record(id: string) {
    if (footprints.recording && !document.hidden) footprints.record(name, id)
  }

  // The grid mounts and decodes well outside the viewport. Observe only
  // rendered photo surfaces and discard observations from interrupted moves.
  $effect(() => {
    if (!footprints.recording || !canSeeGrid()) return
    const ids = new WeakMap<Element, string>()
    const obscured = new Set<Element>()
    const initial = new Set<Element>()
    let firstPaint = 0
    const bar = document.querySelector('header.rm-navigation')
    const barBottom = () => Math.max(0, bar?.getBoundingClientRect().bottom ?? 0)
    let active = true

    function inspect(target: Element, rect: DOMRectReadOnly, top: number) {
      initial.delete(target)
      const id = ids.get(target)
      if (!id || !target.isConnected) return
      if (rect.width && rect.height && rect.bottom > 0 && rect.top < innerHeight) {
        if (rect.bottom <= top) return void obscured.add(target)
        observer.unobserve(target)
        ids.delete(target)
        record(id)
      }
      obscured.delete(target)
    }

    // Observer delivery can be later than a reload on a busy WebKit page.
    // Sample newly drawn cards together at their first paint opportunity.
    function inspectInitial() {
      firstPaint = 0
      if (!active || !canSeeGrid() || document.hidden || !initial.size) return
      const top = barBottom()
      for (const node of initial) inspect(node, node.getBoundingClientRect(), top)
    }

    // A panorama may enter behind the fixed bar, then become visible
    // without ever crossing another viewport intersection threshold.
    function reveal() {
      if (!obscured.size || !canSeeGrid() || document.hidden) return
      const top = barBottom()
      for (const node of obscured) inspect(node, node.getBoundingClientRect(), top)
    }

    const observer = new IntersectionObserver(entries => {
      if (!active || !canSeeGrid() || document.hidden) return
      const top = barBottom()
      for (const entry of entries) inspect(entry.target, entry.intersectionRect, top)
    }, { threshold: [0, 0.001] })
    window.addEventListener('scroll', reveal)
    bar?.addEventListener('transitionend', reveal)
    watch = (node, id) => {
      ids.set(node, id)
      observer.observe(node)
      if (node.classList.contains('onscreen')) {
        initial.add(node)
        if (!firstPaint) firstPaint = requestAnimationFrame(inspectInitial)
      }
      return () => {
        initial.delete(node)
        ids.delete(node)
        obscured.delete(node)
        observer.unobserve(node)
      }
    }
    return () => {
      active = false
      cancelAnimationFrame(firstPaint)
      observer.disconnect()
      window.removeEventListener('scroll', reveal)
      bar?.removeEventListener('transitionend', reveal)
      watch = undefined
    }
  })
  onDestroy(() => footprints.flush())

  return {
    get baseline() { return baseline },
    get prior() { return footprints.show ? prior : undefined },
    get watch() { return watch },
    record
  }
}

// A gallery may be split across pages. Count just the distinct members
// present in the current catalogue, never infer a count from a resume index.
export function seenLabel(catalog: PostIndex, card: number, seen?: ReadonlySet<string>) {
  if (!seen?.size) return
  const cover = catalog.cards[card]
  const first = seen.has(cover.id)
  if (!catalog.gallerySize(card)) return first ? { label: '刷过' } : undefined
  const indices = catalog.members(catalog.first(card))
  let count = 0
  for (const index of indices) if (seen.has(catalog.media[index].id)) count++
  if (!count) return
  const text = first && count === 1 ? '封面' : count + ' 张'
  const detail = text === '封面' ? '刷过封面' : '刷过 ' + text
  return { label: detail + '，共 ' + indices.length + ' 张', text }
}
