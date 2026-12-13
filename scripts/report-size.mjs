import { readdir, readFile, appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { gzipSync } from 'node:zlib'

const assets = join(process.argv[2] || 'dist-pages', 'assets')
const files = (await readdir(assets)).filter(file => /\.(js|css|wasm)$/.test(file)).sort()
if (!files.some(file => file.endsWith('.js'))) throw new Error('No built JavaScript assets')
const kib = bytes => (bytes / 1024).toFixed(2)
const rows = ['| Asset | KiB | gzip KiB |', '|---|---:|---:|']
let bytes = 0, compressed = 0
for (const file of files) {
  const body = await readFile(join(assets, file))
  const gzip = gzipSync(body).byteLength
  bytes += body.byteLength
  compressed += gzip
  rows.push('| ' + file + ' | ' + kib(body.byteLength) + ' | ' + kib(gzip) + ' |')
}
rows.push('| All chunks | ' + kib(bytes) + ' | ' + kib(compressed) + ' |')
const table = rows.join('\n') + '\n'
console.log(table)
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, table)
