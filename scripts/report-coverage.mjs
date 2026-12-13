import { appendFile, readFile } from 'node:fs/promises'

const { total } = JSON.parse(await readFile('coverage/coverage-summary.json', 'utf8'))
const metrics = ['lines', 'functions', 'branches']
const summary = metrics.map(name => {
  const { covered, total: count, pct } = total[name]
  if (!count || !covered) throw Error('Missing core coverage for ' + name)
  return name + ' ' + pct + '% (' + covered + '/' + count + ')'
}).join(' · ')
const message = 'Core tests, src/**/*.ts only (excludes Svelte templates and browser tests) — ' + summary
console.log(message)
if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, message + '\n\n')
