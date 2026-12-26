import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkIndex } from '../scripts/check-index.mjs'

test('repository links, scenarios, decisions and recommended test names resolve', () => checkIndex())

test('the index reports broken references without running the linked tests', t => {
  const root = mkdtempSync(join(tmpdir(), 'matrix-index-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const dir of ['docs', 'tests', 'src']) mkdirSync(join(root, dir))
  const ids = Array.from({ length: 8 }, (_, i) => 'A' + (i + 1))
  const files = {
    'AGENTS.md': '[参考](https://example.com)\n```md\n[示例](ignored.md)\n```\n`[示例](ignored.md)`',
    'README.md': '[起点](docs/UX.md#a1-首页搜索)',
    'src/new.ts': '',
    'docs/UX.md': ids.map(id => '## ' + id + ' 首页、搜索').join('\n'),
    'docs/DECISIONS.md': '### D01 通用 · A1–A8\n- **L2 体验约束** 保留结果',
    'docs/ACCEPTANCE.md': [
      '## 任务索引',
      ...ids.map(id => `| [${id} 首页](UX.md#${id.toLowerCase()}-首页搜索) | D01 | [入口](../README.md) |`),
      '## 场景表', ...ids.map(id => `| ${id} 首页 | 操作 |`),
      '## 运行测试', '| 改动 | 用例 |', '| --- | --- |', '| 搜索 | `search waits` |'
    ].join('\n'),
    'tests/sample.test.mjs': 'for (const n of [1, 2]) test(`[A1 A2] search waits for ${n}`, () => {})'
  }
  const write = (file, text) => writeFileSync(join(root, file), text)
  for (const [file, text] of Object.entries(files)) write(file, text)
  checkIndex(root)
  function broken(file, from, to, error) {
    write(file, files[file].replace(from, to))
    assert.throws(() => checkIndex(root), error)
    write(file, files[file])
  }
  broken('README.md', '首页搜索', '旧标题', /旧标题/)
  broken('AGENTS.md', 'https://example.com', 'gone.md', /gone.md/)
  broken('docs/UX.md', '## A8', '## 缺少', /A8/)
  broken('docs/DECISIONS.md', 'A1–A8', 'A1–A9', /A9/)
  broken('docs/DECISIONS.md', 'L2', 'L4', /D01/)
  broken('docs/DECISIONS.md', '保留结果', '保留结果\n### D01 重复 · A1', /重复编号 D01/)
  broken('docs/DECISIONS.md', 'A1–A8', 'A2–A8', /A1.*D01/)
  broken('docs/DECISIONS.md', '保留结果', '保留结果\n### D02 新决定 · A4\n- **L3 技术决策** 实验', /A4.*D02/)
  broken('docs/DECISIONS.md', '保留结果', '保留结果\n### D03 全局 · A1–A8\n- **L2 体验约束** 保留行为', /D03/)
  broken('docs/ACCEPTANCE.md', 'D01', 'D99', /D99/)
  broken('docs/ACCEPTANCE.md', '| [A1', '| [A2', /A2/)
  broken('docs/ACCEPTANCE.md', 'a1-首页搜索', 'a2-首页搜索', /A1.*链接/)
  broken('docs/ACCEPTANCE.md', '../README.md', '../src/new.ts', /A1.*new\.ts/)
  broken('docs/ACCEPTANCE.md', '| A3 首页', '| 首页', /A3/)
  broken('tests/sample.test.mjs', 'search waits', 'old search waits', /search waits/)
  broken('tests/sample.test.mjs', 'for (const', '// for (const', /search waits/)
})
