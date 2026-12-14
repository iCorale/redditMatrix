// The outcome belongs to the retained list. An in-flight refresh can coexist
// with any outcome, including a previously exhausted list.
export type PagePhase = 'ready' | 'failed' | 'repeated' | 'ended' | 'paused'
export type RequestKind = 'next' | 'refresh' | null
export type PageIntent = 'auto' | 'gesture' | 'edge' | 'refresh'

export function canLoadPage(phase: PagePhase, busy: RequestKind, intent: PageIntent) {
  if (intent === 'refresh') return busy !== 'refresh'
  if (busy || phase === 'ended') return false
  return intent !== 'auto' || phase === 'ready'
}

export function needsPage(bottom: number | null, viewport: number, postCount: number) {
  return !postCount || (bottom !== null && bottom < viewport * 8)
}

/** True when the open image belongs to one of the last few posts, not the last few cards. */
export function nearViewerEnd(posts: readonly { postName: string }[], index: number | null) {
  if (index === null || index < 0 || index >= posts.length) return false
  const name = posts[index].postName
  const tail: string[] = []
  for (let i = posts.length - 1; i >= 0 && tail.length < 3; i--) {
    if (tail.at(-1) !== posts[i].postName) tail.push(posts[i].postName)
  }
  return tail.includes(name)
}

export function viewerEdge(phase: PagePhase, busy: RequestKind, atLastPost: boolean) {
  if (!atLastPost) return 'away'
  if (busy === 'next' && phase !== 'ended') return 'loading'
  return phase
}
