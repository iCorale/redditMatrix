import assert from 'node:assert/strict'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { clipsFrom, link, quantiles, tableRow, writeReport } from './report.mjs'

const [root, ...batches] = process.argv.slice(2)
const lines = [
  '# 首开与测试顺序',
  '',
  '每趟都重新启动浏览器进程。按相邻两趟的执行顺序分组，仅限这台机器。本表包含预热、未完成和原组补测。首次前进以选中卡片为起点，不包括启动浏览器的耗时。最慢值不含未取得首帧的超时。',
  '',
  '| 本趟 | 版本 | 网络 | 上个内核 | 已取到 / 全部 | 首帧中位数 / 最慢 | 连续前进中位数 / 最慢 | 中断 |',
  '|---|---|---|---|---:|---:|---:|---:|'
]
function time(values) {
  if (!values.length) return '—'
  const [median, , maximum] = quantiles(values)
  return median + ' / ' + maximum
}
const rows = []
for (const batch of batches) {
  const dir = join(root, batch)
  const files = readdirSync(dir).filter(x =>
    /^(webkit|chromium)-(normal|slow)-(base|trial)-\d+\.log(\..*\.failed)?$/.test(x)
  )
  const ends = files
    .map(name => ({ name, at: statSync(join(dir, name)).mtimeMs }))
    .sort((a, b) => a.at - b.at)
  let previous = '—',
    priorNet
  for (const { name } of ends) {
    const [engine, net, rev, rest] = name.split('-')
    const text = readFileSync(join(dir, name), 'utf8')
    const failed = name.endsWith('.failed')
    if (!failed) assert.match(text, /^ℹ fail 0$/m, name)
    const [c] = clipsFrom(text, failed)
    if (!failed) assert.ok(c, name)
    rows.push({
      batch,
      name,
      engine,
      net,
      rev,
      previous,
      priorNet,
      run: Number(rest.split('.')[0]),
      failed,
      frame: c?.frame,
      advance: c?.advance,
      speed: c?.speed,
      at: c?.at,
      seconds: c?.seconds
    })
    previous = engine
    priorNet = net
  }
}
const keys = ['engine', 'rev', 'net', 'previous']
const groups = Object.groupBy(rows, r => keys.map(k => r[k]).join('|'))
for (const [, r] of Object.entries(groups).sort(([a], [b]) => a.localeCompare(b))) {
  const { engine, net, rev, previous } = r[0]
  const data = r.filter(x => x.advance != null)
  const values = [
    engine,
    rev,
    net,
    previous,
    data.length + ' / ' + r.length,
    time(data.map(x => x.frame)),
    time(data.map(x => x.advance)),
    r.filter(x => x.failed).length
  ]
  lines.push(tableRow(values))
}
lines.push(
  '',
  '## 执行顺序',
  '',
  '序号来自采集机刚结束时的日志修改顺序。保存结果时另存 [JSON](sequence.json)，避免拷贝文件后丢失顺序。',
  '',
  '| 顺序 | 批次与日志 | 上一内核 | 首帧 ms | 连续前进 ms | 状态 |',
  '|---:|---|---|---:|---:|---|'
)
for (const [i, x] of rows.entries()) {
  const path = x.batch + '/' + x.name
  lines.push(
    tableRow([
      i + 1,
      link(path),
      x.previous,
      x.frame ?? '—',
      x.advance ?? '—',
      x.failed ? '中断' : x.run === 0 ? '预热' : '完成'
    ])
  )
}
for (const engine of ['webkit', 'chromium'])
  for (const prev of ['webkit', 'chromium', '—']) {
    const all = rows.filter(x => x.engine === engine && x.previous === prev)
    const r = all.filter(x => x.advance != null)
    console.log(
      engine,
      'after',
      prev,
      'measured',
      r.length,
      'of',
      all.length,
      'frame',
      time(r.map(x => x.frame)),
      'maxAdvance',
      time(r.map(x => x.advance)),
      '>1.5 s',
      r.filter(x => x.advance > 1500).length,
      'failed',
      all.filter(x => x.failed).length
    )
  }
writeReport(root, 'sequence', rows, lines)
