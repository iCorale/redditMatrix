import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

test('review reports failures, runs independent checks and never reuses an old site', {
  skip: process.platform === 'win32'
}, t => {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-review-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const summary = join(cwd, 'summary.md')
  const env = {
    HOME: cwd, PATH: cwd + ':' + process.env.PATH, GIT_CONFIG_NOSYSTEM: '1',
    GITHUB_STEP_SUMMARY: summary, MATRIX_TEST_BUILD: 'stale', MATRIX_BROWSER: 'chrome',
    GITHUB_ACTIONS: 'true'
  }
  execFileSync('git', ['init', '--quiet'], { cwd, env })
  execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    'commit', '--allow-empty', '-qm', 'fixture'], { cwd, env })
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
if [ "$2" = build ]; then touch "$3/built"; fi
if [ "$2" = report:ux ] && [ -f "$MATRIX_TEST_BUILD/built" ]; then
  echo 'measured the fresh build' >> "$GITHUB_STEP_SUMMARY"
fi
`, { mode: 0o755 })
  writeFileSync(join(cwd, 'broken.mjs'), `import { test } from 'node:test'
test('passes', () => {})
test('closing the viewer', () => { throw Error('2 !== 1') })
`)
  function review(fail, only, base = 'HEAD') {
    writeFileSync(summary, '')
    writeFileSync(join(cwd, 'steps'), '')
    const result = spawnSync(process.execPath, [resolve('scripts/review.mjs')], { cwd, env: { ...env, FAIL: fail, MATRIX_BASE: base, ...only && { MATRIX_REVIEW: only } } })
    assert.equal(result.status, fail ? 1 : 0, result.stderr.toString())
    const report = readFileSync(join(cwd, 'reports/review.md'), 'utf8')
    assert.equal(readFileSync(summary, 'utf8'), report)
    return { report, output: result.stdout.toString(), steps: readFileSync(join(cwd, 'steps'), 'utf8') }
  }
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
  assert.match(steps, /check:standards .* --base HEAD/)
  assert.match(review('', 'chromium', '0'.repeat(40)).report, /跳过（无可比较的提交）/)
  const unavailable = review('', 'chromium', 'f'.repeat(40))
  assert.match(unavailable.report, /跳过（找不到基准提交）/)
  assert.doesNotMatch(unavailable.steps, /check:standards/)
  assert.match(unavailable.steps, /test:chromium/)
  assert.match(report, /measured the fresh build/)
  assert.doesNotMatch(report, /失败的用例/)
  const site = steps.match(/test:portable webkit (.+)/)[1]
  assert.equal(steps.match(/report:paths chrome (.+)/)[1], site)
  assert.notEqual(site, 'stale')
  assert.equal(existsSync(site), false)
  // The two halves together run every step, and only the build twice.
  const names = text => text.trim().split('\n').map(line => line.split(' ')[0])
  const halves = ['chromium', 'webkit'].flatMap(only => names(review('', only).steps))
  assert.deepEqual(halves.sort(), [...names(steps), 'build'].sort())
})
