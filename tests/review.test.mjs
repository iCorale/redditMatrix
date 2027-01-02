import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { browserCases, units } from '../scripts/scenes.mjs'
import { checkHandoff } from '../scripts/check-handoff.mjs'

const platform = { skip: process.platform === 'win32' }

function handoff(cwd, ...args) {
  return spawnSync(process.execPath, [resolve('scripts/check-handoff.mjs'), ...args],
    { cwd, encoding: 'utf8', env: { PATH: process.env.PATH } })
}

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-review-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const summary = join(cwd, 'summary.md')
  const env = {
    HOME: cwd, PATH: cwd + ':' + process.env.PATH, GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_STEP_SUMMARY: summary, MATRIX_TEST_BUILD: 'stale', MATRIX_BROWSER: 'chrome',
    GITHUB_ACTIONS: 'true'
  }
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    ...args], { cwd, env })
  git('init', '--quiet')
  git('commit', '--allow-empty', '-qm', 'fixture')
  writeFileSync(join(cwd, 'pnpm'), `#!/bin/sh
set -eu
if [ "$2" = check:standards ]; then
  echo "$2 $MATRIX_BROWSER $MATRIX_TEST_BUILD $3 $4" >> steps
else
  echo "$2 $MATRIX_BROWSER $MATRIX_TEST_BUILD" >> steps
fi
if [ "$2" = "$FAIL" ]; then
  if [ "$2" = test:chromium ]; then node --test broken.mjs; fi
  exit 1
fi
if [ "$2" = validate ]; then
  case "$DURING" in
    edit) echo "changed" >> README.md ;;
    replace) DURING=cancel node "$CLI" || exit 0 ;;
    cancel) kill -TERM $$ ;;
  esac
fi
if [ "$2" = test:coverage ] && [ -f tests/partial.test.mjs ]; then node --test tests/partial.test.mjs; fi
if [ "$2" = test:chromium ] && [ -f tests/browser/listing.test.mjs ]; then
  MATRIX_BROWSER=chromium node --test tests/browser/listing.test.mjs
fi
if [ "$2" = test:portable ] && [ -s tests/browser/navigation.test.mjs ]; then
  MATRIX_BROWSER=webkit node --test tests/browser/navigation.test.mjs tests/browser/web.test.mjs tests/browser/portable.test.mjs
fi
if [ "$2" = build ]; then touch "$3/built"; fi
if [ "$2" = report:ux ] && [ -f "$MATRIX_TEST_BUILD/built" ]; then
  echo 'measured the fresh build' >> "$GITHUB_STEP_SUMMARY"
fi
`, { mode: 0o755 })
  writeFileSync(join(cwd, 'broken.mjs'), `import { test } from 'node:test'
test('passes', () => {})
test('closing the viewer', () => { throw Error('2 !== 1') })
`)
  function invoke(extra = {}) {
    writeFileSync(summary, '')
    writeFileSync(join(cwd, 'steps'), '')
    const cli = resolve('scripts/review.mjs')
    return spawnSync(process.execPath, [cli], { cwd, encoding: 'utf8',
      env: { ...env, CLI: cli, FAIL: '', DURING: '', MATRIX_BASE: 'HEAD', ...extra } })
  }
  const read = name => readFileSync(join(cwd, name), 'utf8')
  function review(fail, only = '', base = 'HEAD') {
    const result = invoke({ FAIL: fail, MATRIX_BASE: base, MATRIX_REVIEW: only })
    assert.equal(result.status, fail ? 1 : 0, result.stderr)
    const report = read('reports/review.md')
    assert.equal(read('summary.md'), report)
    return { report, output: result.stdout, steps: read('steps') }
  }
  return { cwd, git, review, invoke, read }
}

