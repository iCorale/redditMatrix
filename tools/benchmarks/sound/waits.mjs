import assert from 'node:assert/strict'
import { completedJourneys, distribution, revisions, tableRow, writeReport } from './report.mjs'

const dir = process.argv[2]
const outcomes = {}
for (const { key, run, summary, events, clips } of completedJourneys(dir)) {
  const set = (outcomes[key] ??= {
    trips: 0,
    waits: [],
    after: [],
    unpaired: [],
    repeated: [],
    removed: [],
    spin: 0,
    quiet: 0,
    worklet: 0,
    normal: 0
  })
  set.trips++
  for (const c of clips) {
    if (!c.muted) set.normal++
    else if (c.enabled === false) set.worklet++
    else set.quiet++
    if (c.spins > 0) set.spin++
  }
  const seen = new Set()
  let lastWait
  for (const [stamp, evt, id, , current, ready, time, range, active] of events) {
    if (evt === 'create') {
      if (seen.has(id)) set.repeated.push({ run, id, stamp })
      seen.add(id)
    }
    if (evt === 'drop' && id > current && stamp < clips.at(-1).at + 3600) {
      set.removed.push({
        run,
        id,
        stamp,
        current,
        ready,
        time,
        range,
        active,
        afterWait: lastWait?.id === current ? stamp - lastWait.stamp : null
      })
    }
    if (evt !== 'waiting') continue
    const c = clips[id - 1]
    assert.ok(c && id === current)
    const later = events.find(([at, type, vid]) => vid === id && at >= stamp && type === 'playing')
    const entry = {
      run,
      id,
      stamp,
      time,
      range,
      afterMotion: stamp - Math.round(c.at) - c.advance,
      ms: later ? later[0] - stamp : null
    }
    if (!later) set.unpaired.push(entry)
    else set.waits.push(entry)
    lastWait = entry
  }
  for (const c of clips) {
    if (!c.waits) continue
    const spans = set.waits.concat(set.unpaired).filter(e => e.run === run && e.id === c.id)
    assert.ok(spans.length >= c.waits)
    set.after.push(...spans.slice(-c.waits))
  }
  assert.equal(summary.mutedWithoutWorklet, clips.filter(x => x.muted && x.enabled !== false).length)
}
const lines = [
  '# 等待信号和预热释放',
  '',
  '每行按每组 6 趟统计，含首开。等待间隔从当前元素的 waiting 到下一次 playing，以毫秒报告中位数、P95、最大值。没有配对的事件另列。转圈按出现过提示的视频条数计。所有时刻均为浏览器事件，不能据此推断扬声器的实际间断时长。',
  '',
  '| 内核与条件 | 趟数 | 等待事件 | 已前进后等待 | 已前进后间隔 | 未配对 | 转圈条数 | 多次赋址的额外次数 | 原生开声 | 独立音轨状态 | 意外静音 |',
  '|---|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|'
]
for (const [key, x] of Object.entries(outcomes)) {
  lines.push(
    tableRow([
      key,
      x.trips,
      x.waits.length + x.unpaired.length,
      x.after.length,
      distribution(x.after.map(r => r.ms)),
      x.unpaired.length,
      x.spin,
      x.repeated.length,
      x.normal,
      x.worklet,
      x.quiet
    ])
  )
}
lines.push(
  '',
  'base 为 ' +
    revisions.base +
    '，trial 为 ' +
    revisions.trial +
    '。normal 为本地，slow 为 8 Mbps 与 80 ms。声音状态以每条停留结束时的原生静音和音轨启用标志为代理。'
)
writeReport(dir, 'waits', outcomes, lines, { indent: 2 })
console.log(lines.join('\n'))
