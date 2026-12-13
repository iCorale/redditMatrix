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
    listing.cancel()
  })
}
