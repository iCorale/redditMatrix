/** A direct video file the lightbox can play. Host and rating are not filtered. */
export function videoSource(link: string): string | null {
  let url: URL
  try {
    url = new URL(link)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  if (!/\.(mp4|webm)$/i.test(url.pathname)) return null
  return url.href
}
