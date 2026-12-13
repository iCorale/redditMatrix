import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { get } from 'svelte/store'
import { createModuleServer } from './support/modules.mjs'

let server, createListing, buildLayout, reflowLayout, mountedCards, restoredTop
before(async () => {
  server = await createModuleServer()
  ;({ createListing } = await server.ssrLoadModule('/src/store/listing.ts'))
  ;({ buildLayout, reflowLayout, mountedCards } = await server.ssrLoadModule('/src/utils/photo/window.ts'))
  ;({ restoredTop } = await server.ssrLoadModule('/src/utils/feed/position.ts'))
})
after(() => server?.close())

const source = { subreddit: 'space', query: '', sort: 'best' }
const pageSize = 50
function post(index) {
  return {
    id: 'p' + index, postName: 't3_' + index, title: 'Night sky ' + index,
    width: 1200, height: 700 + (index % 9) * 65, url: 'https://images.example/' + index + '.jpg'
  }
}

function heap() {
  global.gc?.()
  return process.memoryUsage().heapUsed
}

// Report costs without making shared CI machines pass a wall-clock threshold.
for (const count of [10_000, 50_000]) {
  test('append, visit and restore ' + count + ' posts', async t => {
    const before = heap()
    let received = 0
    const listing = createListing(async (_, cursor) => {
      assert.equal(cursor, received ? 't3_' + (received - 1) : '')
      return Array.from({ length: pageSize }, () => post(received++))
    })
    listing.reset(source)
    const sizes = new Map()
    const layout = buildLayout([], 900, sizes)
    const start = performance.now()
    let first
    while (received < count) {
      await listing.load('auto')
      const { list } = get(listing)
      const previous = layout.byIndex.at(-1)
      reflowLayout(layout, list.posts, sizes)
      if (previous) assert.equal(layout.byIndex[previous.index], previous)
      first ??= list
    }
    const appended = performance.now()
    const saved = get(listing).list
    assert.equal(layout.byIndex.length, count)
    assert.equal(saved.posts.length, count)
    assert.equal(first.posts.length, pageSize, 'older snapshots must stay immutable')
    let peak = 0
    for (let step = 0; step <= 100; step++) {
      const top = (layout.height - 650) * step / 100
      const cards = mountedCards(layout, top, 650, null)
      peak = Math.max(peak, cards.length)
      assert.ok(cards.some(card => card.bottom >= top && card.top <= top + 650))
    }
    assert.ok(peak <= 50, 'mounted work must stay proportional to viewport size')
    const position = { sizes, y: 0, anchor: saved.posts[count - 10].id, anchorIndex: count - 10, offset: 15 }
    const switchStart = performance.now()
    listing.reset({ ...source, query: 'moon' })
    listing.reset(source, saved)
    const restored = get(listing).list
    const resized = buildLayout(restored.posts, 1440, sizes)
    assert.equal(restoredTop(position, resized, restored.posts, 80), resized.byIndex[count - 10].top + 65)
    const end = performance.now()
    assert.equal(restoredTop({ ...position, anchorIndex: 0 }, resized, restored.posts, 80),
      resized.byIndex[count - 10].top + 65, 'a stale index must fall back to the matching ID')
    assert.equal(restoredTop({ ...position, anchor: 'missing' }, resized, restored.posts, 80), position.y)
    await listing.load('auto')
    assert.equal(saved.posts.length, count)
    assert.equal(get(listing).list.posts.length, count + pageSize)
    const mib = (heap() - before) / 2 ** 20
    t.diagnostic(JSON.stringify({ count, peak, appendMs: +(appended - start).toFixed(1),
      restoreMs: +(end - switchStart).toFixed(1), heapDeltaMiB: global.gc ? +mib.toFixed(1) : undefined }))
    if (global.gc) assert.ok(mib < 8 + count * 1.5 / 1024, 'list and two layouts exceed heap budget')
    listing.cancel()
  })
}

test('six large visits retain the latest two lists without truncating either', async t => {
  const { createVisits } = await server.ssrLoadModule('/src/store/visits.ts')
  const visits = createVisits()
  const start = heap()
  const read = id => visits.readVisit(String(id), 'space', '', false)
  function save(id, count) {
    const posts = Array.from({ length: count }, (_, i) => post(i))
    const list = { posts, cursor: posts.at(-1).postName, phase: 'ready' }
    visits.saveVisit(String(id), { source, list, position: { y: id, sizes: new Map() } })
  }
  for (let i = 0; i < 6; i++) save(i, 50_000)
  for (let i = 0; i < 4; i++) assert.equal(read(i), undefined)
  for (const i of [4, 5]) {
    assert.equal(read(i).list.posts.length, 50_000)
    assert.equal(read(i).list.cursor, 't3_49999')
    assert.equal(read(i).position.y, i)
  }
  const mib = (heap() - start) / 2 ** 20
  if (global.gc) t.diagnostic(JSON.stringify({ visits: 6, retained: 2, heapDeltaMiB: +mib.toFixed(1) }))
  if (global.gc) assert.ok(mib < 55, 'history exceeds retained heap budget')
  save(6, 100_001)
  assert.equal(read(5), undefined)
  assert.equal(read(6).list.posts.length, 100_001)
  save(6, 50)
  save(7, 50)
  assert.equal(read(6).list.posts.length, 50)
})
