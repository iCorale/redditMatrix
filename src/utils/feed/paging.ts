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

export function nearViewerEnd(index: number | null, count: number) {
  return index !== null && count > 0 && index >= count - 3
}

export function viewerEdge(phase: PagePhase, busy: RequestKind, index: number, count: number) {
  if (!count || index !== count - 1) return 'away'
  if (busy === 'next' && phase !== 'ended') return 'loading'
  return phase
}
