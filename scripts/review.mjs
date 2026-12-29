import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { comparisonBase, readHandoff, reviewState } from './check-handoff.mjs'

const report = 'reports/review.md'
const pending = 'reports/.review-' + randomUUID() + '.tmp'
const started = new Date().toISOString()
const soak = process.env.MATRIX_SOAK ?? '1'
// GitHub splits the review: Chromium and the static checks on Linux, WebKit on a Mac.
const only = process.env.MATRIX_REVIEW
const work = mkdtempSync(join(tmpdir(), 'matrix-review-'))
const site = join(work, 'site')
const details = join(work, 'metrics.md')
const failures = join(work, 'failures.md')
const reporter = fileURLToPath(new URL('failures.mjs', import.meta.url))
const results = []
const failed = []
const totals = []
let parserCounts
const counts = data => '通过 ' + data.passed + '，失败 ' + data.failed + '，跳过 ' + data.skipped +
  '，待办 ' + data.todo + '，取消 ' + data.cancelled

function run(script, { args = [], env = {}, needsSite = false, tracker } = {}) {
  if (needsSite && !built) {
    results.push([script, '跳过（构建失败）', '—'])
    return false
  }
  const start = performance.now()
  console.log('\n▶ ' + script)
  writeFileSync(failures, '')
  const result = spawnSync('pnpm', ['run', script, ...args], {
    stdio: 'inherit',
    env: { ...process.env, MATRIX_TRACK_SCENES: tracker ? '1' : '', MATRIX_SOAK: soak, MATRIX_TEST_BUILD: site, GITHUB_STEP_SUMMARY: details,
      // Keep the usual output, and list failed tests in a second file.
      ...script.startsWith('test:') ? { NODE_OPTIONS: '--test-reporter=spec --test-reporter-destination=stdout' +
        ` --test-reporter="${reporter}" --test-reporter-destination="${failures}"` } : {}, ...env }
  })
  if (result.error) console.error(result.error)
  const ok = result.status === 0
  results.push([script, ok ? '通过' : '失败', ((performance.now() - start) / 1000).toFixed(1)])
  if (!ok) process.exitCode = 1
  const lines = readFileSync(failures, 'utf8').split('\n')
  for (const line of lines.filter(line => line.startsWith('['))) {
    const [kind, data] = JSON.parse(line)
    if (kind === 'total') totals.push('- `' + script + '` ' + counts(data))
    if (kind === 'parser' && script === 'test:coverage') parserCounts = data
    if (kind === 'case' && data.engine === tracker?.engine) tracker.record(data, data.status)
  }
  for (const { item, passed, failed, skipped } of tracker?.required ?? []) {
    const state = failed ? '失败' : passed ? '通过' : skipped ? '全部跳过' : '未运行'
    totals.push('- ' + item.engine + ' · ' + item.required + ' · ' + state +
      '（通过 ' + passed + '，失败 ' + failed + '，跳过 ' + skipped + '）')
    if (!passed || failed) {
      results.push([item.engine + ' 关键用例 · ' + item.required, state, '—'])
      process.exitCode = 1
    }
  }
  const list = ok ? '' : lines.filter(line => line.startsWith('- ')).join('\n')
  if (list) failed.push(script + '\n\n' + list)
  // Reading a log on GitHub needs a login, reading an annotation does not.
  if (!ok && process.env.GITHUB_ACTIONS) {
    console.log(`::error title=${script}::` + (list || 'failed').trim().replaceAll('%', '%25').replaceAll('\n', '%0A'))
  }
  if (result.signal) throw Error(script + ' interrupted by ' + result.signal)
  return ok
}

