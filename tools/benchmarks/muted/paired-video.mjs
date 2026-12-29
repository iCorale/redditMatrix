import assert from 'node:assert/strict'
import { readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { firstBuild, labels, percentiles, readPair } from './samples.mjs'

function stats(samples) {
  const dist = key => percentiles(samples.map(sample => sample[key]))
  return {
    n: samples.length,
    frame: dist('frameMs'),
    advance: dist('advanceMs'),
    reveal: dist('revealMs'),
    top: dist('topMs'),
    gap: dist('gapMs'),
    ranges: dist('ranges'),
    spinners: samples.filter(sample => sample.visibleSpinner).length,
    scripts: [...new Set(samples.flatMap(sample => sample.chunks))].sort()
  }
}

function compare(series, mode) {
  const groups = {
    release: series.map(rounds => rounds[0]),
    reverse: series.map(rounds => rounds[1]),
    combined: series.map(rounds => rounds.flat()),
    oldFirst: series.map(rounds => firstBuild(rounds, 'base')),
    newFirst: series.map(rounds => firstBuild(rounds, 'trial'))
  }
  const result = {}
  for (const [name, selected] of Object.entries(groups)) {
    const [base, trial] = selected.map(batch => stats(batch.flat().filter(sample => sample.mode === mode)))
    assert.equal(base.n, name === 'combined' ? 60 : 30)
    assert.equal(base.n, trial.n)
    if (mode === 'off') assert.deepEqual(base.scripts, trial.scripts)
    result[name] = { base, trial }
  }
  return result
}

const root = process.argv[2]
const all = {}
const failures = ['release', 'reverse'].flatMap(batch =>
  readdirSync(join(root, batch)).filter(file => file.endsWith('.failed')).map(file => batch + '/' + file))
failures.push(...readdirSync(root).filter(file => /^(first|target)-only\.log\..*\.failed$/.test(file)))
const table = [
  '| 内核 | 测量 | 样本 / 版 | 首帧旧 | 首帧新 | 连续帧前进旧 | 连续帧前进新 | 撤盖旧 | 撤盖新 | 转圈旧 / 新 |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'
]
for (const engine of ['webkit', 'chromium']) {
  const series = readPair(root, engine)
  for (const [mode, title] of Object.entries(labels)) {
    const results = compare(series, mode)
    all[engine + '-' + mode] = results
    const { base, trial } = results.combined
    const columns = [
      engine, title, base.n,
      ...['frame', 'advance', 'reveal'].flatMap(key => [base[key].join('/'), trial[key].join('/')]),
      base.spinners + ' / ' + trial.spinners
    ]
    table.push('| ' + columns.join(' | ') + ' |')
  }
}
table.push('', '表内只统计完成的正式样本。图片和静音对照包含预热在内共中断或失败 ' + failures.length + ' 次。')
for (const file of failures) table.push('- [' + file + '](' + file + ')')
writeFileSync(join(root, 'video-pair.json'), JSON.stringify(all, null, 2))
writeFileSync(join(root, 'video-pair.md'), table.join('\n') + '\n')
console.log(table.join('\n'))
