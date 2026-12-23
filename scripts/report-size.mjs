import { readdir, readFile, appendFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { assetReferences } from './check-assets.mjs'
import baseline from './size-baseline.json' with { type: 'json' }

const kib = bytes => (bytes / 1024).toFixed(2)
// Every page downloads the entry first. The room is deliberate: this catches a
// packaging accident, such as a bundled decoder, not a few KiB of features.
const ENTRY_LIMIT = 80
const GROWTH_NOTE = 2
const names = { entry: '入口', app: '应用', decoder: '解码器', total: '合计' }

export function sizeTable(items) {
  return ['| 项目 | gzip KiB |', '|---|---:|', ...items.map(([name, bytes]) => `| ${name} | ${kib(bytes)} |`)].join('\n') + '\n'
}

export function growthNote(bytes) {
  const change = '合计比基线 ' + (bytes > 0 ? '+' : '') + kib(bytes) + ' KiB'
  return bytes > GROWTH_NOTE * 1024 ? '**' + change + '，超过 ' + GROWTH_NOTE + ' KiB，交付时说明原因**' : change
}

// Strip Vite's eight-character hash, preserving worker names and nested paths.
function moduleName(file) {
  return file.replace(/(?:-[\w-]{8})?\.(js|css|wasm)$/, '')
}

export function moduleChanges(files, previous) {
  const current = new Map()
  for (const [file, bytes] of files) {
    const name = moduleName(file)
    current.set(name, (current.get(name) ?? 0) + bytes)
  }
  return [...new Set([...current.keys(), ...Object.keys(previous)])].map(name => {
    const bytes = current.get(name) ?? 0
    return [name, bytes, bytes - (previous[name] ?? 0)]
  }).sort((a, b) => b[1] - a[1])
}

export async function measureAssets(root) {
  const html = await readFile(join(root, 'index.html'), 'utf8')
  const references = assetReferences(html).map(url => new URL(url, 'https://matrix.invalid').pathname)
  const entry = new Set(references.filter(path => /\.(js|css)$/.test(path)).map(path => path.split('/assets/').at(-1)))
  if (![...entry].some(name => name.endsWith('.js'))) throw Error('Missing JavaScript entry')
  const assets = join(root, 'assets')
  const files = (await readdir(assets, { recursive: true })).filter(file => /\.(js|css|wasm)$/.test(file)).sort()
  const rows = ['| Asset | KiB | gzip KiB |', '|---|---:|---:|']
  const sizes = new Map()
  let bytes = 0, total = 0, initial = 0, decoder = 0
  for (const file of files) {
    const body = await readFile(join(assets, file))
    const gzip = gzipSync(body).byteLength
    const path = file.split(sep).join('/')
    sizes.set(path, gzip)
    bytes += body.byteLength
    total += gzip
    if (entry.delete(path)) initial += gzip
    if (path.endsWith('.wasm') || /(^|\/)(jpeg|png)\.worker$/.test(moduleName(path))) decoder += gzip
    rows.push('| ' + path + ' | ' + kib(body.byteLength) + ' | ' + kib(gzip) + ' |')
  }
  if (entry.size) throw Error('Missing entry assets: ' + [...entry].join(', '))
  rows.push('| All chunks | ' + kib(bytes) + ' | ' + kib(total) + ' |')
  return { entry: initial, app: total - decoder, decoder, total, sizes, table: rows.join('\n') + '\n' }
}

export function checkSize({ entry }) {
  if (!Number.isSafeInteger(entry) || entry < 0) throw Error('Missing size for entry')
  if (entry > ENTRY_LIMIT * 1024) throw Error('Entry gzip exceeds ' + ENTRY_LIMIT + ' KiB')
}

if (import.meta.main) {
  const result = await measureAssets(process.argv[2] || 'dist-pages')
  const summary = sizeTable(Object.entries(names).map(([key, name]) => [name, result[key]]))
  const previous = Object.values(baseline.modules).reduce((sum, bytes) => sum + bytes, 0)
  const rows = ['| 模块 | gzip KiB | 占比 | Δ KiB |', '|---|---:|---:|---:|']
  for (const [name, bytes, delta] of moduleChanges(result.sizes, baseline.modules)) {
    rows.push(`| \`${name}\` | ${kib(bytes)} | ${(100 * bytes / result.total).toFixed(1)}% | ${delta > 0 ? '+' : ''}${kib(delta)} |`)
  }
  const report = ['### 构建体积 · 仅入口超过 ' + ENTRY_LIMIT + ' KiB 时失败', summary, growthNote(result.total - previous), '### 模块增减 · ' + baseline.label, rows.join('\n'), result.table].join('\n\n') + '\n'
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report)
  checkSize(result)
}
