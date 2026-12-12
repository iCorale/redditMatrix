export type AppPath = '/' | '/settings' | `/r/${string}`

export function feedPath(subreddit: string, query = ''): AppPath {
  const search = query ? '?q=' + encodeURIComponent(query) : ''
  return `/r/${encodeURIComponent(subreddit)}${search}`
}

export interface Route {
  readonly kind: 'home' | 'feed' | 'settings' | 'missing'
  readonly subreddit: string
  readonly q: string
}

export function parseRoute(url: URL, base: string): Route {
  const missing: Route = { kind: 'missing', subreddit: '', q: '' }
  if (url.pathname === base.slice(0, -1)) return { ...missing, kind: 'home' }
  if (!url.pathname.startsWith(base)) return missing
  const path = url.pathname.slice(base.length).replace(/\/$/, '')
  if (!path || path === 'index' || path === 'index.html') return { ...missing, kind: 'home' }
  if (path === 'settings') return { ...missing, kind: 'settings' }
  if (!path.startsWith('r/')) return missing
  let subreddit: string
  try {
    subreddit = decodeURIComponent(path.slice(2))
  } catch {
    return missing
  }
  if (!/^[a-zA-Z0-9_]+$/.test(subreddit)) return missing
  return { kind: 'feed', subreddit, q: url.searchParams.get('q') ?? '' }
}
