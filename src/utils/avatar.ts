// Render a single frame. Keeping only this local image lets the homepage open
// offline and prevents a GIF or animated WebP from playing in the history row.
async function snapshot(url: string, signal: AbortSignal): Promise<string> {
  const res = await fetch(url, { signal, credentials: 'omit', referrerPolicy: 'no-referrer' })
  if (!res.ok) throw Error('Avatar unavailable')
  const image = new Image()
  image.src = URL.createObjectURL(await res.blob())
  try {
    await image.decode()
    const side = Math.min(152, image.naturalWidth, image.naturalHeight)
    if (!side) throw Error('Empty avatar')
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = side
    const ctx = canvas.getContext('2d')
    if (!ctx) throw Error('Canvas unavailable')
    const edge = Math.min(image.naturalWidth, image.naturalHeight)
    ctx.drawImage(image, (image.naturalWidth - edge) / 2, (image.naturalHeight - edge) / 2,
      edge, edge, 0, 0, side, side)
    return canvas.toDataURL('image/webp', 0.84)
  } finally {
    URL.revokeObjectURL(image.src)
  }
}

/** Empty means a confirmed default icon. On network failure keep the previous snapshot. */
export async function fetchAvatar(name: string, signal: AbortSignal): Promise<string | null> {
  const response = await fetch(
    `https://www.reddit.com/r/${encodeURIComponent(name)}/related.json?fields=icon`, { signal }
  )
  if (!response.ok || signal.aborted) return null
  const { icons } = await response.json()
  if (!Array.isArray(icons)) return null
  if (!icons.length) return ''
  for (const url of icons.slice(0, 2)) {
    if (signal.aborted) return null
    if (typeof url !== 'string' || !/^https:\/\/(?:styles|[ab]\.thumbs)\.redditmedia\.com\//i.test(url)) continue
    try {
      return await snapshot(url, signal)
    } catch {
      // Try the community's older icon when the primary image cannot be read.
    }
  }
  return null
}
