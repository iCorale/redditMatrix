import { readdir, readFile, appendFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { assetReferences } from './check-assets.mjs'

const kib = bytes => (bytes / 1024).toFixed(2)
const limits = { entry: 55 * 1024, total: 205 * 1024 }

export async function measureAssets(root) {
  const html = await readFile(join(root, 'index.html'), 'utf8')
  const references = assetReferences(html).map(url => new URL(url, 'https://matrix.invalid').pathname)
  const entry = new Set(references.filter(path => /\.(js|css)$/.test(path)).map(path => path.split('/assets/').at(-1)))
  if (![...entry].some(name => name.endsWith('.js'))) throw Error('Missing JavaScript entry')
  const assets = join(root, 'assets')
  const files = (await readdir(assets, { recursive: true })).filter(file => /\.(js|css|wasm)$/.test(file)).sort()
  const rows = ['| Asset | KiB | gzip KiB |', '|---|---:|---:|']
  let bytes = 0, compressed = 0, initial = 0
  for (const file of files) {
    const body = await readFile(join(assets, file))
    const gzip = gzipSync(body).byteLength
    bytes += body.byteLength
    compressed += gzip
    if (entry.delete(file.split(sep).join('/'))) initial += gzip
    rows.push('| ' + file + ' | ' + kib(body.byteLength) + ' | ' + kib(gzip) + ' |')
  }
  if (entry.size) throw Error('Missing entry assets: ' + [...entry].join(', '))
  rows.push('| All chunks | ' + kib(bytes) + ' | ' + kib(compressed) + ' |')
  return { entry: initial, total: compressed, table: rows.join('\n') + '\n' }
}

export function checkSize({ entry, total }) {
  if (entry > limits.entry) throw Error('Entry gzip exceeds ' + kib(limits.entry) + ' KiB')
  if (total > limits.total) throw Error('Total gzip exceeds ' + kib(limits.total) + ' KiB')
}

if (import.meta.main) {
  const result = await measureAssets(process.argv[2] || 'dist-pages')
  const summary = ['entry', 'total'].map(key =>
    key + ' ' + kib(result[key]) + ' / ' + kib(limits[key]) + ' KiB').join(' · ')
  const report = result.table + '\nGzip budgets — ' + summary + '\n'
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report)
  checkSize(result)
}
