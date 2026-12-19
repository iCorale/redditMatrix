import { videoSource } from '../videoSource'
import type { Post } from '../feed/model'
import type { PostIndex } from './posts'
import { swipeTiming } from './transition'

type Direction = -1 | 1
export type Travel = {
  posts: Direction
  images: Direction
  at?: number
  rapid?: boolean
  last?: 'posts' | 'images'
  intent?: 'posts' | 'images'
}

// Only accepted moves train the prediction. Crossing into a new post resets
// the horizontal direction, even when resuming in the middle of an album.
export function advance(travel: Travel, from: number, to: number, postDelta: number, now = performance.now()): Travel {
  const axis = postDelta ? 'posts' : 'images'
  const direction = (postDelta || to - from) > 0 ? 1 : -1
  const repeated = axis === travel.last && travel[axis] === direction
  return {
    at: now,
    rapid: repeated && travel.at !== undefined && now - travel.at <= swipeTiming.duration * 2,
    posts: postDelta ? direction : travel.posts,
    images: postDelta ? 1 : direction,
    last: axis,
    intent: repeated ? axis : undefined
  }
}

export function mediaWindow(catalog: PostIndex, index: number, opened: ReadonlyMap<string, string>, travel: Travel) {
  const post = catalog.postOf[index]
  const previous = catalog.resume(post - 1, opened)
  const next = catalog.resume(post + 1, opened)
  const left = catalog.image(index, -1)
  const right = catalog.image(index, 1)
  function neighbor(axis: 'x' | 'y', dir: Direction) {
    if (axis === 'x') return dir === 1 ? right : left
    return dir === 1 ? next : previous
  }
  const at = (i: number | null) => i === null ? undefined : catalog.media[i]
  // Count posts, not gallery members. Navigation still uses the immediate
  // neighbours; a media prediction can look past a different kind of post.
  const rapid = travel.rapid && travel.intent === 'posts'
  const videos: Post[] = []
  const photos: Post[] = []
  for (let step = 1; step <= (rapid ? 8 : 4); step++) {
    const item = at(catalog.resume(post + travel.posts * step, opened))
    if (!item) break
    if (!item.embedUrl) {
      if (photos.length < (rapid ? 5 : 3)) photos.push(item)
    } else if (videos.length < (rapid ? 4 : 3) && videoSource(item.embedUrl)) videos.push(item)
  }
  return {
    videos, photos,
    current: catalog.media[index], neighbor,
    ahead: at(neighbor('y', travel.posts)),
    catalog, index, travel
  }
}
export type MediaWindow = ReturnType<typeof mediaWindow>
