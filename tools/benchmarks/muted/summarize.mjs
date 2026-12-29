import assert from 'node:assert/strict'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { labels, readGroups, rounded, versions } from './samples.mjs'

function summarize(samples, mode) {
  assert.equal(samples.length, 30)
  const result = {}
  for (const [key, value] of Object.entries(samples[0])) {
    if (typeof value !== 'number' || key === 'index') continue
    const [median, p95, max] = rounded(samples.map(sample => sample[key]))
    result[key] = { n: samples.length, median, p95, max }
  }
  if (mode !== 'ux') {
    result.spun = samples.filter(sample => sample.visibleSpinner).length
    result.chunks = [...new Set(samples.flatMap(sample => sample.chunks))].sort()
  }
  return result
}

const dir = process.argv[2]
const logs = readdirSync(dir).filter(file => /-(?:base|trial)-\d+\.log$/.test(file))
const rows = {}
for (const suite of ['ux', 'webkit', 'chromium']) {
  if (!logs.some(file => file.startsWith(suite + '-'))) continue
  for (const version of versions) {
    const records = readGroups(dir, suite, version).flat()
    for (const mode of suite === 'ux' ? ['ux'] : Object.keys(labels)) {
      const name = suite === 'ux' ? suite : suite + '-' + mode
      const samples = records.filter(row => (row.mode ?? 'ux') === mode)
      rows[name] ??= {}
      rows[name][version] = summarize(samples, mode)
    }
  }
}
assert.ok(Object.keys(rows).length, 'No benchmark logs in ' + dir)

const summary = []
const format = stats => [stats.median, stats.p95, stats.max].join('/')
for (const [name, metrics] of Object.entries(rows)) {
  for (const [key, base] of Object.entries(metrics.base)) {
    if (base?.n === 30) summary.push(`| ${name} | ${key} | ${format(base)} | ${format(metrics.trial[key])} |`)
  }
}
console.log(summary.join('\n'))
const heading = '| 场景 | 指标 | 原版 中位/P95/最大 | 本次 中位/P95/最大 |\n|---|---|---|---|\n'
writeFileSync(join(dir, 'stats.json'), JSON.stringify(rows, null, 2))
writeFileSync(join(dir, 'table.md'), heading + summary.join('\n') + '\n')
