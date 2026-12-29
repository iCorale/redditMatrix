import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { firstBuild, readPair, rounded } from './samples.mjs'

const dir = process.argv[2]
const data = readPair(dir, 'ux')
const groups = {
  round1: data.map(rounds => rounds[0]),
  round2: data.map(rounds => rounds[1]),
  combined: data.map(rounds => rounds.flat()),
  firstBase: data.map(rounds => firstBuild(rounds, 'base')),
  firstTrial: data.map(rounds => firstBuild(rounds, 'trial'))
}

const rows = {}
for (const [name, selected] of Object.entries(groups)) {
  const stats = {}
  const pair = selected.map(batch => batch.flat())
  for (const samples of pair) assert.equal(samples.length, name === 'combined' ? 60 : 30)
  for (const metric of Object.keys(pair[0][0])) {
    const values = pair.map(samples => rounded(samples.map(sample => sample[metric])))
    stats[metric] = values
    console.log(name, metric, values.map(list => list.join('/')).join(' → '))
  }
  rows[name] = stats
}
writeFileSync(join(dir, 'ux-pair.json'), JSON.stringify(rows, null, 2))
