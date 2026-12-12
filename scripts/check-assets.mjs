import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

// Resolve references the same way as a browser, then map the public URL back
// to the build directory. A path under the wrong base fails even if it exists.
export async function checkAssets(dir, base) {
  const root = new URL(base, 'https://matrix.invalid')
  const html = await readFile(join(dir, 'index.html'), 'utf8')
  const checked = new Set()
  async function check(reference, parent = root) {
    const url = new URL(reference, parent)
    if (url.origin !== root.origin || !url.pathname.startsWith(base)) {
      throw new Error('Unexpected asset URL ' + reference + ' for base ' + base)
    }
    const path = join(dir, decodeURIComponent(url.pathname.slice(base.length)))
    const file = await stat(path)
    if (!file.isFile() || !file.size) throw new Error('Invalid asset ' + path)
    checked.add(url.pathname)
    if (url.pathname.endsWith('.webmanifest')) {
      const manifest = JSON.parse(await readFile(path, 'utf8'))
      for (const icon of manifest.icons) await check(icon.src, url)
    }
  }

  const references = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']([^"']+)["']/gi)]
  for (const [, reference] of references) await check(reference)
  for (const extension of ['.js', '.css', '.webmanifest']) {
    if (![...checked].some(path => path.endsWith(extension))) throw new Error('Missing entry ' + extension)
  }
  return checked.size
}