let built = false
let output
try {
  mkdirSync('reports', { recursive: true })
  // Each run owns its file descriptor. Replacing the path at startup unlinks
  // the old run's file, so even a late write cannot overwrite a newer run.
  writeFileSync(pending, '## Reddit Matrix · 审查未结束\n\n' + started + '\n', { flag: 'wx' })
  output = openSync(pending, 'r+')
  renameSync(pending, report)
  const revision = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim()
  const dirty = execFileSync('git', ['status', '--porcelain'], { encoding: 'utf8' }).length > 0
  const handoff = readHandoff()
  const { input, required, parser } = reviewState('.', handoff, { includeOptionalParser: true })
  const trackers = {}
  if (handoff?.scenes?.length) {
    const { criticalTracker, plan, recommend } = await import('./scenes.mjs')
    const { changedFiles } = await import('./check-standards.mjs')
    const { ids } = recommend(changedFiles().paths, [], handoff.scenes)
    const selected = plan(ids)
    for (const engine of ['chromium', 'webkit']) trackers[engine] = { engine, ...criticalTracker(selected[engine]) }
  }
  mkdirSync(site)
  writeFileSync(details, '')
  // Independent checks still provide evidence when an earlier check fails.
  if (only !== 'webkit') {
    // On GitHub the checkout is clean. Use the PR base or the previous push tip.
    const base = process.env.GITHUB_ACTIONS ? process.env.MATRIX_BASE : comparisonBase()
    if (handoff?.base && base && base !== handoff.base &&
      execFileSync('git', ['rev-parse', '--verify', '--end-of-options', base + '^{commit}'], { encoding: 'utf8' }).trim() !== handoff.base) {
      throw Error('MATRIX_BASE 与交接起点不一致，请核对任务范围')
    }
    if (process.env.GITHUB_ACTIONS && (!base || /^0+$/.test(base))) {
      results.push(['check:standards', '跳过（无可比较的提交）', '—'])
    } else if (process.env.GITHUB_ACTIONS && /^[0-9a-f]{40}$/.test(base) &&
      spawnSync('git', ['cat-file', '-e', base + '^{commit}']).status !== 0) {
      // A force push can remove the only ref to the previous tip.
      results.push(['check:standards', '跳过（找不到基准提交）', '—'])
    } else run('check:standards', { args: base ? ['--base', base] : [] })
    for (const script of ['validate', 'lint', 'format:check', 'test:coverage', 'test:scale']) run(script)
  }
  built = run('build', { args: [site] })
  if (only !== 'webkit') {
    run('report:size', { args: [site], needsSite: true })
    run('report:paths', { needsSite: true })
    run('test:chromium', { needsSite: true, tracker: trackers.chromium })
  }
  if (only !== 'chromium') run('test:portable', { needsSite: true, tracker: trackers.webkit, env: { MATRIX_BROWSER: 'webkit' } })
  if (only !== 'webkit') run('report:ux', { needsSite: true })

  const parserResult = (parser ? '外部解析器 SHA-256 `' + parser + '`' : process.env.MATRIX_PARSER ?
    '已指定外部解析器' : '未设置 MATRIX_PARSER，外部解析器用例跳过') +
    (parserCounts ? '，' + counts(parserCounts) : '，无执行记录') + '。'
  if (required && only !== 'webkit' && (!parser || !parserCounts?.passed || parserCounts.passed !== parserCounts.tests)) {
    results.push(['外部解析器必测', '失败', '—'])
    process.exitCode = 1
  }
  const end = reviewState('.', readHandoff(), { includeOptionalParser: true })
  const changed = input !== end.input || parser !== end.parser
  if (changed) process.exitCode = 1
  const complete = !only && soak === '1' && !process.exitCode && results.every(([, state]) => state === '通过')
  const summary = [
    '## Reddit Matrix · ' + (process.exitCode ? '检查失败' : '自动检查通过'),
    '',
    [started, revision + (dirty ? '（含工作区改动）' : ''), process.version, process.platform, process.arch].join(' · '),
    '',
    '长滚动轮数 ' + (soak === '1' ? 10 : 1) + '。' +
      parserResult +
      (only ? '只跑 ' + only + ' 部分。' : '') + '浏览器使用模拟素材，真机体验未验证。',
    '',
    '| 检查 | 状态 | 秒 |',
    '| --- | --- | ---: |',
    ...results.map(row => '| ' + row.join(' | ') + ' |'),
    '',
    ...totals, '',
    ...changed ? ['审查期间输入有变化，需重验。', ''] : [],
    ...failed.length ? ['### 失败的用例', '', ...failed] : []
  ].join('\n')
  const signature = complete ? '\n核验输入 `' + input + '`\n' : ''
  const markdown = summary + '\n' + readFileSync(details, 'utf8') + signature
  writeFileSync(output, markdown)
  if (!fstatSync(output).nlink) throw Error('本轮审查已被替代，未更新报告')
  console.log('\n' + summary + signature)
  console.log('Report: ' + report)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown)
} finally {
  if (output !== undefined) closeSync(output)
  rmSync(pending, { force: true })
  rmSync(work, { recursive: true, force: true })
}
