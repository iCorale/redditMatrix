import type { Post } from '../feed/model'

export const GALLERY_MODE = 'redditMatrix:gallery-mode'
export type PostIndex = ReturnType<typeof indexPosts>
export type AlbumPositions = Pick<ReadonlyMap<string, string>, 'get'>
export type GalleryPosition = { at: number; count: number }

// A gallery member has a composite media ID even when its siblings
// have yet to arrive on the next page.
export function galleryName(item: Post) {
  return item.id !== item.postName ? item.postName : undefined
}

export function indexPosts(media: Post[], expanded = false) {
  return createPostIndexer(expanded)(media)
}

// One live index per grid. Pages append immutable media, including late
// members of an earlier gallery. Never move a media ID under the viewer,
// history, or an expanded card. A prefix eviction starts a new index.
export function createPostIndexer(expanded: boolean) {
  const byName = new Map<string, number>()
  const groups = new Map<number, number[]>()
  const starts: number[] = []
  const postOf: number[] = []
  let covers: Post[] = []
  let firstItem: Post | undefined

  return (media: Post[]) => {
    if (firstItem !== media[0] || media.length < postOf.length) {
      byName.clear()
      groups.clear()
      starts.length = postOf.length = 0
      covers = []
      firstItem = media[0]
    }
    const added: Post[] = []
    for (let i = postOf.length; i < media.length; i++) {
      const item = media[i]
      const post = byName.get(item.postName)
      if (post === undefined) {
        byName.set(item.postName, starts.length)
        postOf.push(starts.length)
        starts.push(i)
        if (!expanded) added.push(item)
      } else {
        postOf.push(post)
        const group = groups.get(post)
        if (group) group.push(i)
        else groups.set(post, [starts[post], i])
      }
    }
    if (!expanded) covers = starts.length === media.length ? media : covers.concat(added)

    function gallery(index: number): GalleryPosition | null {
      const group = groups.get(postOf[index])
      return group ? { at: group.indexOf(index) + 1, count: group.length } : null
    }

    function resume(post: number, opened: AlbumPositions) {
      const start = starts[post]
      if (start == null) return null
      const saved = opened.get(media[start].postName)
      if (saved) return groups.get(post)?.find(i => media[i].id === saved) ?? start
      return start
    }

    function image(index: number, dir: -1 | 1) {
      const group = groups.get(postOf[index])
      return group?.[group.indexOf(index) + dir] ?? null
    }

    return {
      media, postOf, gallery, image, resume, expanded,
      // A new snapshot also lets the picker react to a late sibling in
      // the same mutable group. Grid card order is never an album index.
      members: (index: number): readonly number[] => groups.get(postOf[index])?.slice() ?? [],
      gallerySize: (card: number) => expanded ? undefined : groups.get(card)?.length,
      cards: expanded ? media : covers,
      count: starts.length,
      card: (index: number) => expanded ? index : postOf[index],
      first: (card: number) => expanded ? card : starts[card]
    }
  }
}
