import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkAssets } from '../scripts/check-assets.mjs'

test('build guard rejects a wrong public base or missing manifest icon', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'matrix-assets-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const write = (file, body) => writeFile(join(dir, file), body)
  const entry = base => write('index.html', [
    '<link rel="manifest" href="' + base + 'app.webmanifest">',
    '<script src="' + base + 'main.js"></script>',
    '<link href="' + base + 'main.css">'
  ].join(''))
  await write('main.js', 'export {}')
  await write('main.css', 'body{}')
  await write('app.webmanifest', JSON.stringify({ icons: [{ src: './app.png' }] }))
  await entry('/redditMatrix/')
  await assert.rejects(checkAssets(dir, '/redditMatrix/'), /app.png/)
  await write('app.png', 'icon')
  assert.equal(await checkAssets(dir, '/redditMatrix/'), 4)
  await assert.rejects(checkAssets(dir, '/'), /app.webmanifest/)
  await entry('/')
  assert.equal(await checkAssets(dir, '/'), 4)
  await assert.rejects(checkAssets(dir, '/redditMatrix/'), /Unexpected asset URL/)
})

test('architecture guard rejects runtime cycles and upward dependencies', async () => {
  const { checkArchitecture } = await import('../scripts/check-architecture.mjs')
  const graph = new Map([
    ['pages/feed.svelte', ['components/Grid.svelte']],
    ['components/Grid.svelte', ['store/feed.ts', 'utils/window.ts']],
    ['store/feed.ts', ['utils/window.ts']],
    ['utils/window.ts', []]
  ])
  checkArchitecture(graph)
  graph.set('store/feed.ts', ['components/Grid.svelte'])
  assert.throws(() => checkArchitecture(graph), /Invalid dependency/)
  graph.set('store/feed.ts', ['store/items.ts'])
  graph.set('store/items.ts', ['store/feed.ts'])
  assert.throws(() => checkArchitecture(graph), /Circular import/)
})

test('gzip sizes count entry assets once and partition all lazy and nested chunks', async t => {
  const { checkSize, measureAssets } = await import('../scripts/report-size.mjs')
  const { gzipSync } = await import('node:zlib')
  const dir = await mkdtemp(join(tmpdir(), 'matrix-size-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  await mkdir(join(dir, 'assets', 'nested'), { recursive: true })
  await writeFile(join(dir, 'index.html'), [
    '<link rel="modulepreload" href="/base/assets/main.js">',
    '<script src="/base/assets/main.js?v=1"></script>',
    '<link rel="stylesheet" href="/base/assets/main.css">'
  ].join(''))
  const decoders = ['nested/worker.wasm', 'jpeg.worker-AB12_-34.js', 'nested/png.worker.js']
  for (const file of ['main.js', 'main.css', 'viewer.js', 'other.worker.js', ...decoders]) {
    await writeFile(join(dir, 'assets', file), file)
  }
  const result = await measureAssets(dir)
  const size = file => gzipSync(file).byteLength
  assert.equal(result.entry, size('main.js') + size('main.css'))
  assert.equal(result.app, result.entry + size('viewer.js') + size('other.worker.js'))
  assert.equal(result.decoder, decoders.reduce((sum, file) => sum + size(file), 0))
  assert.equal(result.total, result.app + result.decoder)
  checkSize(result)
  // Only an oversized entry fails. Totals are reported, never enforced.
  const most = { ...result, entry: 80 * 1024, app: 1e9, decoder: 1e9, total: 1e9 }
  checkSize(most)
  assert.throws(() => checkSize({ ...most, entry: most.entry + 1 }), /Entry gzip/)
  assert.throws(() => checkSize({ ...most, entry: undefined }), /Missing/)
  await rm(join(dir, 'assets', 'main.css'))
  await assert.rejects(measureAssets(dir), /Missing entry assets/)
})

test('architecture plugin follows lazy imports in the resolved build graph', async () => {
  const { architecturePlugin } = await import('../scripts/check-architecture.mjs')
  const file = name => join(process.cwd(), 'src', name)
  const graph = new Map([
    [file('main.ts'), { importedIds: [file('App.svelte')], dynamicallyImportedIds: [] }],
    [file('App.svelte'), { importedIds: [file('utils/helpers.ts')], dynamicallyImportedIds: [] }],
    [file('utils/helpers.ts'), { importedIds: [], dynamicallyImportedIds: [file('components/Grid.svelte')] }],
    [file('components/Grid.svelte'), { importedIds: [], dynamicallyImportedIds: [] }]
  ])
  const context = { getModuleIds: () => graph.keys(), getModuleInfo: id => graph.get(id) }
  const check = () => architecturePlugin().buildEnd.call(context)
  assert.throws(check, /Invalid dependency: utils\/helpers.ts -> components\/Grid.svelte/)
  graph.get(file('utils/helpers.ts')).dynamicallyImportedIds = []
  check()
})

test('coverage fails on a missing module, a local regression or a lower aggregate', async () => {
  const { checkCoverage } = await import('../scripts/report-coverage.mjs')
  const metric = pct => ({ total: 100, covered: pct, pct })
  const listing = join(process.cwd(), 'src/store/listing.svelte.ts')
  const storage = join(process.cwd(), 'src/store/persistence.ts')
  const webValue = join(process.cwd(), 'src/store/webValue.svelte.ts')
  const report = {
    total: { lines: metric(53), functions: metric(66), branches: metric(75) },
    [listing]: { lines: metric(90) },
    [storage]: { lines: metric(90) },
    [webValue]: { lines: metric(90) }
  }
  assert.match(checkCoverage(report), /branches 75%/)
  for (const key of Object.keys(report.total)) {
    const total = { ...report.total, [key]: metric(report.total[key].pct - 1) }
    assert.throws(() => checkCoverage({ ...report, total }), new RegExp(key))
  }
  for (const key of [listing, storage, webValue]) {
    assert.throws(() => checkCoverage({ ...report, [key]: { lines: metric(89) } }), /minimum 90%/)
  }
  assert.throws(() => checkCoverage({ ...report, [storage]: undefined }), /Missing coverage/)
})

test('size reports flag growth above 2 KiB and show added, removed and renamed hashes', async () => {
  const { growthNote, moduleChanges } = await import('../scripts/report-size.mjs')
  assert.equal(growthNote(2048), '合计比基线 +2.00 KiB')
  assert.equal(growthNote(-1024), '合计比基线 -1.00 KiB')
  assert.match(growthNote(2049), /说明原因/)
  const changes = moduleChanges(new Map([
    ['index-x-Yz1234.js', 100], ['index-abcdefgh.css', 20], ['extra.js', 8]
  ]), { index: 115, old: 9 })
  assert.deepEqual(changes, [['index', 120, 5], ['extra', 8, 8], ['old', 0, -9]])
})
