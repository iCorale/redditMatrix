export const SORTS = ['best', 'hot', 'new', 'top', 'rising'] as const
export type SortType = (typeof SORTS)[number]
export const DEFAULT_SORT: SortType = 'best'
export const TOP_RANGES = ['hour', 'day', 'week', 'month', 'year', 'all'] as const
export type TopRange = (typeof TOP_RANGES)[number]
export const DEFAULT_TOP_RANGE: TopRange = 'day'

export type Post = {
  id: string
  /**
   * Original Reddit post name (e.g. "t3_abc123"). Used as the `after` pagination
   * cursor. For gallery posts the `id` is a composite "postName_mediaId" which
   * Reddit does not accept as a cursor, so we store them separately.
   */
  postName: string
  title: string
  /** Cover or the image URL when no separate original is available. */
  url: string
  /** Original image shared by the grid and lightbox. */
  fullUrl?: string
  /** Video source link. The grid displays the cover in url. */
  embedUrl?: string
  /** Pixel size when known. The grid reserves a box before the original loads. */
  width?: number
  height?: number
  author?: string
  score?: number
  comments?: number
  /** Milliseconds since the epoch. */
  createdAt?: number
  /** Path on reddit.com, e.g. "/r/pics/comments/abc123/title/". */
  permalink?: string
}
