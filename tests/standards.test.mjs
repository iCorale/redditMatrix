import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const script = resolve('scripts/check-standards.mjs')

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-standards-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { HOME: cwd, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1', GITHUB_STEP_SUMMARY: join(cwd, 'summary.md') }
  const git = (...args) => execFileSync('git', args, { cwd, env, stdio: 'pipe' })
  // The outer workflow's MATRIX_BASE belongs to a different Git repository.
  const recommend = (...args) => execFileSync(process.execPath,
    [resolve('scripts/check-scenes.mjs'), '--changed', ...args], { cwd, env, encoding: 'utf8' })
  const write = (path, source) => writeFileSync(join(cwd, path), source)
  const commit = () => {
    git('add', '.')
    git('-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
  }
  const check = (...args) => {
    write('summary.md', 'before\n')
    const result = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
    assert.equal(readFileSync(env.GITHUB_STEP_SUMMARY, 'utf8'), 'before\n' + result.stdout)
    return result.stdout
  }
  git('init', '-q')
  for (const dir of ['tests', 'docs', 'src', 'scripts']) mkdirSync(join(cwd, dir))
  return { git, write, commit, check, recommend, cwd, env }
}

test('standards compares the work tree to a commit, including staged and new tests, without blocking review', t => {
  const { git, write, commit, check } = fixture(t)
  write('tests/feed.test.mjs', "test('page', () => assert.equal(\n  requests,\n  2\n))")
  write('tests/old.test.mjs', "test('gone', () => {})")
  write('tests/moved.test.mjs', "test('no longer discovered', () => {})")
  write('src/grid.ts', 'export const MAX_PIXELS = 5')
  commit()
  write('docs/UX.md', 'revised')
  commit()
  git('rm', '-q', 'tests/old.test.mjs')
  git('mv', 'tests/moved.test.mjs', 'tests/helper.mjs')
  write('tests/feed.test.mjs', "test('page', () => assert.equal(\n  requests,\n  3\n))")
  write('tests/新 `\n::error::x.test.mjs', "test.only('one', () => {})")
  write('tests/two.test.mjs', "test('two', { skip: true }, () => {})")
  write('tests/three.test.mjs', "test('three', t => t.todo('later'))")
  write('src/grid.ts', 'export const MAX_PIXELS = 10')
  write('scripts/size-baseline.json', '{}')
  write('scripts/failures.mjs', 'export default null')
  const report = check()
  assert.match(report, /测试删除.*old\.test/)
  assert.match(report, /测试删除.*moved\.test/)
  assert.match(report, /断言.*feed\.test/)
  assert.match(report, /skip.*新 .*x\.test/)
  assert.match(report, /skip.*two\.test/)
  assert.match(report, /skip.*three\.test/)
  assert.doesNotMatch(report, /^::error::|docs\/UX/m)
  assert.match(report, /预算.*size-baseline/)
  assert.match(report, /检查流程.*failures/)
  assert.match(report, /预算.*grid\.ts/)
  assert.match(report, /独立复核/)
  assert.match(check('--base', 'HEAD^'), /产品行为.*UX\.md/)
})

test('test reordering, new checks, strings and comments do not look like weakened standards', t => {
  const { write, commit, check } = fixture(t)
  const first = "test('first', () => assert.equal(n, 3))"
  const second = "test('second', () => assert.equal(n, 3))"
  write('tests/feed.test.mjs', [first, second].join('\n'))
  write('package.json', '{"scripts":{"test":"node --test"}}')
  commit()
  write('tests/feed.test.mjs', [second, first.replace('first', '[A1 A2] first'), '// test.skip()'].join('\n'))
  write('tests/new.test.mjs', "test('test.only()', () => assert.ok(true))")
  write('src/page.ts', 'const unrelated = 1')
  write('package.json', '{"scripts":{"test":"node --test","dev:start":"vite"}}')
  assert.match(check(), /未发现/)
  commit()
  write('tests/feed.test.mjs', [first.replace('first', '[A2 A3] first'), second].join('\n'))
  write('package.json', '{"scripts":{"test":"node --test one.test.mjs"}}')
  const report = check()
  assert.match(report, /场景标签.*feed\.test/)
  assert.match(report, /检查流程.*package\.json/)
  assert.doesNotMatch(report, /断言删除|测试删除/)
})

test('moving a test beyond the runner globs, editing deploy checks and zoom budgets require review', t => {
  const { cwd, git, write, commit, check } = fixture(t)
  write('tests/watch.test.mjs', "test('watched', () => {})")
  write('src/photoZoom.svelte.ts', 'const pixelBudget = 32_000_000')
  write('package.json', '{"scripts":{"deploy":"./deploy.sh"}}')
  write('deploy.sh', 'pnpm test')
  commit()
  mkdirSync(join(cwd, 'tests/archive'))
  git('mv', 'tests/watch.test.mjs', 'tests/archive/watch.test.mjs')
  write('src/photoZoom.svelte.ts', 'const pixelBudget = 64_000_000')
  write('package.json', '{"scripts":{"deploy":"true"}}')
  write('deploy.sh', 'true')
  const report = check()
  assert.match(report, /测试删除.*watch\.test/)
  assert.match(report, /预算.*photoZoom/)
  assert.match(report, /检查流程.*deploy\.sh/)
  assert.match(report, /检查流程.*package\.json/)
})

test('invalid arguments and missing revisions fail the check', t => {
  const { cwd, env, write, commit } = fixture(t)
  write('README.md', 'fixture')
  commit()
  for (const args of [['--base'], ['--base', 'missing'], ['--base', '--help'], ['--unknown']]) {
    const { status, stderr } = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' })
    assert.equal(status, 1)
    assert.match(stderr, /验收标准检查失败/)
  }
})

test('a local restore cannot hide a staged assertion change or test deletion', t => {
  const { write, git, commit, check, recommend } = fixture(t)
  const original = "test('[A7] paging', () => assert.equal(n, 3))"
  write('tests/page.test.mjs', original)
  write('tests/deleted.test.mjs', "test('other', () => {})")
  commit()
  write('tests/page.test.mjs', "test('[A7]paging', () => {})")
  git('add', 'tests/page.test.mjs')
  git('rm', '-q', 'tests/deleted.test.mjs')
  write('tests/page.test.mjs', original)
  write('tests/deleted.test.mjs', "test('other', () => {})")
  const report = check()
  assert.match(report, /暂存区/)
  assert.match(report, /断言.*page\.test/)
  assert.match(report, /测试删除.*deleted\.test/)
  assert.doesNotMatch(report, /场景标签移除/)
  const changed = recommend()
  assert.match(changed, /相对 HEAD 的改动/)
  assert.match(changed, /暂存区/)
  assert.match(changed, /page\.test/)
  assert.match(changed, /deleted\.test/)
})

test('a shorthand skip option is reported even when the test body stays the same', t => {
  const { write, commit, check } = fixture(t)
  write('tests/page.test.mjs', "test('page', () => {})")
  commit()
  write('tests/page.test.mjs', "const skip = true\ntest('page', { skip }, () => {})")
  assert.match(check(), /skip.*page\.test/)
})

test('browser checks include pixels and observable conditions but ignore changes to sleeps', t => {
  const { cwd, write, commit, check } = fixture(t)
  mkdirSync(join(cwd, 'tests/browser'))
  const cases = {
    pixels: 'checkPixels(page, expected)',
    centre: 'page.waitForFunction(() => Math.abs(x) < 1)',
    spinner: "page.waitForSelector('.spinner', { state: 'detached' })",
    visible: "page.getByRole('button').waitFor()",
    delay: 'page.waitForTimeout(50)'
  }
  const writeTest = (key, code) => write('tests/browser/' + key + '.test.mjs', "test('view', async () => { " + code + " })")
  for (const [key, code] of Object.entries(cases)) writeTest(key, 'await ' + code)
  commit()
  writeTest('centre', 'await ' + cases.centre.replace('< 1', '< 99'))
  for (const key of ['pixels', 'spinner', 'visible']) writeTest(key, '')
  writeTest('delay', 'await page.waitForTimeout(100)')
  const report = check()
  for (const name of ['pixels', 'centre', 'spinner', 'visible']) {
    assert.match(report, new RegExp('浏览器验证条件.*' + name + '\\.test'))
  }
  assert.doesNotMatch(report, /delay\.test/)
})

test('recommendations and standards use the task start across commits, with explicit overrides', t => {
  const { cwd, git, write, commit, check, recommend } = fixture(t)
  write('.gitignore', '/summary.md\n/reports/\n')
  write('README.md', 'initial')
  commit()
  const base = git('rev-parse', 'HEAD').toString().trim()
  write('docs/UX.md', 'changed in the task')
  commit()
  mkdirSync(join(cwd, 'reports'))
  write('reports/handoff.json', JSON.stringify({ base, tasks: [{ name: '交互' }] }))
  assert.match(check(), /产品行为.*UX\.md/)
  assert.doesNotMatch(check('--base', 'HEAD'), /产品行为.*UX\.md/)
  assert.match(recommend(), /check:index/)
  assert.doesNotMatch(recommend('--base', 'HEAD'), /check:index/)
})

test('baseline tools and fixtures stay visible to standards review', t => {
  const { cwd, write, commit, check } = fixture(t)
  mkdirSync(join(cwd, 'tools/benchmarks'), { recursive: true })
  write('tools/benchmarks/video.mjs', 'assert.equal(calls, 1)\nawait page.waitForSelector(".photo")')
  commit()
  write('tools/benchmarks/video.mjs', 'assert.equal(calls, 2)')
  write('tools/benchmarks/bars.mp4', 'fixture')
  const report = check()
  assert.match(report, /预算.*bars\.mp4/)
  assert.match(report, /断言.*video\.mjs/)
  assert.match(report, /浏览器验证.*video\.mjs/)
})
