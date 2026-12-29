import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from 'node:test'
import { spec } from 'node:test/reporters'
import { parseArgs } from 'node:util'
import { readHandoff } from './check-handoff.mjs'
import { changedFiles, comparisonBase } from './check-standards.mjs'
import { criticalTracker, plan, recommend, sceneTitle } from './scenes.mjs'

const describe = item => item.engine + ' · ' + item.file + ' · [' + item.tags.join(' ') + '] ' + item.name

// Link to the current headings without copying section names or line numbers.
function sections(file) {
  const lines = new Map()
  if (existsSync(file)) readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    const id = /^#{2,3} ([AD]\d+) /.exec(line)?.[1]
    if (id) lines.set(id, i + 1)
  })
  return id => lines.has(id) ? file + ':' + lines.get(id) : file
}

function suggest(args) {
  const { positionals, values } = parseArgs({
    args, allowPositionals: true, options: { base: { type: 'string', multiple: true } }
  })
  if (values.base?.length > 1) throw Error('用法 pnpm run check:changed [A1 … A8] [--base REF]')
  const ref = comparisonBase(values.base?.[0])
  const { paths, partial } = changedFiles(ref)
  console.log('相对 %s 的改动共 %d 个路径。以下仅推荐，未运行测试。', ref, paths.length)
  if (partial.length) console.log('暂存区与工作区内容不同，测试运行的是工作区版本。', JSON.stringify(partial))
  const { ids, reasons, tests, other } = recommend(paths, positionals, readHandoff()?.scenes)
  if (ids.length) {
    for (const reason of reasons) console.log(reason.replace(/\p{Cc}/gu, '�'))
    console.log('pnpm run check:scene ' + ids.join(' '))
    const ux = sections('docs/UX.md')
    const decision = sections('docs/DECISIONS.md')
    console.log('docs/ACCEPTANCE.md#任务索引 · ' + ids.map(id => id + ' ' + ux(id)).join(' · '))
    const { webkit, chromium } = plan(ids)
    for (const item of [...webkit, ...chromium]) {
      if (!item.required) continue
      console.log(item.required + ' · ' + item.required.match(/D\d+/g).map(decision).join(' · '))
      console.log('  ' + describe(item))
    }
  }
  if (!paths.length && !ids.length) return
  if (paths.some(path => path.endsWith('.md'))) console.log('pnpm run check:index')
  console.log('pnpm run check:standards' + (values.base ? ' --base ' + ref : ''))
  if (tests.length) {
    console.log('请确认改过的用例实际运行，尤其是未带场景标签的用例。')
    for (const file of tests) console.log(file.replace(/\p{Cc}/gu, '�'))
  }
  if (other.length) {
    console.log('包含公共文件或未映射的路径，建议完整审查。', JSON.stringify(other))
    console.log('pnpm run review')
  }
}

async function runTests(engine, files, cases = []) {
  console.log('\n▶ ' + engine + ' · ' + files.join(' '))
  const browser = engine !== 'node'
  if (browser) process.env.MATRIX_BROWSER = engine
  const { patterns, required, record } = criticalTracker(cases)
  const stream = run({
    files, concurrency: browser ? 2 : 1,
    execArgv: browser ? [] : ['--expose-gc'],
    testNamePatterns: browser ? patterns : undefined
  })
  const seen = new Set()
  stream.on('test:pass', result => {
    record(result, result.skip || result.todo ? 'skipped' : 'passed')
    if (result.skip || result.todo) return
    for (const tag of sceneTitle(result.name).tags) seen.add(tag)
  })
  stream.on('test:fail', result => {
    record(result, 'failed')
    process.exitCode = 1
  })
  for await (const message of stream.compose(spec)) process.stdout.write(message)
  for (const { item, passed, skipped, failed } of required) {
    const status = failed ? '失败' : passed ? '通过' : skipped ? '全部跳过' : '未运行'
    console.log('关键用例' + status + ' · ' + describe(item), '· 通过', passed, '失败', failed, '跳过', skipped)
    if (!passed || failed) process.exitCode = 1
  }
  return seen
}

async function check(args) {
  const ids = [...new Set(args.filter(arg => arg !== '--list'))]
  const { node, webkit, chromium } = plan(ids)
  if (args.includes('--list')) {
    for (const file of node) console.log('node · ' + file)
    for (const item of [...webkit, ...chromium]) {
      console.log(describe(item) + (item.required ? ' · ' + item.required : ''))
    }
    return
  }
  await runTests('node', node)
  const site = mkdtempSync(join(tmpdir(), 'matrix-scene-'))
  try {
    console.log('\n▶ 为浏览器测试构建临时站点')
    execFileSync(process.execPath, ['scripts/build.mjs', 'pages', site], { stdio: ['ignore', 'pipe', 'inherit'] })
    process.env.MATRIX_TEST_BUILD = site
    const remaining = new Set(ids)
    for (const [engine, cases] of Object.entries({ webkit, chromium })) {
      if (!cases.length) continue
      const files = [...new Set(cases.map(item => item.file))]
      for (const tag of await runTests(engine, files, cases)) remaining.delete(tag)
    }
    if (remaining.size) throw Error('没有通过的浏览器用例 ' + [...remaining].join(' '))
  } finally {
    rmSync(site, { recursive: true, force: true })
  }
}

try {
  const args = process.argv.slice(2)
  if (args[0] === '--changed') suggest(args.slice(1))
  else await check(args)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
