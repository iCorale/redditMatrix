import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  distribution,
  journey,
  networks,
  quantiles,
  revisions,
  tableRow,
  writeReport
} from './report.mjs'

const [folder, ...batches] = process.argv.slice(2)
const group = (rows, key) => distribution(rows.map(r => r[key]))
const engine = process.env.ENGINE || 'webkit'
const name = engine === 'webkit' ? 'pairing' : 'chromium-pairing'
assert.ok(['webkit', 'chromium'].includes(engine))

// Compare the playing event on the element which actually advanced.
function changes(batch, profile, version, run) {
  const file = join(folder, batch, [engine, profile, version, run].join('-') + '.log')
  const { clips, events } = journey(readFileSync(file, 'utf8'))
  return clips.slice(1).map(c => {
    const active = events.find(e => e[1] === 'playing' && e[2] === c.id && e[3] === c.active)
    assert.ok(active)
    const record = {
      batch,
      run,
      step: c.id,
      playing: Math.round(active[0] - c.at),
      frame: c.frame,
      advance: c.advance,
      next: c.advance - c.frame
    }
    assert.ok(record.playing >= 0 && record.frame > 0 && record.next >= 0)
    return record
  })
}

const pairs = {}
const lines = [
  '# ' + (engine === 'webkit' ? 'WebKit' : 'Chromium') + ' 开声换帖，交换顺序复核',
  '',
  '两个测量批次使用同一对本机构建。两次都轮换内核与网络，第二次成对交换每组新旧版本的先后。每轮每版 6 次独立打开，每次 7 个换帖。预热另计。首开不在表内。',
  '',
  '时间从收到松手起算，单位毫秒。每格为中位数 / P95 / 最大值。playing 是元素的播放事件，首帧指收到首个可用视频帧回调，前进取同一段非暂停、非定位的有效媒体时间第一次严格增长。播放事件可以很早，不能说明用户此时已经看到画面。',
  '',
  '| 条件 | 批次 | 版本 | 样本 | playing | 首帧 | 前进 | 首帧至前进 |',
  '| --- | --- | --- | ---: | ---: | ---: | ---: | ---: |'
]
for (const env of ['normal', 'slow']) {
  const suite = (pairs[env] = {})
  const data = { base: [], trial: [] }
  for (const batch of batches) {
    suite[batch] = {}
    for (const version of ['base', 'trial']) {
      const entries = []
      for (let run = 1; run <= 6; run++) entries.push(...changes(batch, env, version, run))
      suite[batch][version] = entries
      data[version].push(...entries)
    }
  }
  for (const [batch, items] of Object.entries({ ...suite, combined: data }))
    for (const v of ['base', 'trial']) {
      const list = items[v]
      lines.push(
        tableRow([
          networks[env],
          { serial: '首批', order: '换序', combined: '合并' }[batch],
          revisions[v],
          list.length,
          ...['playing', 'frame', 'advance', 'next'].map(k => group(list, k))
        ])
      )
    }
}
lines.push(
  '',
  '## 每次打开后的 7 次换帖',
  '',
  '每列为当次打开后的中位时间。一次打开中的 7 个时间共享同一个会话。下表用来观察差异是否集中在某个会话或先后次序，不把它们当成七次独立的冷启动。',
  '',
  '| 条件 | 批次 | 组 | 先测 | 首帧原版 | 首帧新版 | 前进原版 | 前进新版 |',
  '| --- | --- | ---: | --- | ---: | ---: | ---: | ---: |'
)
for (const [net, blocks] of Object.entries(pairs))
  for (const [block, rows] of Object.entries(blocks)) {
    for (let n = 1; n <= 6; n++) {
      const first = (n % 2 === (engine === 'webkit' ? 0 : 1)) === (block === 'serial') ? '原版' : '新版'
      const median = (version, key) =>
        quantiles(rows[version].filter(e => e.run === n).map(e => e[key]))[0]
      const med = ['frame', 'advance'].flatMap(key => [median('base', key), median('trial', key)])
      lines.push(tableRow([net, block, n, first, ...med]))
    }
  }
lines.push(
  '',
  '[首批汇总](serial/table.md) · [换序汇总](order/table.md) · [逐次记录](' + name + '.json)'
)
console.log(lines.slice(8, 20).join('\n'))
writeReport(folder, name, pairs, lines)
