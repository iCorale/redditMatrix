import { readdir, readFile, appendFile } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { gzipSync } from 'node:zlib'
import { assetReferences } from './check-assets.mjs'
import baseline from './size-baseline.json' with { type: 'json' }

const kib = bytes => (bytes / 1024).toFixed(2)
const limits = { entry: 55, app: 140, decoder: 80, total: 220 }
const names = { entry: '入口', app: '应用', decoder: '解码器', total: '合计' }

export function budgetStatus(bytes, limit) {
  if (bytes > limit) return '超出'
  if (bytes * 100 >= limit * 95) return '审查增长'
  return bytes * 100 >= limit * 90 ? '提示' : '正常'
}

// Both enforced sizes and observed journeys compare unrounded bytes.
export function budgetTable(items) {
  const rows = ['| 项目 | gzip KiB | 上限 KiB | 使用率 | 状态 |', '|---|---:|---:|---:|---|']
  for (const [name, bytes, limit] of items) {
    const max = limit * 1024
    rows.push(`| ${name} | ${kib(bytes)} | ${limit} | ${(bytes * 100 / max).toFixed(2)}% | ${budgetStatus(bytes, max)} |`)
  }
  return rows.join('\n') + '\n'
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

export function checkSize(result) {
  const errors = []
  for (const [key, limit] of Object.entries(limits)) {
    const bytes = result[key]
    if (!Number.isSafeInteger(bytes) || bytes < 0) throw Error('Missing size for ' + key)
    if (bytes > limit * 1024) errors.push(key[0].toUpperCase() + key.slice(1) + ' gzip exceeds ' + limit + ' KiB')
  }
  if (errors.length) throw Error(errors.join(' · '))
}

if (import.meta.main) {
  const result = await measureAssets(process.argv[2] || 'dist-pages')
  const summary = budgetTable(Object.entries(limits).map(([key, limit]) => [names[key], result[key], limit]))
  const rows = ['| 模块 | gzip KiB | 占比 | Δ KiB |', '|---|---:|---:|---:|']
  for (const [name, bytes, delta] of moduleChanges(result.sizes, baseline.modules)) {
    rows.push(`| \`${name}\` | ${kib(bytes)} | ${(100 * bytes / result.total).toFixed(1)}% | ${delta > 0 ? '+' : ''}${kib(delta)} |`)
  }
  const report = ['### 构建体积 · 硬预算', summary, '### 模块增减 · ' + baseline.label, rows.join('\n'), result.table].join('\n\n') + '\n'
  console.log(report)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report)
  checkSize(result)
}
