import { appendFile, readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

// Ratchet these floors up as core coverage improves. Check request timeouts
// and both layers of storage recovery independently.
const floors = { lines: 53, functions: 66, branches: 75 }
const critical = ['src/store/listing.svelte.ts', 'src/store/persistence.ts', 'src/store/webValue.svelte.ts']

export function checkCoverage(report) {
  const failures = []
  const results = []
  function check(label, metric, limit) {
    if (!metric?.total || !Number.isFinite(metric.pct)) {
      failures.push('Missing coverage for ' + label)
      return
    }
    const result = label + ' ' + metric.pct + '% (minimum ' + limit + '%)'
    results.push(result)
    if (metric.pct < limit) failures.push(result)
  }
  for (const [name, limit] of Object.entries(floors)) check(name, report.total?.[name], limit)
  for (const file of critical) check(file + ' lines', report[resolve(file)]?.lines, 90)
  if (failures.length) throw Error('Core coverage check failed — ' + failures.join(', '))
  return results.join(' · ')
}

if (import.meta.main) {
  const report = JSON.parse(await readFile('coverage/coverage-summary.json', 'utf8'))
  const message = 'Core tests, src/**/*.ts only (excludes Svelte templates and browser tests) — ' + checkCoverage(report)
  console.log(message)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, message + '\n\n')
}
