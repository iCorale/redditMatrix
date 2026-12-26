import { execFileSync, spawnSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { appendFileSync, closeSync, fstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reviewInputs } from './check-handoff.mjs'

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

function run(script, { args = [], env = {}, needsSite = false } = {}) {
  if (needsSite && !built) {
    results.push([script, '跳过（构建失败）', '—'])
    return false
  }
  const start = performance.now()
  console.log('\n▶ ' + script)
  writeFileSync(failures, '')
  const result = spawnSync('pnpm', ['run', script, ...args], {
    stdio: 'inherit',
    env: { ...process.env, MATRIX_SOAK: soak, MATRIX_TEST_BUILD: site, GITHUB_STEP_SUMMARY: details,
      // Keep the usual output, and list failed tests in a second file.
      ...script.startsWith('test:') ? { NODE_OPTIONS: '--test-reporter=spec --test-reporter-destination=stdout' +
        ` --test-reporter="${reporter}" --test-reporter-destination="${failures}"` } : {}, ...env }
  })
  if (result.error) console.error(result.error)
  const ok = result.status === 0
  results.push([script, ok ? '通过' : '失败', ((performance.now() - start) / 1000).toFixed(1)])
  if (!ok) process.exitCode = 1
  const list = ok ? '' : readFileSync(failures, 'utf8')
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
  const inputs = reviewInputs()
  mkdirSync(site)
  writeFileSync(details, '')
  // Independent checks still provide evidence when an earlier check fails.
  if (only !== 'webkit') {
    // On GitHub the checkout is clean. Use the PR base or the previous push tip.
    const base = process.env.MATRIX_BASE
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
    run('test:chromium', { needsSite: true })
  }
  if (only !== 'chromium') run('test:portable', { needsSite: true, env: { MATRIX_BROWSER: 'webkit' } })
  if (only !== 'webkit') run('report:ux', { needsSite: true })

  const changed = inputs !== reviewInputs()
  if (changed) process.exitCode = 1
  const complete = !only && soak === '1' && !process.exitCode && results.every(([, state]) => state === '通过')
  const summary = [
    '## Reddit Matrix · ' + (process.exitCode ? '检查失败' : '自动检查通过'),
    '',
    [started, revision + (dirty ? '（含工作区改动）' : ''), process.version, process.platform, process.arch].join(' · '),
    '',
    '长滚动轮数 ' + (soak === '1' ? 10 : 1) + '。' +
      (process.env.MATRIX_PARSER ? '已指定外部解析器。' : '未设置 MATRIX_PARSER，外部解析器用例跳过。') +
      (only ? '只跑 ' + only + ' 部分。' : '') + '浏览器使用模拟素材，真机体验未验证。',
    '',
    '| 检查 | 状态 | 秒 |',
    '| --- | --- | ---: |',
    ...results.map(row => '| ' + row.join(' | ') + ' |'),
    '',
    ...changed ? ['审查期间输入有变化，需重验。', ''] : [],
    ...failed.length ? ['### 失败的用例', '', ...failed] : []
  ].join('\n')
  const signature = complete ? '\n核验输入 `' + inputs + '`\n' : ''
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
