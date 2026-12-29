import assert from 'node:assert/strict'
import { completedJourneys, quantiles, revisions, tableRow, writeReport } from './report.mjs'

const dir = process.argv[2]
const rows = {}
for (const { key, run, summary, events, clips } of completedJourneys(dir)) {
  const row = (rows[key] ??= {
    n: 0,
    assign: [],
    unique: [],
    repeated: [],
    drops: [],
    peak: 0,
    peakPlaying: 0,
    bytes: [],
    requests: [],
    active: [],
    prep: [],
    waits: []
  })
  const ids = new Set()
  const released = new Map()
  const before = row.repeated.length
  assert.equal(events.filter(e => e[1] === 'create').length, summary.assignments)
  for (const [at, kind, id, node, now, ready, pos, end, count] of events) {
    if (kind === 'drop' && id > now && now > 0 && at < clips.at(-1).at + 3600) {
      const video = clips[now - 1]
      const data = { run, id, node, now, at, ready, pos, end, count, since: Math.round(at - video.at) }
      // Only the first range end was sampled. Playback also accounts for loops and gaps.
      if (end !== null) data.approxEndMs = Math.round(Math.max(0, end - pos) / video.speed)
      row.drops.push(data)
      released.set(id, data)
    }
    if (kind !== 'create') continue
    if (ids.has(id)) {
      const r = released.get(id)
      row.repeated.push({ run, id, node, at, released: r, delay: r ? at - r.at : null })
    }
    released.delete(id)
    ids.add(id)
  }
  assert.equal(row.repeated.length - before, summary.assignments - ids.size)
  row.n++
  row.assign.push(summary.assignments)
  row.unique.push(ids.size)
  row.peak = Math.max(row.peak, summary.peak)
  row.peakPlaying = Math.max(row.peakPlaying, summary.peakPlaying)
  row.bytes.push(summary.bytes)
  row.active.push(summary.origin)
  row.prep.push(summary.warm)
  row.waits.push(summary.interrupted)
  row.requests.push(summary.requests)
}
function bounds(list) {
  if (!list.length) return '—'
  const min = Math.min(...list)
  const max = Math.max(...list)
  return min === max ? String(min) : min + '–' + max
}
const median = list => (list.length ? quantiles(list)[0] : '—')

const lines = [
  '# 同一次连续浏览里的重复赋址',
  '',
  '对同一趟、同一视频地址，第 2 次及以后的 src 写入计入重复。另查先前的移除事件。下表的释放和再次设置只涉及未来的视频，未把用户回看、音轨获取或浏览器的 Range 请求算作重复赋址。每趟停留结束时前台速率都为 1.5×。',
  '',
  '| 内核和条件 | 趟数 | 每趟不同地址 | 每趟赋址 | 额外赋址总计 | 能配对到前方释放 | 释放时首段余量低于 2 秒 | 其中低于 0.5 秒 | 再次赋址间隔中位数 ms | 同时有源峰值 | 播放峰值 |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
]
for (const [key, r] of Object.entries(rows)) {
  const paired = r.repeated.filter(x => x.released)
  const low = paired.filter(x => x.released.approxEndMs < 2000)
  const empty = paired.filter(x => x.released.approxEndMs < 500)
  lines.push(
    tableRow([
      key,
      r.n,
      bounds(r.unique),
      bounds(r.assign),
      r.repeated.length,
      paired.length,
      low.length,
      empty.length,
      median(paired.map(x => x.delay)),
      r.peak,
      r.peakPlaying
    ])
  )
}
lines.push(
  '',
  'base 为 ' +
    revisions.base +
    '，trial 为 ' +
    revisions.trial +
    '。normal 为本地，slow 为共用 8 Mbps、响应头前等待 80 ms。释放时首段余量按前台第一个可播区间结束时间减当前时间，再除以 1.5 粗估，只用于描述同时发生的事件。应用还会判断正在等待、定位、是否完整循环与区间起点，不能仅从余量推断每次释放的原因。',
  '',
  '浏览器可能拆开一次加载，提前结束，也可能复用缓存。这里关闭了 HTTP 缓存。赋址次数、发送字节、是否真正前进和后台请求需要分开观察，不能按次数推算额外下载的 MB 数。'
)
writeReport(dir, 'pressure', rows, lines, { indent: 2 })
console.log(
  lines
    .slice(4)
    .filter(x => x.startsWith('| '))
    .join('\n')
)
