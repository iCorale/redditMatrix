import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { test } from 'node:test'
import { plan } from '../tools/benchmarks/plan.mjs'
import { firstBuild, percentiles, readGroups } from '../tools/benchmarks/muted/samples.mjs'

test('baseline source and original synthetic fixture survive a clean checkout', () => {
  const clip = 'tools/benchmarks/fixtures/local-bars-440.mp4'
  assert.equal(createHash('sha256').update(readFileSync(clip)).digest('hex'),
    '9bfa355304b7344aa7a2972c48789ce4013a32dfb3e4b323b354493fc97d0023')
  for (const mode of ['video', 'retention', 'compare']) {
    const result = spawnSync(process.execPath, ['tools/benchmarks/run.mjs', mode, '--list'], {
      encoding: 'utf8', env: { ...process.env, MATRIX_BROWSER: 'chromium' }
    })
    assert.equal(result.status, 0, result.stderr)
    const jobs = [...plan(mode)]
    assert.equal(result.stdout.trim().split('\n').length, jobs.length)
    assert.equal(new Set(jobs.map(job => job.log)).size, jobs.length)
    for (const { script } of jobs) {
      const file = script === 'experience' ? 'tests/browser/experience.mjs' : 'tools/benchmarks/' + script + '.mjs'
      assert.ok(existsSync(file), file)
    }
  }
  assert.throws(() => [...plan('video', 'unknown')], /MATRIX_BROWSER/)
  assert.throws(() => [...plan('other')], /report:baseline/)
})

test('comparison pairs alternate the two builds and keep fresh WebKit starts separate', () => {
  const jobs = [...plan('compare')]
  const batch = name => jobs.filter(job => job.log.startsWith(name + '/'))
  for (const [left, right, size] of [['serial', 'order', 56], ['release', 'reverse', 42]]) {
    const a = batch(left), b = batch(right)
    assert.equal(a.length, size)
    assert.equal(b.length, size)
    for (const [i, job] of a.entries()) {
      assert.equal(job.log.split('/')[1], b[i ^ 1].log.split('/')[1])
      assert.notEqual(job.version, a[i ^ 1].version)
    }
  }
  assert.equal(batch('startup').length, 78)
  for (const profile of ['normal', 'slow']) {
    const regular = batch('startup').filter(job => job.env.PROFILE === profile && !job.log.endsWith('-0.log'))
    assert.equal(regular.length, 36)
    for (let i = 0; i < 3; i++) {
      const at = regular.filter((_, j) => j % 3 === i)
      for (const v of ['base', 'trial', 'bare']) assert.equal(at.filter(job => job.version === v).length, 4)
    }
  }
  assert.deepEqual(batch('bare-order').map(job => job.engine), Array(12).fill(['chromium', 'chromium', 'webkit', 'webkit']).flat())
  assert.equal(jobs.length, 324)
})

test('measurements exclude warm-up and reject missing groups, skipped cases and invalid timings', t => {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-bench-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const output = (n, skipped) => {
    const rows = ['off', 'brief', 'expanded', 'deep'].flatMap(mode => Array(5).fill('VIDEO_BENCH ' + JSON.stringify({ mode })))
    writeFileSync(join(dir, 'webkit-base-' + n + '.log'), [...rows, 'ℹ pass 20', 'ℹ fail 0', 'ℹ skipped ' + skipped].join('\n'))
  }
  const read = () => readGroups(dir, 'webkit', 'base')
  output(0, 1)
  for (let i = 1; i <= 5; i++) output(i, 0)
  assert.throws(read, /webkit-base-6/)
  output(6, 1)
  assert.throws(read, /webkit-base-6/)
  output(6, 0)
  assert.equal(read().flat().length, 120)
  assert.deepEqual(firstBuild([[1, 2, 3, 4], [5, 6, 7, 8]], 'base'), [1, 3, 6, 8])
  assert.deepEqual(percentiles(Array.from({ length: 60 }, (_, i) => 60 - i)), [30, 57, 60])
  assert.throws(() => percentiles([0, -1]))
})

test('resume requires all expected tests to finish successfully on the selected run', async () => {
  const { complete } = await import('../tools/benchmarks/run.mjs')
  const job = [...plan('video')][0]
  const logs = ['ℹ pass 4', 'ℹ fail 0', 'ℹ skipped 0', 'ℹ cancelled 0', 'ℹ todo 0']
  assert.ok(complete(job, logs.join('\n')))
  for (const [i, line] of ['ℹ pass 3', 'ℹ fail 1', 'ℹ skipped 1', 'ℹ cancelled 1', 'ℹ todo 1'].entries()) {
    assert.equal(complete(job, logs.with(i, line).join('\n')), false)
  }
  assert.equal(complete(job, logs.slice(0, 2).join('\n')), false)
})

test('a cancelled or truncated swipe remains listed without breaking the replacement run', t => {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-retry-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'webkit-normal-base-1.log')
  writeFileSync(file + '.1.failed', 'ℹ fail 0\nℹ cancelled 1\n')
  writeFileSync(file + '.2.failed', 'CLIP {"current":')
  writeFileSync(file, 'CLIP {"current":{"frame":10,"advance":30}}\nℹ fail 0\n')
  const run = () => spawnSync(process.execPath, ['tools/benchmarks/sound/sequence.mjs', dir, '.'], { encoding: 'utf8' })
  const result = run()
  assert.equal(result.status, 0, result.stderr)
  const items = JSON.parse(readFileSync(join(dir, 'sequence.json')))
  assert.equal(items.length, 3)
  assert.equal(items.filter(item => item.failed).length, 2)
  assert.deepEqual(items.filter(item => item.advance).map(item => item.advance), [30])
  writeFileSync(file, 'CLIP {"current":\nℹ fail 0\n')
  assert.notEqual(run().status, 0)
})
