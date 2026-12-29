import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { distribution, link, networks, readStartup, tableRow, writeReport } from './report.mjs'

const root = process.argv[2]
const last = Number(process.argv[3] ?? 6)
const stages = [
  'src',
  'arrival',
  'first',
  'k256',
  'meta',
  'playing',
  'frame',
  'advance',
  'raf',
  'server'
]
const lines = [
  '# 用单独的原生视频核对首开时序',
  '',
  '[相邻顺序](../sequence.md) · [仅 WebKit 的首开对照](../startup/table.md) · [原始记录](results.json)',
  '',
  '每组先串行跑两趟 Chromium 开声连滑，同一网络条件，两个构建轮换先后。随后连续新开两个 Playwright WebKit 进程。两个进程都展示空页面上的原生 video。没有应用代码、网格、灯箱、独立音轨与相邻视频。用同一段带低电平单音的短片，点击后按系统路径播放，媒体速率为 1.001×。两次分别叫第一趟和第二趟。',
  '',
  '独立复核只观察可否在应用之外出现类似延迟，不并入应用对照的速度或流量。每种网络条件测 ' +
    last +
    ' 组。时间为毫秒。列出从点击到各事件的中位数 / P95 / 最大值。最后两列分别为绘制回调和服务器定时回调的最大间隙。',
  '',
  '| 条件 | 顺序 | 写地址 | 首请求 | 首次写入 | 同一响应写满 256 KiB | 元数据 | playing | 首帧 | 前进 | 绘制间隙 | 服务端间隙 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |'
]
const results = []
for (const net of ['normal', 'slow'])
  for (const pass of ['one', 'two']) {
    const part = []
    for (let i = 1; i <= last; i++) {
      const logs = Object.fromEntries(
        ['base', 'trial', pass].map(role => [role, [net, i, role].join('-') + '.log'])
      )
      for (const file of [logs.base, logs.trial])
        assert.match(readFileSync(join(root, file), 'utf8'), /ℹ fail 0/)
      const { profile, version, visible, stamp, min, frame, advance, raf, server } = readStartup(
        root,
        logs[pass]
      )
      assert.ok(profile === net && version === 'bare' && visible)
      const row = {
        net,
        pass,
        n: i,
        logs,
        src: stamp('src'),
        arrival: min('arrival'),
        first: min('first'),
        k256: min('k256'),
        meta: stamp('loadedmetadata'),
        playing: stamp('playing'),
        frame,
        advance,
        raf,
        server
      }
      assert.ok(
        stages.every(field => Number.isFinite(row[field])),
        logs[pass]
      )
      part.push(row)
      results.push(row)
    }
    const line = tableRow([
      networks[net],
      pass === 'one' ? '一' : '二',
      ...stages.map(field => distribution(part.map(r => r[field])))
    ])
    lines.push(line)
    console.log(line)
  }
lines.push(
  '',
  '## 每一对原生视频的首次连续前进',
  '',
  '表中的数字链接到两趟原生播放的完整时间线。同一行还可核对之前两次 Chromium 运行。',
  '',
  '| 条件 | 组 | 前置的两次连滑 | 第一趟 ms | 第二趟 ms |',
  '| --- | ---: | --- | ---: | ---: |'
)
for (const a of results.filter(x => x.pass === 'one')) {
  const b = results.find(x => x.n === a.n && x.net === a.net && x.pass === 'two')
  const before = link(a.logs.base, '原版') + ' · ' + link(a.logs.trial, '新版')
  lines.push(
    tableRow([networks[a.net], a.n, before, link(a.logs.one, a.advance), link(b.logs.two, b.advance)])
  )
}
const failed = readdirSync(root).filter(s => s.endsWith('.failed'))
if (failed.length) lines.push('', '另列中断记录。' + failed.map(f => link(f)).join(' · '))
writeReport(root, 'results', results, lines, { table: 'table' })
