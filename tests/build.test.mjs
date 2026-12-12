import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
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
