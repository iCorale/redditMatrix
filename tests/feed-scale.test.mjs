import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, createListing, buildLayout, reflowLayout, mountedCards, restoredTop
before(async () => {
  server = await createModuleServer()
  ;({ createListing } = await server.ssrLoadModule('/src/store/listing.svelte.ts'))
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
      const { list } = listing
      const previous = layout.byIndex.at(-1)
      reflowLayout(layout, list.posts, sizes)
      if (previous) assert.equal(layout.byIndex[previous.index], previous)
      first ??= list
    }
    const appended = performance.now()
    const saved = listing.list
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
    const restored = listing.list
    const resized = buildLayout(restored.posts, 1440, sizes)
    assert.equal(restoredTop(position, resized, restored.posts, 80), resized.byIndex[count - 10].top + 65)
    const end = performance.now()
    assert.equal(restoredTop({ ...position, anchorIndex: 0 }, resized, restored.posts, 80),
      resized.byIndex[count - 10].top + 65, 'a stale index must fall back to the matching ID')
    assert.equal(restoredTop({ ...position, anchor: 'missing' }, resized, restored.posts, 80), position.y)
    await listing.load('auto')
    assert.equal(saved.posts.length, count)
    const updated = listing.list
    assert.equal((updated.offset ?? 0) + updated.posts.length, count + pageSize)
    assert.equal(updated.posts.at(-1).id, 'p' + (count + pageSize - 1))
    if (count === 50_000) assert.equal(updated.offset, 10_000)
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

test('150,000 sequential cards keep a bounded active list, including after restore', async t => {
  const { MAX_ACTIVE_POSTS } = await server.ssrLoadModule('/src/store/listing.svelte.ts')
  const start = heap()
  let received = 0, compactions = 0, peak = 0
  const listing = createListing(async (_, cursor) => {
    assert.equal(cursor, received ? 't3_' + (received - 1) : '')
    return Array.from({ length: pageSize }, () => post(received++))
  }, undefined, () => {
    compactions++
    return true
  })
  listing.reset(source)
  for (let i = 0; i < 150_000 / pageSize; i++) {
    await listing.load('auto')
    const { list } = listing
    const offset = list.offset ?? 0
    peak = Math.max(peak, list.posts.length)
    assert.equal(list.posts.length + offset, (i + 1) * pageSize)
    assert.equal(list.posts[0].id, 'p' + offset)
    assert.equal(list.cursor, 't3_' + (received - 1))
    if (i === 1700) listing.reset(source, list)
  }
  assert.ok(compactions > 1)
  assert.ok(peak <= MAX_ACTIVE_POSTS)
  const mib = (heap() - start) / 2 ** 20
  t.diagnostic(JSON.stringify({ received, peak, compactions, heapDeltaMiB: global.gc ? +mib.toFixed(1) : undefined }))
  if (global.gc) assert.ok(mib < 35, 'old post metadata should be released')
  listing.cancel()
})

test('a returning reader defers eviction and a later trim keeps a gallery together', async () => {
  const posts = Array.from({ length: 50_000 }, (_, i) => post(i))
  for (const i of [10000, 10001, 10002]) posts[i].postName = 'gallery'
  const saved = { posts, phase: 'ready', cursor: 't3_49999' }
  const answers = [[post(50_000)], [post(50_001)], [post(49_999)], false, [], [post(0)]]
  const trims = []
  const listing = createListing(async () => answers.shift(), undefined, count => {
    trims.push(count)
    return trims.length > 1
  })
  listing.reset(source, saved)
  await listing.load('auto')
  assert.equal(listing.list.posts[0].id, 'p0')
  await listing.load('auto')
  assert.deepEqual(trims, [10_000, 10_003])
  assert.equal(listing.list.posts[0].id, 'p10003')
  assert.equal(saved.posts.length, 50_000)
  await listing.load('auto')
  assert.equal(listing.list.phase, 'repeated')
  await listing.load('gesture')
  assert.equal(listing.list.phase, 'failed')
  await listing.load('gesture')
  assert.equal(listing.list.phase, 'ended')
  assert.equal(listing.list.offset, 10_003)
  assert.equal(listing.list.postOffset, 10_001)
  await listing.load('refresh')
  assert.deepEqual(listing.list, { posts: [post(0)], cursor: 't3_0', phase: 'ready' })
})

test('prefix eviction keeps late gallery members with the cover and counts each post once', async () => {
  const { createPostIndexer } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const index = createPostIndexer(false)
  const posts = Array.from({ length: 50_000 }, (_, i) => post(i))
  posts[8].postName = posts[4].postName
  posts[20_000].postName = posts[9800].postName
  const before = index(posts)
  assert.equal(before.count, 49998)
  assert.equal(before.image(9800, 1), 20000)
  const listing = createListing(async () => [post(50000)])
  listing.reset(source, { posts, cursor: 't3_49999', phase: 'ready' })
  await listing.load('auto')
  assert.equal(listing.list.offset, 9800)
  assert.equal(listing.list.postOffset, 9799)
  const after = index(listing.list.posts)
  assert.equal(after.cards[0].id, 'p9800')
  assert.equal(after.image(0, 1), 10200)
  assert.equal(after.card(10200), 0)
  assert.equal(after.count + listing.list.postOffset, 49999)
})
