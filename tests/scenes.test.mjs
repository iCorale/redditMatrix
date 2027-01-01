import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { stripVTControlCharacters } from 'node:util'
import { browserCases, criticalTracker, plan, recommend, testTitles, units } from '../scripts/scenes.mjs'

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

test('critical browser cases are reachable from the code that owns each behavior', () => {
  const cases = browserCases()
  for (const [path, engine, file, prefix] of [
    ['store/ordering.svelte.ts', 'chromium', 'listing', 'old automatic defaults'],
    ['components/Lightbox.svelte', 'webkit', 'portable', 'a pending page shows the lightbox spinner'],
    ['components/lightbox/session.svelte.ts', 'webkit', 'navigation', 'a late refresh cannot interrupt the first viewer import'],
    ['store/listing.svelte.ts', 'webkit', 'navigation', 'a late refresh cannot interrupt the first viewer import'],
    ['store/listing.svelte.ts', 'webkit', 'navigation', 'search snapshots restore their own next page'],
    ['components/Grid.svelte', 'webkit', 'resilience', 'a new wheel owns the return'],
    ['components/lightbox/ViewerToolbar.svelte', 'webkit', 'portable', 'releasing a zoom button'],
    ['components/VideoPlayer.svelte', 'webkit', 'lightbox', 'video surface press stays'],
    ['store/jump.svelte.ts', 'chromium', 'interactions', 'UX short local jumps'],
    ['utils/viewer/posts.ts', 'webkit', 'portable', 'touch gallery never retries'],
    ['utils/feed/paging.ts', 'webkit', 'portable', 'touch gallery never retries'],
    ['components/lightbox/videoStage.svelte.ts', 'webkit', 'portable', 'a visible error cover survives']
  ]) {
    const selected = plan(recommend(['src/' + path]).ids, cases)[engine]
    const matched = selected.filter(item => item.file === 'tests/browser/' + file + '.test.mjs' && item.name.startsWith(prefix))
    assert.equal(matched.length, 1, path)
    assert.ok(matched[0].required, path)
  }
})

test('a missing, ambiguous, mistagged or reassigned critical case fails its scene only', () => {
  const cases = browserCases()
  const spinner = cases.find(item => item.name.startsWith('a pending page shows the lightbox spinner'))
  const rest = cases.filter(item => item !== spinner)
  assert.throws(() => plan(['A4'], rest), /缺少.*spinner/)
  assert.throws(() => plan(['A4'], [...cases, { ...spinner, name: spinner.name + ' again' }]), /歧义.*spinner/)
  assert.throws(() => plan(['A4'], [...rest, { ...spinner, tags: ['A7'] }]), /标签.*spinner/)
  assert.throws(() => plan(['A4'], [...rest, { ...spinner, engine: 'chromium' }]), /内核.*spinner/)
  assert.doesNotThrow(() => plan(['A5'], rest))
})

test('a passing title in another file cannot mask a failed critical case', () => {
  const item = { file: 'tests/browser/portable.test.mjs', name: 'retry (once) + ', tags: ['A7'], required: true }
  const { patterns, required, record } = criticalTracker([item])
  const result = { file: resolve(item.file), name: '[A7] retry (once) + touch' }
  assert.ok(patterns[0].test(result.name))
  record({ ...result, file: resolve('tests/browser/web.test.mjs') }, 'passed')
  record({ ...result, name: '[A7] retry once' }, 'passed')
  record(result, 'failed')
  assert.equal(required[0].passed, 0)
  assert.equal(required[0].failed, 1)
})

test('changed paths suggest all relevant scenes or a visible fallback, including unknown modules', () => {
  assert.deepEqual(recommend(['tests/support/search.mjs']).ids, ['A1', 'A7', 'A8'])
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
  const merged = recommend(['src/store/ordering.svelte.ts', 'src/unknown.ts'], ['A7', 'A4', 'A4'])
  assert.deepEqual(merged.ids, ['A1', 'A4', 'A7'])
  assert.deepEqual(merged.reasons, ['用户指定 → A7 A4', 'src/store/ordering.svelte.ts → A1'])
  assert.deepEqual(merged.other, ['src/unknown.ts'])
  assert.throws(() => recommend([], ['A9']), /未知场景/)
})

test('the CLI lists matched names without starting browsers and rejects empty or partly invalid requests', () => {
  const cli = (...args) => spawnSync(process.execPath, ['scripts/check-scenes.mjs', ...args], {
    env: { ...process.env, MATRIX_TEST_BUILD: 'stale' }, encoding: 'utf8'
  })
  const list = cli('A1', 'A7', '--list')
  assert.equal(list.status, 0, list.stderr)
  assert.match(list.stdout, /chromium.*listing.test.mjs/)
  assert.match(list.stdout, /webkit.*touch gallery never retries/)
  for (const args of [[], ['A4', 'A9'], ['--changed', 'A9'], ['--changed', '--base', 'missing-ref']]) {
    assert.equal(cli(...args).status, 1)
  }
})

