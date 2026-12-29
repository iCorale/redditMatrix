import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  clipsFrom,
  conditions,
  link,
  networks,
  quantiles,
  revisions,
  tableRow,
  writeReport
} from './report.mjs'

const root = process.argv[2]
const read = filename => JSON.parse(readFileSync(join(root, filename)))
const batches = ['serial', 'order']
const measurements = batches.map(b => read(b + '/stats.json'))
const repeated = batches.map(b => read(b + '/levels.json'))
const pairs = { webkit: read('pairing.json'), chromium: read('chromium-pairing.json') }
const sum = values => values.reduce((a, b) => a + b, 0)
const fmt = (n, places = 2) => Number(n.toFixed(places))
const text = [
  '# 1.5× 开声连续换帖，两轮汇总',
  '',
  '[第一轮](serial/table.md) · [第二轮](order/table.md) · [WebKit 逐次](pairing.md) · [Chromium 逐次](chromium-pairing.md) · [汇总数据](combined.json)',
  '',
  '每行每版 12 趟正式完成，每趟 7 次换帖，合计 84 次。第一条另列，预热不计。每趟中 8 个检查点都要求 1.5×、前台仅一个播放器、没有视频错误或画面时间倒退。关闭后检查暂停、清源、焦点与未完成请求。每次松手时判断是否已备，随后记录第一帧、连续前进和真正前进的元素。时间为毫秒，依次列中位数 / P95 / 最大值。分位数从全部记录直接计算。',
  '',
  '| 内核 | 条件 | 构建 | 完成 / 尝试 | 已备 | 原元素前进 | 画面首帧 | 连续帧前进 | 转圈 | 前进后等待 |',
  '|---|---|---|---:|---:|---:|---:|---:|---:|---:|'
]
const pressure = [
  '| 内核 | 条件 | 构建 | 每趟平均 MiB | 每趟请求数 | 每趟赋址次数 | 额外赋址合计 | 余量 < 0.5 秒 | 5.9 至 6.1 秒 | 峰值有源 | 峰值播放 |',
  '|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'
]
const starts = [
  '| 内核 | 条件 | 构建 | 第一帧 | 连续前进 | 最低至最高实际速率 |',
  '|---|---|---|---:|---:|---:|'
]
const combined = {}
const interrupted = []

for (const { engine, profile, version, key } of conditions()) {
  const labels = [engine === 'webkit' ? 'WebKit' : 'Chromium', networks[profile], revisions[version]]
  const group = measurements.map(s => s[key])
  const assignments = repeated.flatMap(s => s[key])
  const all = group.flatMap(g => g.journeys)
  const clips = batches.flatMap(b =>
    Array.from({ length: 6 }, (_, j) =>
      clipsFrom(readFileSync(join(root, b, key + '-' + (j + 1) + '.log'), 'utf8'))
    )
  )
  const derive = field => quantiles(all.flatMap(s => s[field]))
  const total = key => sum(group.map(g => g[key]))
  assert.equal(all.length, 12)
  assert.equal(assignments.length, 12)
  assert.ok(clips.length === 12 && clips.every(c => c.length === 8))
  const atStart = clips.map(c => c[0])
  const speed = clips.flat().map(c => c.speed)
  const frames = derive('frames')
  const progress = derive('progress')
  const paired = batches.flatMap(tag => pairs[engine][profile][tag][version])

  assert.deepEqual(frames, quantiles(paired.map(x => x.frame)))
  assert.deepEqual(progress, quantiles(paired.map(x => x.advance)))
  const mean = fmt(sum(all.map(j => j.bytes)) / all.length / 1048576)
  const result = {
    labels,
    n: total('n'),
    completed: all.length,
    attempts: total('attempts'),
    warm: total('warm'),
    origin: total('origin'),
    warmOrigin: total('warmOrigin'),
    frames,
    progress,
    spins: total('freshSpinners'),
    wait: total('waits'),
    rates: [Math.min(...speed), Math.max(...speed)],
    speed: total('speed'),
    backsteps: total('backsteps'),
    mutedWithoutWorklet: total('mutedWithoutWorklet'),
    first: quantiles(atStart.map(c => c.frame)),
    startProgress: quantiles(atStart.map(c => c.advance)),
    assign: derive('assignments'),
    requests: derive('requests'),
    mean,
    bytes: quantiles(all.map(s => fmt(s.bytes / 1048576))),
    extra: sum(assignments.map(x => x.repeat)),
    bins: assignments.reduce((a, r) => a.map((v, i) => v + r.bins[i]), [0, 0, 0, 0, 0, 0]),
    peak: Math.max(...all.map(x => x.peak)),
    peakPlaying: Math.max(...all.map(x => x.peakPlaying))
  }
  combined[key] = result
  assert.equal(result.n, 84)
  assert.equal(result.peakPlaying, 1)
  assert.equal(result.speed, 96)
  assert.equal(result.backsteps, 0)
  for (let i = 0; i < 2; i++)
    for (const r of group[i].aborted) interrupted.push(link(batches[i] + '/' + r.filename, r.filename))
  text.push(
    tableRow([
      ...labels,
      result.completed + ' / ' + result.attempts,
      result.warm,
      result.origin,
      frames.join('/'),
      progress.join('/'),
      result.spins,
      result.wait
    ])
  )
  pressure.push(
    tableRow([
      ...labels,
      mean.toFixed(2),
      result.requests.join('/'),
      result.assign.join('/'),
      result.extra,
      result.bins[0],
      result.bins[3],
      result.peak,
      result.peakPlaying
    ])
  )
  starts.push(
    tableRow([
      ...labels,
      result.first.join('/'),
      result.startProgress.join('/'),
      result.rates.join('–') + '×'
    ])
  )
}
if (interrupted.length)
  text.push(
    '',
    '未完成的尝试计入上表分母。下方用完整通过的组比较同一路径。中断的独立原始记录为 ' +
      interrupted.join(' · ') +
      '。'
  )
text.push(
  '',
  '## 网络和播放器',
  '',
  '本地与限速是两套网络条件。请求和赋址按每趟中位数 / P95 / 最大值统计，同一次加载可能发出多个请求。按同一趟内相同地址的第二次及之后写入计额外赋址。余量分组取前台首段结束减当前时间再除以 1.5，只作近似描述。',
  '',
  ...pressure,
  '',
  '[第一轮释放情况](serial/levels.md) · [第二轮释放情况](order/levels.md) · [第一轮等待事件](serial/waits.md) · [第二轮等待事件](order/waits.md)',
  '',
  '## 各趟第一条',
  '',
  '下表只列完整结束的 12 趟。起点为选择卡片，检测到画面前进后才改为 1.5×。速率范围取整趟的全部 96 个驻留结束检查点。最后一列没有描述选择后立即生效的速度。另见[独立首开对照](startup/table.md)。',
  '',
  ...starts
)
writeReport(root, 'combined', combined, text)
console.log(
  text
    .filter(x => x.startsWith('| WebKit') || x.startsWith('| Chromium'))
    .slice(0, 16)
    .join('\n')
)
