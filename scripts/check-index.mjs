import assert from 'node:assert/strict'
import { existsSync, globSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { recommend, testTitles } from './scenes.mjs'

const scenarios = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8']

function checkScenarios(label, ids, multiple = false) {
  const seen = new Set()
  for (const id of ids) {
    assert(scenarios.includes(id), `${label} 未知场景 ${id}`)
    assert(multiple || !seen.has(id), `${label} 重复场景 ${id}`)
    seen.add(id)
  }
  for (const id of scenarios) assert(seen.has(id), `${label} 缺少 ${id}`)
}

function decisions(text) {
  const result = new Map()
  for (const entry of text.split(/^### /m).slice(1)) {
    const heading = entry.split('\n', 1)[0]
    const match = /^(D\d{2,}) .+ · (.+)$/.exec(heading)
    assert(match, 'DECISIONS.md 标题有误 ' + heading)
    const [, id, refs] = match
    assert(!result.has(id), 'DECISIONS.md 重复编号 ' + id)
    const levels = entry.match(/^- \*\*L\d+[^\n]*/gm)
    assert(levels?.every(line => /^- \*\*(L1 产品底线|L2 体验约束|L3 技术决策)\*\* \S/.test(line)),
      id + ' 缺少有效的决策层级')
    const actions = new Set()
    for (const ref of refs.split('、')) {
      const range = /^A([1-8])(?:–A([1-8]))?$/.exec(ref)
      assert(range && (!range[2] || range[1] <= range[2]), id + ' 场景有误 ' + ref)
      for (let i = +range[1]; i <= +(range[2] ?? range[1]); i++) actions.add('A' + i)
    }
    result.set(id, actions)
  }
  return result
}

function checkAcceptance(text, choices, names) {
  const section = title => text.split('## ' + title + '\n')[1]?.split(/^## /m)[0] ?? ''
  const index = section('任务索引')
  for (const [id] of index.matchAll(/\bD\d+\b/g)) assert(choices.has(id), '任务索引找不到 ' + id)
  const rows = [...index.matchAll(/^\|\s*\[(A\d+) [^\]]+\]\(([^)]+)\)\s*\|([^|]*)\|(.+)$/gm)]
  checkScenarios('任务索引', rows.map(row => row[1]))
  // Decisions covering all scenes can be listed once above the table.
  const shared = new Set(index.split(/^\|/m)[0].match(/\bD\d+\b/g))
  for (const [, action, url, refs, links] of rows) {
    assert(url.startsWith('UX.md#' + action.toLowerCase() + '-'), action + ' 场景链接不符 ' + url)
    for (const [, path] of links.matchAll(/\]\(\.\.\/(src\/[^)#]+)[)#]/g)) {
      assert(recommend([decodeURIComponent(path)]).ids.includes(action), `check:changed 未给 ${action} 推荐 ${path}`)
    }
    const listed = new Set(refs.trim().split(/\s*、\s*/))
    for (const id of listed) {
      assert(choices.get(id)?.has(action), `任务索引 ${action} 与 ${id} 的场景不符`)
    }
    for (const [id, actions] of choices) {
      if (!actions.has(action) || (actions.size === scenarios.length && shared.has(id))) continue
      assert(listed.has(id), `任务索引 ${action} 缺少 ${id}`)
    }
  }
  const paths = section('场景表').matchAll(/^\|\s*(A\d+) /gm)
  checkScenarios('场景表', Array.from(paths, row => row[1]), true)

  // Only the table of recommended test prefixes. Other tables contain commands.
  const table = section('运行测试').split(/^\|\s*改动\s*\|\s*用例\s*\|/m)[1]?.split('\n\n')[0]
  const prefixes = table?.match(/`[^`\n]+`/g)
  assert(prefixes, 'ACCEPTANCE.md 找不到推荐用例')
  for (const prefix of prefixes) {
    assert(names.some(name => name.startsWith(prefix.slice(1, -1))), 'ACCEPTANCE.md 找不到用例 ' + prefix)
  }
}

// The project uses ATX headings and inline links. Ignore examples in code blocks.
function checkLinks(root, docs) {
  const anchors = new Map()
  for (const [file, body] of docs) {
    const titles = body.matchAll(/^#{1,6} (.+)$/gm)
    anchors.set(file, new Set(Array.from(titles, ([, title]) =>
      title.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N} _-]/gu, '').replaceAll(' ', '-'))))
  }
  for (const [file, body] of docs) {
    for (const [, url] of body.replace(/`[^`\n]*`/g, '').matchAll(/\]\(([^)\s]+)\)/g)) {
      if (/^(?:[a-z]+:|\/\/)/i.test(url)) continue
      const [path, hash] = url.split('#').map(decodeURIComponent)
      const target = path ? join(dirname(file), path) : file
      assert(existsSync(join(root, target)), file + ' 找不到文件 ' + url)
      if (hash && target.endsWith('.md')) assert(anchors.get(target)?.has(hash), file + ' 找不到标题 ' + url)
    }
  }
}

export function checkIndex(root = '.') {
  const read = file => readFileSync(join(root, file), 'utf8').replaceAll('\r\n', '\n')
  const docs = new Map()
  for (const file of ['AGENTS.md', 'README.md', ...globSync('docs/**/*.md', { cwd: root })]) {
    docs.set(file, read(file).replace(/^```[^\n]*\n[\s\S]*?^``` *$/gm, ''))
  }
  const headings = docs.get(join('docs', 'UX.md')).matchAll(/^## (A\d+) /gm)
  checkScenarios('UX.md', Array.from(headings, match => match[1]))
  checkLinks(root, docs)
  const names = globSync('tests/{,browser/}*.test.mjs', { cwd: root }).flatMap(file =>
    testTitles(join(root, file)).map(item => item.name))
  checkAcceptance(docs.get(join('docs', 'ACCEPTANCE.md')), decisions(docs.get(join('docs', 'DECISIONS.md'))), names)
}

if (import.meta.main) {
  try {
    checkIndex()
    console.log('文档索引检查通过')
  } catch (error) {
    console.error('文档索引检查失败 ' + error.message)
    process.exitCode = 1
  }
}
