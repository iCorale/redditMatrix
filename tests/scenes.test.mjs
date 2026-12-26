import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { browserCases, plan, recommend, testTitles, units } from '../scripts/scenes.mjs'

test('scene prefixes allow adjoining titles and leave unrelated brackets alone', t => {
  const dir = mkdtempSync(join(tmpdir(), 'matrix-titles-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, 'examples.test.mjs')
  writeFileSync(file, "test('[A7]paging', fn)\ntest('[A4 A7]\\tgallery', fn)\ntest('[Safari] focus', fn)")
  assert.deepEqual(testTitles(file), [
    { tags: ['A7'], name: 'paging' },
    { tags: ['A4', 'A7'], name: 'gallery' },
    { tags: [], name: '[Safari] focus' }
  ])
  for (const label of ['[A9]', '[A4 A9]', '[A4,A7]']) {
    writeFileSync(file, "test('" + label + " example', fn)")
    assert.throws(() => testTitles(file), /场景标签无效/)
  }
})

test('every scene selects real unit and browser tests, shared cases run once in the right engine', () => {
  const cases = browserCases()
  for (const id of Object.keys(units)) {
    const { node, webkit, chromium } = plan([id], cases)
    assert.ok(node.length && webkit.length, id)
    assert.ok([...webkit, ...chromium].every(item => item.tags.includes(id)))
  }
  const both = plan(['A4', 'A7', 'A7'], cases)
  assert.equal(both.webkit.filter(item => item.name.includes('touch gallery never retries')).length, 1)
  assert.ok(both.chromium.some(item => item.file.endsWith('interactions.test.mjs')))
  assert.equal(new Set(both.node).size, both.node.length)
  assert.throws(() => plan(['A7', 'A1'], cases.filter(item => !item.tags.includes('A7'))), /A7/)
})

test('changed paths suggest all relevant scenes or a visible fallback, including unknown modules', () => {
  assert.deepEqual(recommend(['src/utils/feed/retry.ts']).ids, ['A7'])
  assert.deepEqual(recommend(['src/store/listing.svelte.ts', 'src/utils/feed/model.ts']).ids, ['A1', 'A2', 'A4', 'A7'])
  assert.deepEqual(recommend(['src/components/lightbox/controls.svelte.ts']).ids, ['A3', 'A4', 'A5', 'A6'])
  assert.deepEqual(recommend(['src/pages/index.svelte']).ids, ['A1'])
  assert.ok(recommend(['src/utils/viewer/audioSession.ts']).ids.includes('A6'))
  assert.ok(recommend(['src/new-module.ts']).review)
  assert.ok(recommend(['scripts/review.mjs']).review)
  assert.ok(!recommend(['docs/UX.md']).review)
  const fix = recommend(['src/utils/feed/retry.ts', 'tests/state.test.mjs', 'tests/browser/portable.test.mjs'])
  assert.deepEqual(fix.ids, ['A7'])
  assert.equal(fix.review, false)
  assert.deepEqual(fix.tests, ['node · tests/state.test.mjs', 'webkit · tests/browser/portable.test.mjs'])
})

test('the CLI lists matched names without starting browsers and rejects empty or partly invalid requests', () => {
  const cli = (...args) => spawnSync(process.execPath, ['scripts/check-scenes.mjs', ...args], {
    env: { ...process.env, MATRIX_TEST_BUILD: 'stale' }, encoding: 'utf8'
  })
  const list = cli('A1', 'A7', '--list')
  assert.equal(list.status, 0, list.stderr)
  assert.match(list.stdout, /chromium.*listing.test.mjs/)
  assert.match(list.stdout, /webkit.*touch gallery never retries/)
  for (const args of [[], ['A4', 'A9'], ['--changed', '--base', 'missing-ref']]) {
    assert.equal(cli(...args).status, 1)
  }
})

test('lightbox modules recommend their interaction and lifecycle scenarios', () => {
  for (const [file, expected] of [
    ['ViewerToolbar.svelte', ['A1', 'A3', 'A4', 'A5', 'A6', 'A7']],
    ['openingInput.ts', ['A2', 'A3', 'A8']],
    ['videoStage.svelte.ts', ['A3', 'A4', 'A6']],
    ['videoLookup.svelte.ts', ['A3', 'A4', 'A6', 'A8']],
    ['diagnosticTools.ts', ['A1', 'A3', 'A4', 'A5', 'A6']],
    ['photoStage.svelte.ts', ['A3', 'A4', 'A5', 'A8']]
  ]) assert.deepEqual(recommend(['src/components/lightbox/' + file]).ids, expected, file)
})

test('measurement sources select the matching lifecycle, reporting and playback checks', () => {
  const deep = recommend(['src/utils/viewer/deepVisit.ts']).ids
  assert.deepEqual(deep, ['A1', 'A3', 'A4', 'A5', 'A6', 'A8'])
  assert.deepEqual(recommend(['src/utils/viewer/videoMetrics.ts']).ids, ['A1', 'A4', 'A6'])
  assert.deepEqual(recommend(['src/components/lightbox/MeasurementRecord.svelte']).ids, deep)
  const full = plan(deep)
  assert.ok(full.node.includes('tests/measurement.test.mjs'))
  assert.ok(full.webkit.some(item => item.file === 'tests/browser/measurement.test.mjs'))
})
