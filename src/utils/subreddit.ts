const NAME = /^[A-Za-z0-9_]{2,21}$/

/** Accept only a complete name or the first /r/name segment of a Reddit URL. */
export function subredditFrom(input: string): string {
  const text = input.trim()
  const bare = text.replace(/\/+$/, '')
  if (NAME.test(bare)) return bare
  // Check the hostname and the entire name, never a prefix of a multireddit or a nested link.
  const match = /^(?:(?:https?:\/\/)?(?:[a-z0-9-]+\.)*reddit\.com\/|\/?)r\/([^/?#]+)(?:[/?#].*)?$/i.exec(text)
  return match && NAME.test(match[1]) ? match[1] : ''
}

/** A stable hue for a name, so a subreddit without an avatar keeps its colour. */
export function hueFor(name: string): number {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) | 0
  return Math.abs(hash) % 360
}
