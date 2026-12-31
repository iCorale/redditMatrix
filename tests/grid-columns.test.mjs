import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, buildLayout, isCompact, readingPoint, readingTop, planPictures, needsPage
before(async () => {
  server = await createModuleServer()
  ;({ buildLayout, isCompact } = await server.ssrLoadModule('/src/utils/photo/window.ts'))
  ;({ readingPoint, readingTop } = await server.ssrLoadModule('/src/utils/feed/position.ts'))
  ;({ planPictures } = await server.ssrLoadModule('/src/utils/feed/visibility.ts'))
  ;({ needsPage } = await server.ssrLoadModule('/src/utils/feed/paging.ts'))
})
after(() => server?.close())

const posts = Array.from({ length: 80 }, (_, i) => ({
  id: 'sky-' + i, width: 1200, height: 900, url: 'https://images.example/sky-' + i + '.jpg'
}))
const sizes = new Map()

test('explicit columns have independent desktop and compact geometry', () => {
  for (const [width, mode, count, compact] of [
    [390, 'single', 1, false], [390, 'double', 2, true], [390, 'auto', 1, false],
    [1441, 'single', 1, false], [1441, 'double', 2, false], [1441, 'auto', 3, false]
  ]) {
    const grid = buildLayout(posts, width, sizes, mode)
    assert.equal(grid.columns.length, count)
    assert.equal(isCompact(grid), compact)
  }
})

test('a visible preferred photo wins over the screen centre without moving its original position', () => {
  const grid = buildLayout(posts, 390, sizes, 'double')
  const resized = buildLayout(posts, 390, sizes, 'single')
  const top = 986, height = 844
  const centre = readingPoint(grid, posts, top, height)
  assert.equal(readingPoint(grid, posts, top, height, 'sky-0').id, centre.id)
  const preferred = readingPoint(grid, posts, top, height, 'sky-13')
  assert.equal(preferred.index, 13)
  assert.notEqual(centre.index, preferred.index)
  assert.equal(readingTop(preferred, grid, 90, height), top + 90)
  const adjusted = readingTop(preferred, resized, 90, height)
  const box = resized.byIndex[preferred.index]
  assert.ok(box.top + 90 - adjusted < height && box.bottom + 90 - adjusted > 0)
})

test('a very tall chart preserves the point under the centre after a column change', () => {
  const chart = [{ id: 'sky', width: 1200, height: 12000 }]
  const before = buildLayout(chart, 390, sizes, 'single')
  const after = buildLayout(chart, 390, sizes, 'double')
  const point = readingPoint(before, chart, 1920, 840)
  assert.equal(point.fraction, 0.6)
  const top = readingTop(point, after, 0, 840)
  assert.equal((top + 420) / after.byIndex[0].bottom, 0.6)
})

test('compact paging covers a full extra screen and leads motion in either direction', () => {
  const grid = buildLayout(posts, 384, sizes, 'double')
  const vh = 844, top = 2 * vh
  const plan = motion => {
    const { active, primes } = planPictures(grid, posts, top, vh, null, false, motion, 572)
    return new Set([...active.keys()].map(i => posts[i].url).concat(primes))
  }
  const idle = plan(0), down = plan(vh), up = plan(-vh)
  for (const box of grid.byIndex) {
    const url = posts[box.index].url
    assert.equal(idle.has(url), box.bottom > top - vh && box.top < top + 2 * vh)
    assert.equal(down.has(url), box.bottom > top - vh && box.top < top + 2.5 * vh)
    assert.equal(up.has(url), box.bottom > top - 1.5 * vh && box.top < top + 2 * vh)
  }
  assert.equal(needsPage(vh * 3, vh, posts.length, true), false)
  assert.equal(needsPage(vh * 3 - 1, vh, posts.length, true), true)
  assert.equal(needsPage(vh * 3, vh, posts.length, false), true)
})
