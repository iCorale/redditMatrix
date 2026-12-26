import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { run } from 'node:test'
import { spec } from 'node:test/reporters'
import { changedFiles } from './check-standards.mjs'
import { plan, recommend, sceneTitle } from './scenes.mjs'

function suggest(args) {
  if (args.length && (args.length !== 2 || args[0] !== '--base')) {
    throw Error('用法 pnpm run check:changed [--base REF]')
  }
  const { paths, partial } = changedFiles(args[1])
  console.log('相对 %s 的改动共 %d 个路径。以下仅推荐，未运行测试。', args[1] ?? 'HEAD', paths.length)
  if (!paths.length) return
  if (partial.length) console.log('暂存区与工作区内容不同，测试运行的是工作区版本。', JSON.stringify(partial))
  const { ids, tests, other } = recommend(paths)
  if (ids.length) console.log('pnpm run check:scene ' + ids.join(' '))
  if (paths.some(path => path.endsWith('.md'))) console.log('pnpm run check:index')
  console.log('pnpm run check:standards', ...args)
  if (tests.length) {
    console.log('请确认改过的用例实际运行，尤其是未带场景标签的用例。')
    for (const file of tests) console.log(file.replace(/\p{Cc}/gu, '�'))
  }
  if (other.length) {
    console.log('包含公共文件或未映射的路径，建议完整审查。', JSON.stringify(other))
    console.log('pnpm run review')
  }
}

async function runTests(engine, files, ids) {
  console.log('\n▶ ' + engine + ' · ' + files.join(' '))
  const browser = engine !== 'node'
  if (browser) process.env.MATRIX_BROWSER = engine
  const stream = run({
    files, concurrency: browser ? 2 : 1,
    execArgv: browser ? [] : ['--expose-gc'],
    testNamePatterns: browser ? [new RegExp('^\\[(?:A[1-8] )*(?:' + ids.join('|') + ')(?: |\\])')] : undefined
  })
  const seen = new Set()
  stream.on('test:pass', result => {
    if (result.skip || result.todo) return
    for (const tag of sceneTitle(result.name).tags) seen.add(tag)
  })
  stream.on('test:fail', () => { process.exitCode = 1 })
  for await (const message of stream.compose(spec)) process.stdout.write(message)
  return seen
}

async function check(args) {
  const ids = [...new Set(args.filter(arg => arg !== '--list'))]
  const { node, webkit, chromium } = plan(ids)
  if (args.includes('--list')) {
    for (const file of node) console.log('node · ' + file)
    for (const item of [...webkit, ...chromium]) {
      console.log(item.engine + ' · ' + item.file + ' · [' + item.tags.join(' ') + '] ' + item.name)
    }
    return
  }
  await runTests('node', node, ids)
  const site = mkdtempSync(join(tmpdir(), 'matrix-scene-'))
  try {
    console.log('\n▶ 为浏览器测试构建临时站点')
    execFileSync(process.execPath, ['scripts/build.mjs', 'pages', site], { stdio: ['ignore', 'pipe', 'inherit'] })
    process.env.MATRIX_TEST_BUILD = site
    const remaining = new Set(ids)
    for (const [engine, cases] of Object.entries({ webkit, chromium })) {
      if (!cases.length) continue
      const files = [...new Set(cases.map(item => item.file))]
      for (const tag of await runTests(engine, files, ids)) remaining.delete(tag)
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
