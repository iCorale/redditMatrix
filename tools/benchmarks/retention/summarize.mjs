import assert from 'node:assert/strict'
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stripVTControlCharacters } from 'node:util'

if (process.argv.length !== 3 || !process.argv[2])
  throw Error('Usage: node summarize.mjs <results-directory>')
const dir = realpathSync(process.argv[2])
if (dir === import.meta.dirname) throw Error('Choose a results directory outside the source directory')

function readLog(file, passed) {
  const raw = stripVTControlCharacters(readFileSync(join(dir, file), 'utf8'))
  assert.match(raw, new RegExp('^ℹ pass ' + passed + '$', 'm'), file)
  assert.match(raw, /^ℹ fail 0$/m, file)
  return (key) => [...raw.matchAll(new RegExp('^' + key + ' (.+)$', 'gm'))].map((m) => JSON.parse(m[1]))
}

const rows = [
  '# 同一页面连续打开与关闭',
  '',
  '分别在关闭测量和深度诊断下打开同一个版块，每种状态连续进行 22 次访问。每次播放第 1 条、设为 1.5×、换到第 2 和第 3 条、浏览器后退，检查返回焦点和资源释放。页面一直保留，首屏列表只请求一次。每一行来自一个独立标签页。',
  '',
  '| 内核 | 测量 | 访问 | 换帖 | 创建的视频元素 | 离场仍有活动源 | 仍播放或挂在页面 | 关闭 / 创建音频上下文 | 工作节点数 | 最后一次回收后仍可读的弱引用 |',
  '|---|---|---:|---:|---:|---:|---:|---:|---:|---:|'
]
const stats = []
const retained = []
for (const engine of ['webkit', 'chromium']) {
  const parse = readLog('release-' + engine + '.log', 2)
  const visits = parse('AT_RETURN')
  const probes = parse('LIFETIME')
  assert.equal(visits.length, 44)
  assert.deepEqual(parse('WINDOW'), [{ N: 22, visits: 20, records: 40 }])
  for (const mode of ['off', 'deep']) {
    const data = visits.filter((x) => x.mode === mode)
    const points = probes.filter((x) => x.mode === mode)
    const end = points.at(-1)
    assert.equal(data.length, 22)
    assert.ok(data.every((x, i) => x.i === i + 1))
    assert.deepEqual(
      points.map((x) => x.tag),
      [1, 5, 10, 15, 20, 22, 'final']
    )
    assert.equal(end.tag, 'final')
    assert.ok(
      data.every(
        (x) =>
          x.active === 0 && x.stray === 0 && x.playing === 0 && x.attached === 0 && x.closed === x.ctx[0]
      )
    )
    const total = (x) => x.videos[1] + x.ctx[1] + x.nodes[1]
    const row = [
      engine,
      mode === 'off' ? '关闭' : '深度',
      data.length,
      2 * data.length,
      end.videos[0],
      data.filter((x) => x.active || x.stray).length,
      data.filter((x) => x.playing || x.attached).length,
      end.closed + '/' + end.ctx[0],
      end.nodes[0],
      end.gc ? total(end) : '不支持请求回收'
    ]
    rows.push('| ' + row.join(' | ') + ' |')
    stats.push({
      engine,
      mode,
      row,
      addresses: data.filter((x) => x.staleAddress > 0).length,
      points: points.map((x) => ({ at: x.tag, live: total(x) }))
    })
  }

  const bare = readLog('bare-' + engine + '.log', 1)('BARE_VIDEO')
  assert.equal(bare.length, 1)
  const { before, both } = bare[0]
  assert.equal(both.length, 2)
  const oldAddress = both.filter((v, i) => v.current && v.current === before[i].src).length
  retained.push(engine + ' ' + oldAddress + '/2')
}
rows.push(
  '',
  '两个内核各保留最近 20 次访问和 40 次换帖，清空后能撤销。展开每一条访问，核对预热创建等于接管加未用释放，前台挂载等于移出，离场后在场和在途均为 0。',
  '',
  '在独立视频对照中，移除 src 并调用 load() 后，currentSrc 仍返回旧地址的元素占比为 ' +
    retained.join('，') +
    '。判断释放时独立核对 src 属性、网络状态、就绪等级、缓冲范围、播放时间、暂停、挂载、音频关闭与返回焦点。',
  '',
  '在第 1、5、10、15、20、22 次与最终返回时请求浏览器垃圾回收。弱引用仅用于观察脚本包装对象。该实验不能说明真机峰值内存、进程回落量、系统解码资源和原生缓存释放速度。',
  '',
  '[WebKit](release-webkit.log) · [Chromium](release-chromium.log) · [回收观察](counts.json) · [WebKit 对照](bare-webkit.log) · [Chromium 对照](bare-chromium.log)'
)
writeFileSync(join(dir, 'table.md'), rows.join('\n') + '\n')
writeFileSync(join(dir, 'counts.json'), JSON.stringify(stats, null, 1))
console.log(rows.slice(4, 10).join('\n'))
