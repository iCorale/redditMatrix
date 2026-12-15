import type { Post } from '../feed/model'
import { dropSource } from '../actions'
import { warmPhoto } from '../photo/photos'

// Only look at media already in the listing. Never open a second player
// or start pagination. A quick swipe cancels the delay before any transfer.
export function prepareNeighbors(image?: Post, post?: Post) {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
  if ((!image && !post) || connection?.saveData) return
  const controller = new AbortController()
  const { signal } = controller
  let poster: HTMLImageElement | undefined
  const timer = setTimeout(async () => {
    if (image) await warmPhoto(image.fullUrl ?? image.url, signal)
    if (!post || signal.aborted) return
    if (!post.embedUrl) {
      await warmPhoto(post.fullUrl ?? post.url, signal)
    } else if (post.url) {
      poster = new Image()
      poster.referrerPolicy = 'no-referrer'
      poster.decoding = 'async'
      poster.fetchPriority = 'low'
      poster.src = post.url
    }
  }, 140)
  return () => {
    clearTimeout(timer)
    controller.abort()
    if (poster) dropSource(poster)
  }
}
