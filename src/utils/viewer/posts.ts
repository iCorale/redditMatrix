export type PostSpan = { start: number; end: number; at: number; count: number }

export function postSpan(posts: readonly { postName: string }[], index: number): PostSpan | null {
  const name = posts[index]?.postName
  if (!name) return null
  let start = index
  let end = index
  while (start > 0 && posts[start - 1].postName === name) start--
  while (end < posts.length - 1 && posts[end + 1].postName === name) end++
  return { start, end, at: index - start + 1, count: end - start + 1 }
}

export function stepImage(posts: readonly { postName: string }[], index: number, dir: -1 | 1) {
  const span = postSpan(posts, index)
  if (!span) return null
  const next = index + dir
  return next >= span.start && next <= span.end ? next : null
}

/**
 * Forward enters the first image of the next post.
 * Back returns to the image that was open, or the first image if it was never opened.
 */
export function stepPost(
  posts: readonly { postName: string; id: string }[],
  index: number,
  dir: -1 | 1,
  opened: ReadonlyMap<string, string>
) {
  const span = postSpan(posts, index)
  if (!span) return null
  const edge = dir > 0 ? span.end + 1 : span.start - 1
  if (edge < 0 || edge >= posts.length) return null
  const dest = postSpan(posts, edge)
  if (!dest) return null
  if (dir < 0) {
    const saved = opened.get(posts[edge].postName)
    if (saved) {
      for (let i = dest.start; i <= dest.end; i++) if (posts[i].id === saved) return i
    }
  }
  return dest.start
}

export function onLastPost(posts: readonly { postName: string }[], index: number) {
  const last = posts.at(-1)
  const current = posts[index]
  return !!last && !!current && current.postName === last.postName
}