test('recommendations merge handoff scenes, explicit intent and changed paths in an isolated checkout', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-scene-changes-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { HOME: cwd, PATH: process.env.PATH, GIT_CONFIG_NOSYSTEM: '1' }
  const run = (bin, ...args) => execFileSync(bin, args, { cwd, env, encoding: 'utf8' })
  const cli = (...args) => run(process.execPath, resolve('scripts/check-scenes.mjs'), '--changed', ...args)
  run('git', 'init', '-q')
  writeFileSync(join(cwd, '.gitignore'), 'reports\ntests\ntools\n')
  run('git', 'add', '.gitignore')
  run('git', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'fixture')
  for (const name of ['tests', 'tools']) symlinkSync(resolve(name), join(cwd, name), 'junction')
  mkdirSync(join(cwd, 'reports'))
  writeFileSync(join(cwd, 'reports/handoff.json'), JSON.stringify({ scenes: ['A2', 'A7'], tasks: [{ name: '跳跃' }] }))
  const clean = cli()
  assert.match(clean, /改动共 0 个路径/)
  assert.match(clean, /pnpm run check:scene A2 A7\n/)
  mkdirSync(join(cwd, 'src/store'), { recursive: true })
  writeFileSync(join(cwd, 'src/store/ordering.svelte.ts'), '')
  const changed = cli('A4', '--base', 'HEAD', 'A7')
  assert.match(changed, /指定.*A4.*A7/)
  assert.match(changed, /交接.*A2.*A7/)
  assert.match(changed, /ordering.svelte.ts.*A1/)
  assert.match(changed, /pnpm run check:scene A1 A2 A4 A7\n/)
  assert.match(changed, /docs\/ACCEPTANCE.md#任务索引/)
  assert.match(changed, /D03.*末帖/)
  assert.match(changed, /webkit.*portable.test.mjs.*a pending page shows the lightbox spinner/)
  assert.match(changed, /pnpm run check:standards --base HEAD/)
})

test('the runner distinguishes a passing parameter from skipped and unexecuted critical cases', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'matrix-scene-run-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const write = (file, source) => {
    mkdirSync(join(cwd, dirname(file)), { recursive: true })
    writeFileSync(join(cwd, file), source)
  }
  // Exercise the real CLI and Node event stream without building or opening browsers.
  const cli = (args = [], color = '0') => spawnSync(process.execPath, [resolve('scripts/check-scenes.mjs'), 'A1', ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined, NO_COLOR: undefined, FORCE_COLOR: color }
  })
  write('scripts/build.mjs', '')
  for (const name of units.A1) write('tests/' + name + '.test.mjs', '')
  for (const file of new Set(browserCases().map(item => item.file))) write(file, '')
  const setup = "import { test } from 'node:test'\ntest('[A1] other', () => {})\n"
  write('tests/browser/web.test.mjs', setup +
    "test('[A1 A8] footprint clearing in another tab supersedes buffered writes', () => {})")
  write('tests/browser/navigation.test.mjs', setup +
    "test('[A1 A3] a late refresh cannot interrupt the first viewer import', () => {})\n" +
    "test('[A1 A7 A8] search snapshots restore their own next page', () => {})")
  function sorting(values) {
    write('tests/browser/listing.test.mjs', setup +
      'for (const skip of ' + JSON.stringify(values) + ") test('[A1 A8] old automatic defaults give way to Best and Today ' + skip, { skip }, () => {})")
  }
  sorting([true, false])
  const list = cli(['--list'])
  assert.equal(list.status, 0, list.stderr)
  assert.match(list.stdout, /chromium.*old automatic defaults/)
  // A terminal can color individual counts even when the CLI is piped.
  for (const color of ['0', '1']) {
    const passed = cli([], color)
    assert.equal(passed.status, 0, passed.stdout + passed.stderr)
    assert.match(stripVTControlCharacters(passed.stdout), /关键用例通过.*old automatic defaults.*通过 1 失败 0 跳过 1$/m)
  }
  sorting([true])
  const skipped = cli()
  assert.equal(skipped.status, 1)
  assert.match(skipped.stdout, /全部跳过.*old automatic defaults/)
  sorting([])
  const absent = cli()
  assert.equal(absent.status, 1)
  assert.match(absent.stdout, /未运行.*old automatic defaults/)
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