test('review reports failures, runs independent checks and never reuses an old site', platform, t => {
  const { review } = workspace(t)
  const failed = review('build')
  assert.doesNotMatch(failed.steps, /test:chromium|test:portable|report:ux|report:size|report:paths/)
  assert.match(failed.report, /test:chromium .*跳过/)
  const partial = review('test:chromium')
  assert.match(partial.steps, /test:portable webkit /)
  assert.match(partial.report, /measured the fresh build/)
  assert.match(partial.report, /test:chromium\n\n- closing the viewer · `2 !== 1`\n/)
  assert.doesNotMatch(partial.report, /- passes/)
  // Logs need a login on GitHub, annotations do not.
  assert.match(partial.output, /^::error title=test:chromium::.*- closing the viewer · `2 !== 1`/m)
  assert.match(failed.output, /^::error title=build::/m)
  const { steps, report } = review('')
  assert.match(report, /核验输入 `[a-f0-9]{64}`/)
  assert.doesNotMatch(partial.report, /核验输入 `[a-f0-9]{64}`/)
  assert.match(steps, /check:standards .* --base HEAD/)
  assert.match(report, /measured the fresh build/)
  assert.doesNotMatch(report, /失败的用例/)
  const site = steps.match(/test:portable webkit (.+)/)[1]
  assert.equal(steps.match(/report:paths chrome (.+)/)[1], site)
  assert.notEqual(site, 'stale')
  assert.equal(existsSync(site), false)
  assert.match(review('', 'chromium', '0'.repeat(40)).report, /跳过（无可比较的提交）/)
  const unavailable = review('', 'chromium', 'f'.repeat(40))
  assert.match(unavailable.report, /跳过（找不到基准提交）/)
  assert.doesNotMatch(unavailable.steps, /check:standards/)
  assert.match(unavailable.steps, /test:chromium/)
  // The two halves together run every step, and only the build twice.
  const names = text => text.trim().split('\n').map(line => line.split(' ')[0])
  const halves = ['chromium', 'webkit'].flatMap(only => names(review('', only).steps))
  assert.deepEqual(halves.sort(), [...names(steps), 'build'].sort())
  assert.doesNotMatch(review('', 'webkit').report, /核验输入 /)
})

test('handoff requires all declared tasks, the same content and an independent review', platform, t => {
  const { cwd, git, review, invoke, read } = workspace(t)
  mkdirSync(join(cwd, 'reports'))
  const save = data => writeFileSync(join(cwd, 'reports/handoff.json'), JSON.stringify(data))
  const signature = report => report.match(/核验输入 `([a-f0-9]{64})`/)[1]
  const verify = () => checkHandoff(cwd)
  assert.throws(verify, /review\.md/)
  review('')
  assert.throws(verify, /handoff\.json/)
  const tasks = ['导航', '搜索'].map(name => ({ name, status: 'passed', evidence: 'main and reverse' }))
  save({ tasks })
  const { report } = review('')
  assert.throws(verify, /导航.*输入/)
  const bindings = () => JSON.parse(handoff(cwd, '--status').stdout).tasks
  for (const [index, task] of tasks.entries()) task.input = bindings()[index].input
  save({ tasks })
  assert.throws(verify, /独立复核/)
  const independent = { status: 'passed', input: signature(report), evidence: 'another reviewer' }
  const completed = { tasks, independent }
  save(completed)
  verify()
  for (const [change, message] of [[{ status: 'interrupted' }, /搜索.*尚未验收/], [{ evidence: '  ' }, /搜索.*缺少证据/]]) {
    save({ tasks: [tasks[0], { ...tasks[1], ...change }], independent })
    assert.throws(verify, message)
  }
  save({ tasks, independent: { ...independent, status: 'pending' } })
  assert.throws(verify, /独立复核.*尚未验收/)
  save({ tasks, independent: { ...independent, evidence: '—' } })
  assert.throws(verify, /独立复核.*缺少证据/)
  for (const scope of [[], [tasks[0], tasks[0]], tasks.slice(0, 1), [...tasks].reverse()]) {
    save({ tasks: scope, independent })
    assert.throws(verify, /任务|没有匹配/)
  }
  save(completed)
  mkdirSync(join(cwd, 'src'))
  writeFileSync(join(cwd, 'src/new.ts'), 'new source')
  assert.throws(verify, /没有匹配/)
  independent.input = signature(review('').report)
  assert.throws(verify, /独立复核记录/)
  save(completed)
  assert.throws(verify, /导航.*输入/)
  const current = bindings()
  tasks[0].input = current[0].input
  tasks[1].reuse = { from: tasks[1].input, input: current[1].input, reason: '  ' }
  save(completed)
  assert.throws(verify, /搜索.*沿用/)
  tasks[1].reuse.reason = '复核新文件只涉及导航，搜索撤销路径和依赖未变'
  save(completed)
  verify()
  // A late result must not inherit the justification for a different source version.
  save({ tasks: [tasks[0], { ...tasks[1], input: 'f'.repeat(64), evidence: '旧要求' }], independent })
  assert.throws(verify, /搜索.*沿用/)
  save(completed)
  // Staging and then committing identical bytes must preserve a valid review.
  git('add', 'src/new.ts')
  verify()
  git('commit', '-qm', 'identical files')
  verify()
  const source = join(cwd, 'src/new.ts')
  rmSync(source)
  assert.throws(verify, /没有匹配/)
  writeFileSync(source, 'new source')
  for (const path of ['.gitignore', 'README.md']) {
    writeFileSync(join(cwd, path), 'changed')
    assert.throws(verify, /没有匹配/)
    rmSync(join(cwd, path))
  }
  verify()
  assert.equal(invoke({ MATRIX_SOAK: '0' }).status, 0)
  assert.doesNotMatch(read('reports/review.md'), /核验输入 /)
  assert.throws(verify, /没有匹配/)
  review('', 'webkit')
  assert.throws(verify, /没有匹配/)
  writeFileSync(join(cwd, 'reports/review.md'), '## Reddit Matrix · 审查未结束\n')
  assert.throws(verify, /审查未结束/)
})

