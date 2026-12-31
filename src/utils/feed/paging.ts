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

export function needsPage(bottom: number | null, viewport: number, postCount: number, compact = false) {
  return !postCount || (bottom !== null && bottom < viewport * (compact ? 3 : 8))
}

/** Both arguments count posts, independent of grid mode and gallery position. */
export function nearViewerEnd(post: number | null, count: number) {
  return post !== null && post >= 0 && post < count && count - post <= 3
}

export function viewerEdge(phase: PagePhase, busy: RequestKind, atLastPost: boolean) {
  if (!atLastPost) return 'away'
  if (busy === 'next' && phase !== 'ended') return 'loading'
  return phase
}
