import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { link, tableRow, writeReport } from './report.mjs'

const dir = process.argv[2]
const rows = JSON.parse(readFileSync(join(dir, 'pressure.json')))
const lines = [
  '# 每趟连滑里的释放与重新赋址',
  '',
  '[全部释放](pressure.md) · [逐事件记录](pressure.json) · [整趟结果](table.md)',
  '',
  '同一地址在不同元素上重新设置 src 记为重复赋址。下面按上一次清除地址时的前台首段缓冲余量分组，单位为实际速度下的秒。首段结束减当前时间后按当时选定的 1.5× 折算，近似值取整到毫秒，接近边界时可能跨组。这里只分析事件发生的条件。完整短片、多个区间及未读到区间时应用会另外判断。',
  '',
  '连续波动列按当前条和预测地址分组，同一条播放期间对同一个未来地址至少有两次配对的释放与重新赋址时，记下属于这种组合的所有重复次数。这个计数与余量列重叠。同一元素内的分段请求不会计入。服务器发送量包括后台预热和独立音轨，不能由赋址次数直接推算。',
  '',
  '| 引擎 · 条件 · 构建 | 趟 | 赋址 | 重复 | <0.5 | 0.5 至 <2 | 2 至 <5.9 | 5.9 至 6.1 | >6.1 | 余量未知 | 连续波动 | 请求 | MiB |',
  '|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
]
function bin(ms) {
  if (ms === undefined) return 5
  if (ms < 500) return 0
  if (ms < 2000) return 1
  if (ms < 5900) return 2
  if (ms <= 6100) return 3
  return 4
}

const report = {}
for (const [key, r] of Object.entries(rows)) {
  const trials = (report[key] = [])
  for (let i = 0; i < r.n; i++) {
    const repeat = r.repeated.filter(x => Number(x.run) === i + 1)
    const bins = [0, 0, 0, 0, 0, 0]
    const keyCounts = {}
    for (const x of repeat) {
      const t = x.released?.approxEndMs
      const label = [x.released?.now, x.id].join('/')
      if (x.released) keyCounts[label] = (keyCounts[label] ?? 0) + 1
      bins[bin(t)]++
    }
    const oscillations = Object.values(keyCounts)
      .filter(c => c >= 2)
      .reduce((a, b) => a + b, 0)
    const volume = r.bytes[i] / 1048576
    assert.equal(repeat.length, r.assign[i] - r.unique[i])
    const entry = {
      n: i + 1,
      assign: r.assign[i],
      repeat: repeat.length,
      bins,
      oscillations,
      requests: r.requests[i],
      volume
    }
    trials.push(entry)
    lines.push(
      tableRow([
        link(key + '-' + entry.n + '.log', key),
        entry.n,
        entry.assign,
        entry.repeat,
        ...bins,
        oscillations,
        entry.requests,
        volume.toFixed(2)
      ])
    )
  }
  console.log(
    key,
    trials.length,
    'total',
    trials.reduce((n, x) => n + x.repeat, 0),
    'bins',
    trials.reduce((a, x) => a.map((v, i) => v + x.bins[i]), [0, 0, 0, 0, 0, 0]).join('/'),
    'multi',
    trials.map(x => x.oscillations).join('/'),
    'requests',
    trials.map(x => x.requests).join('/'),
    'MiB',
    trials.map(x => x.volume.toFixed(1)).join('/')
  )
}
writeReport(dir, 'levels', report, lines)