test('an edit during review fails the run instead of reporting a pass', platform, t => {
  const { invoke, read } = workspace(t)
  const result = invoke({ DURING: 'edit' })
  assert.equal(result.status, 1, result.stderr)
  const report = read('reports/review.md')
  assert.match(report, /^## Reddit Matrix · 检查失败/)
  assert.match(report, /输入有变化/)
  assert.doesNotMatch(report, /核验输入 /)
})

test('a slower review cannot replace a newer interrupted run', platform, t => {
  const { invoke, read } = workspace(t)
  const result = invoke({ DURING: 'replace' })
  assert.equal(result.status, 1, result.stderr)
  assert.match(read('reports/review.md'), /^## Reddit Matrix · 审查未结束/)
  assert.doesNotMatch(read('summary.md'), /自动检查通过/)
})

test('task start survives interruption, committed edits and late evidence for a previous requirement', platform, t => {
  const { cwd, git, read, invoke } = workspace(t)
  const file = 'reports/handoff.json'
  const save = data => writeFileSync(join(cwd, file), JSON.stringify(data))
  const status = () => JSON.parse(handoff(cwd, '--status').stdout)
  writeFileSync(join(cwd, 'README.md'), 'existing')
  git('add', 'README.md')
  writeFileSync(join(cwd, 'extra.md'), 'untracked')
  assert.equal(handoff(cwd, '--init', '快速返回', '导航', '搜索').status, 0)
  const plan = JSON.parse(read(file))
  assert.equal(plan.base, git('rev-parse', 'HEAD').toString().trim())
  assert.ok(plan.original['README.md'] && plan.original['extra.md'])
  assert.equal(handoff(cwd, '--init', '覆盖旧任务', '提交').status, 1)
  assert.deepEqual(JSON.parse(read(file)), plan)
  assert.equal(status().tasks.every(task => task.state === 'pending'), true)
  git('commit', '-qm', 'existing files')
  writeFileSync(join(cwd, 'README.md'), 'another change')
  assert.equal(status().original['README.md'], 'changed')
  assert.equal(status().original['extra.md'], 'same')
  assert.equal(invoke({ GITHUB_ACTIONS: '', MATRIX_BASE: '' }).status, 0)
  assert.ok(read('steps').includes('--base ' + plan.base))
  assert.equal(invoke({ GITHUB_ACTIONS: '', MATRIX_BASE: 'HEAD' }).status, 1)
  assert.doesNotMatch(read('reports/review.md'), /核验输入 /)
  for (const task of plan.tasks) task.revision = 1
  save(plan)
  const previous = status()
  plan.goal = '返回结果时保留搜索词'
  plan.revision++
  plan.tasks[1].revision++
  for (const [i, task] of plan.tasks.entries()) {
    Object.assign(task, { input: previous.tasks[i].input, status: 'passed', evidence: '先前的验收' })
  }
  save(plan)
  const next = status()
  assert.notEqual(previous.input, next.input)
  assert.deepEqual(next.tasks.map(task => task.state), ['passed', 'stale'])
  assert.equal(next.review, 'stale')
  assert.equal(next.independent, 'pending')
})

test('parser tasks require an actual passing suite and bind the script contents', platform, t => {
  const { cwd, invoke, read } = workspace(t)
  mkdirSync(join(cwd, 'tests'))
  const parser = join(cwd, 'external.js')
  const suite = join(cwd, 'tests/partial.test.mjs')
  const { status } = handoff(cwd, '--init', '解析器', '列表')
  assert.equal(status, 0)
  const plan = JSON.parse(read('reports/handoff.json'))
  plan.tasks[0].requiresParser = true
  writeFileSync(join(cwd, 'reports/handoff.json'), JSON.stringify(plan))
  assert.equal(invoke().status, 1)
  assert.match(read('reports/review.md'), /MATRIX_PARSER/)
  assert.doesNotMatch(read('reports/review.md'), /核验输入 /)
  const run = () => invoke({ MATRIX_PARSER: parser })
  writeFileSync(parser, 'version one')
  assert.equal(run().status, 1) // No tests discovered
  writeFileSync(suite, "import { test } from 'node:test'\ntest('works', () => {})\ntest.skip('not run', () => {})")
  assert.equal(run().status, 1)
  assert.match(read('reports/review.md'), /解析器.*通过 1.*跳过 1/)
  writeFileSync(suite, "import { test } from 'node:test'\ntest('works', () => {})")
  assert.equal(run().status, 0)
  const report = read('reports/review.md')
  assert.match(report, /解析器.*[a-f0-9]{64}.*通过 1.*跳过 0/)
  const original = report.match(/核验输入 .([a-f0-9]{64})/)[1]
  writeFileSync(parser, 'version two')
  assert.equal(run().status, 0)
  assert.ok(!read('reports/review.md').includes(original))
})

test('a full review checks actual critical results for the requested scenes on their assigned engines', platform, t => {
  const { cwd, read, invoke } = workspace(t)
  mkdirSync(join(cwd, 'tests/browser'), { recursive: true })
  for (const file of new Set(browserCases().map(item => item.file))) writeFileSync(join(cwd, file), '')
  writeFileSync(join(cwd, 'tests/browser/navigation.test.mjs'),
    "import { test } from 'node:test'\ntest('[A1 A7 A8] search snapshots restore their own next page', () => {})")
  writeFileSync(join(cwd, 'tests/browser/web.test.mjs'),
    "import { test } from 'node:test'\ntest('[A1 A8] footprint clearing in another tab supersedes buffered writes', () => {})")
  writeFileSync(join(cwd, 'tests/browser/portable.test.mjs'),
    "import { test } from 'node:test'\ntest('[A2 A3 A4 A8] footprints keep nonconsecutive album views separate from resume', () => {})\n" +
    "test('[A2 A3 A4 A7 A8] footprint resume cannot replace a selection when a gallery arrives across pages', () => {})")
  for (const name of units.A8) writeFileSync(join(cwd, 'tests/' + name + '.test.mjs'), '')
  assert.equal(handoff(cwd, '--init', '旧设置', '排序').status, 0)
  const plan = JSON.parse(read('reports/handoff.json'))
  plan.scenes = ['A8']
  writeFileSync(join(cwd, 'reports/handoff.json'), JSON.stringify(plan))
  function review(values) {
    writeFileSync(join(cwd, 'tests/browser/listing.test.mjs'),
      "import { test } from 'node:test'\ntest('[A8] other', () => {})\n" +
      'for (const skip of ' + JSON.stringify(values) + ") test('[A1 A8] old automatic defaults give way to ' + skip, { skip }, () => {})")
    return invoke()
  }
  for (const values of [[], [true]]) {
    assert.equal(review(values).status, 1)
    assert.match(read('reports/review.md'), /chromium.*D08.*通过 0/)
    assert.match(read('reports/review.md'), /关键用例.*D08.*(?:未运行|全部跳过)/)
    assert.doesNotMatch(read('reports/review.md'), /核验输入 /)
  }
  const ok = review([false, true])
  assert.equal(ok.status, 0, ok.stderr)
  assert.match(read('reports/review.md'), /chromium.*D08.*通过 1.*跳过 1/)
  assert.match(read('reports/review.md'), /webkit.*D33 清除.*通过 1/)
  assert.match(read('reports/review.md'), /webkit.*D33 续看.*通过 1/)
  assert.match(read('reports/review.md'), /webkit.*D33 跨页补图.*通过 1/)
  assert.match(read('reports/review.md'), /核验输入 /)
})
