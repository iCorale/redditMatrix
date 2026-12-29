import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import {
  clipsFrom,
  conditions,
  journey,
  link,
  networks,
  quantiles,
  revisions,
  tableRow,
  writeReport
} from './report.mjs'

const dir = process.argv[2]
const last = Number(process.argv[3] ?? 6)
const stats = seq =>
  quantiles(seq)
    .map(x => Math.round(x * 100) / 100)
    .join('/')

const table = [
  '| 内核 | 条件 | 版本 | 已备 | 原预热节点前进 | 首帧 ms | 连续帧前进 ms | 松手后转圈 | 前进后有等待事件 | 赋地址次数 | 服务器发出 MiB | 中断趟次 / 全部尝试 |',
  '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
]
const results = {}
const files = readdirSync(dir)
for (const { engine, profile, version, key } of conditions()) {
  const aborted = files
    .filter(
      filename =>
        filename.startsWith(key + '-') &&
        filename.endsWith('.failed') &&
        Number(filename.slice(key.length + 1).split('.')[0]) > 0
    )
    .map(filename => {
      const body = readFileSync(join(dir, filename), 'utf8')
      const clips = clipsFrom(body, true)
      return { filename, clips, failed: body.match(/^\s+(assert\..*)$/m)?.[1] }
    })
  const set = []
  for (let i = 1; i <= last; i++) {
    const name = join(dir, key + '-' + i + '.log')
    if (!existsSync(name)) break
    const raw = readFileSync(name, 'utf8')
    if (!raw.includes('ℹ fail 0')) break
    const { summary, clips, events } = journey(raw)
    assert.equal(summary.engine, engine)
    assert.equal(summary.profile, profile)
    assert.deepEqual(
      [summary.alive, summary.playing, summary.jobs, summary.pending, summary.peakPlaying],
      [0, 0, 0, 0, 1]
    )
    assert.deepEqual(
      clips.map(c => c.id),
      [1, 2, 3, 4, 5, 6, 7, 8]
    )
    const changes = clips.slice(1)
    const liveStats = events.reduce(
      (acc, [at, event, id, , view, , current]) => {
        if (event === 'waiting' && current > 0) acc.positiveWaits++
        if (event === 'drop' && id > view && at < clips[7].at + 3600) acc.preempt++
        if (event === 'create') {
          acc.created[id] = (acc.created[id] ?? 0) + 1
          if (acc.created[id] > 1) acc.repeated++
        }
        return acc
      },
      { positiveWaits: 0, preempt: 0, repeated: 0, created: {} }
    )
    assert.equal(summary.warm, changes.filter(x => x.warm).length)
    assert.equal(summary.origin, changes.filter(x => x.pred === x.active).length)
    set.push({
      ...summary,
      ...liveStats,
      warmOrigin: changes.filter(x => x.warm && x.pred === x.active).length,
      waits: changes.filter(c => c.waits > 0).length,
      drift: clips.map(c => c.duration - 4000),
      first: clips[0].frame,
      drops: clips.map(c => c.rewinds),
      rateGood: clips.filter(c => c.speed === 1.5).length
    })
  }
  if (!set.length) continue
  const sum = k => set.reduce((a, c) => a + c[k], 0)
  const dist = k => stats(set.flatMap(s => s[k]))
  const n = set.length * 7
  results[key] = {
    n,
    samples: set.length,
    aborted,
    attempts: set.length + aborted.length,
    frame: dist('frames'),
    motion: dist('progress'),
    warm: sum('warm'),
    origin: sum('origin'),
    warmOrigin: sum('warmOrigin'),
    freshSpinners: set.flatMap(s => s.spins).filter(Boolean).length,
    waits: sum('waits'),
    mutedWithoutWorklet: sum('mutedWithoutWorklet'),
    speed: sum('rateGood'),
    backsteps: set.flatMap(s => s.drops).filter(Boolean).length,
    starts: dist('first'),
    maxSources: Math.max(...set.map(x => x.peak)),
    peakPlaying: Math.max(...set.map(x => x.peakPlaying)),
    assignments: dist('assignments'),
    requests: dist('requests'),
    fetches: dist('fullFetches'),
    serverMiB: stats(set.map(x => x.bytes / 1048576)),
    repeated: set.map(s => s.repeated),
    positiveWaits: set.map(s => s.positiveWaits),
    avgBytes: Math.round(sum('bytes') / set.length),
    drift: dist('drift'),
    journeys: set
  }
  const s = results[key]
  table.push(
    tableRow([
      engine,
      networks[profile],
      revisions[version],
      s.warm + '/' + n,
      s.origin + '/' + n,
      s.frame,
      s.motion,
      s.freshSpinners,
      s.waits,
      s.assignments,
      s.serverMiB,
      aborted.length + '/' + s.attempts
    ])
  )
}
table.push(
  '',
  '时间、赋址与发送量列为完成各趟的中位数 / P95 / 最大值。每趟 8 条视频，计时取 7 次换帖，首开与预热不计。最后一列单列正式尝试中断数与总数。'
)
for (const [k, v] of Object.entries(results))
  for (const run of v.aborted)
    table.push(
      '',
      k +
        ' ' +
        link(run.filename) +
        (run.clips.length ? ' 在第 ' + run.clips.length + ' 个检查点中止。' : ' 在第一条检查前中止。') +
        (run.failed || '详见原始日志。')
    )
console.log(table.join('\n'))
writeReport(dir, 'stats', results, table, { table: 'table' })
