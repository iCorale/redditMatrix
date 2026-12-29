import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import {
  distribution,
  link,
  networks,
  readStartup,
  revisions,
  tableRow,
  writeReport
} from './report.mjs'

const dir = process.argv[2]
const last = Number(process.argv[3] ?? 12)
const byVersion = {}
const cases = []
const lines = [
  '# 首次播放的分步采样',
  '',
  '[全部数据](startup.json)',
  '',
  '每次使用新的 Playwright WebKit 进程。固定本地测试片，与开声连滑同一媒体服务器。本地和限速分开，各版各先走一轮预热，交替调用顺序，预热不计入。单独视频为同一前端测试服务器上的空页面，仅挂一个可见原生 video，使用相同视口、触屏动作、播放器速率和首帧判断，没有应用、预取或独立音轨。两个应用构建在观察到连续帧前进后才选择 1.5×，等待媒体速率变更事件。',
  '',
  '单位毫秒，每格取中位数 / P95 / 最大值。起点为页面收到点击，按照浏览器和本机服务端的墙钟交叉核对。音视频的首个资源请求包括浏览器的探测请求。首份数据记服务端首次写入，并非网络层送达。播放事件与画面前进单独看。最末列从实际选择算起，取 1.5× 对应的事件时刻。',
  '',
  '| 条件 | 构建 | 次数 | 写地址 | 服务端收到 | 首份数据 | 元数据 | playing | 首帧 | 前进 | 选择到实速 |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|'
]
for (const profile of ['normal', 'slow'])
  for (const version of ['bare', 'base', 'trial']) {
    const key = profile + '-' + version
    const rows = (byVersion[key] = [])
    for (let i = 1; i <= last; i++) {
      const file = key + '-' + i + '.log'
      const sample = readStartup(dir, file)
      assert.equal(sample.profile, profile, file)
      assert.equal(sample.version, version, file)
      const { stamp, min, frame, advance, visible, raf, server } = sample
      const seenAt = stamp('choice')
      const row = {
        file,
        profile,
        version,
        src: stamp('src'),
        play: stamp('request-play'),
        arrival: min('arrival'),
        first: min('first'),
        headers: min('headers'),
        k64: min('k64'),
        k256: min('k256'),
        k512: min('k512'),
        meta: stamp('loadedmetadata'),
        playing: stamp('playing'),
        frame,
        advance,
        visible,
        rate: seenAt != null ? stamp('ratechange', 1.5) - seenAt : null,
        raf,
        server
      }
      const required = [
        'src',
        'play',
        'arrival',
        'first',
        'meta',
        'playing',
        'frame',
        'advance',
        'raf',
        'server'
      ]
      assert.ok(
        required.every(k => Number.isFinite(row[k])),
        file
      )
      if (version !== 'bare') assert.ok(Number.isFinite(row.rate), file)
      rows.push(row)
      cases.push(row)
    }
    const fields = ['src', 'arrival', 'first', 'meta', 'playing', 'frame', 'advance', 'rate']
    lines.push(
      tableRow([
        networks[profile],
        revisions[version],
        rows.length,
        ...fields.map(k => distribution(rows.map(x => x[k])))
      ])
    )
    console.log(
      key,
      rows.length,
      'max submit',
      Math.max(...rows.map(x => x.src)),
      'loaded',
      distribution(rows.map(x => x.meta)),
      'first',
      distribution(rows.map(x => x.frame)),
      'advance',
      distribution(rows.map(x => x.advance)),
      'rate',
      distribution(rows.map(x => x.rate))
    )
  }
lines.push(
  '',
  '## 分次记录，按前进时长倒序排列',
  '',
  '服务端定时器的目标周期是 10 ms。绘制回调与服务端的最大间隙列仅观察点击到首次前进附近的运行状态，二者都不能代替视频帧率。',
  '',
  '| 日志 | 写地址 | 请求播放 | 首请求到站 | 首次写入 | 某次响应写满 256 KiB | 元数据 | playing | 首帧 | 前进 | 绘制回调最大间隙 | 服务端最大间隙 | 保持前台 |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- |'
)
const columns = [
  'src',
  'play',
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
for (const r of cases.sort((a, b) => b.advance - a.advance)) {
  const times = columns.map(k => (Number.isFinite(r[k]) ? r[k] : '—'))
  lines.push(tableRow([link(r.file), ...times, r.visible ? '是' : '否']))
}
const failed = readdirSync(dir).filter(f => f.endsWith('.failed'))
if (failed.length) lines.push('', '中断记录另列。' + failed.map(f => link(f)).join(' · '))
writeReport(dir, 'startup', byVersion, lines, { table: 'table' })
