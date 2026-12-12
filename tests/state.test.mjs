import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { createServer } from 'vite'
import { get } from 'svelte/store'

let server, createListing, storedValue, matchHistory, zoomAxis, zoomLevels, viewerShortcut
before(async () => {
  server = await createServer({
    configFile: false, server: { middlewareMode: true, hmr: false }, appType: 'custom'
  })
  ;({ createListing } = await server.ssrLoadModule('/src/store/listing.ts'))
  ;({ storedValue } = await server.ssrLoadModule('/src/store/persistence.ts'))
  ;({ matchHistory } = await server.ssrLoadModule('/src/utils/search.ts'))
  ;({ zoomAxis, zoomLevels } = await server.ssrLoadModule('/src/utils/viewer/zoom.ts'))
  ;({ viewerShortcut } = await server.ssrLoadModule('/src/utils/viewer/keyboard.ts'))
})
after(() => server?.close())

const space = { subreddit: 'space', query: '', sort: 'best' }
const post = id => ({ id, postName: 't3_' + id })

// Deliberately ignore abort so each test controls the order of late responses.
function delayedListing(onRefresh) {
  const requests = []
  const listing = createListing((_, cursor, signal) => {
    const { promise, resolve, reject } = Promise.withResolvers()
    requests.push({ cursor, signal, resolve, reject })
    return promise
  }, onRefresh)
  return { listing, requests }
}

test('one request owns the listing and a stale response cannot change a new source', async () => {
  const { listing, requests } = delayedListing()
  listing.reset(space)
  const old = listing.load('auto')
  const blocked = [listing.load('gesture'), listing.load('edge')]
  assert.equal(requests.length, 1)
  await Promise.all(blocked)
  listing.reset({ ...space, query: 'moon' })
  assert.equal(requests[0].signal.aborted, true)
  const current = listing.load('auto')
  requests[0].resolve([post('old')])
  await old
  assert.equal(get(listing).busy, 'next')
  assert.equal(get(listing).list.posts.length, 0)
  requests[1].resolve([post('a'), post('b'), post('a')])
  await current
  assert.deepEqual(get(listing).list.posts, [post('a'), post('b')])
  assert.equal(get(listing).list.cursor, 't3_a')
})

test('refresh supersedes pagination and a late page cannot replace the refreshed list', async () => {
  let refreshed = 0
  const { listing, requests } = delayedListing(() => refreshed++)
  const saved = { posts: [post('a'), post('b')], cursor: 't3_b', phase: 'ready' }
  listing.reset(space, saved)
  const next = listing.load('auto')
  const refresh = listing.load('refresh')
  const blocked = ['refresh', 'gesture', 'edge', 'auto'].map(listing.load)
  assert.deepEqual(requests.map(r => r.cursor), ['t3_b', ''])
  await Promise.all(blocked)
  assert.equal(requests[0].signal.aborted, true)
  assert.equal(requests[1].signal.aborted, false)
  assert.deepEqual(get(listing), { busy: 'refresh', list: saved })
  requests[1].resolve([post('a'), post('c')])
  await refresh
  requests[0].resolve([post('stale')])
  await next
  assert.equal(refreshed, 1)
  assert.deepEqual(get(listing), {
    busy: null, list: { posts: [post('a'), post('c')], cursor: 't3_c', phase: 'ready' }
  })
  assert.deepEqual(saved.posts, [post('a'), post('b')])
})

test('a cancelled refresh rejection cannot unlock a newer request or pause a restored feed', async () => {
  const { listing, requests } = delayedListing(() => assert.fail('a cancelled refresh must not reset the grid'))
  listing.reset(space)
  const old = listing.load('refresh')
  const saved = { posts: [post('moon')], cursor: 't3_moon', phase: 'ready' }
  listing.reset({ ...space, query: 'moon' }, saved)
  const next = listing.load('auto')
  requests[0].reject(new Error('cancelled'))
  await old
  const blocked = listing.load('gesture')
  assert.equal(requests.length, 2)
  await blocked
  assert.deepEqual(get(listing), { busy: 'next', list: saved })
  requests[1].reject(new Error('offline'))
  await next
  assert.deepEqual(get(listing), { busy: null, list: { ...saved, phase: 'failed' } })
  const auto = listing.load('auto')
  assert.equal(requests.length, 2)
  await auto
  const retry = listing.load('gesture')
  assert.deepEqual(requests.map(r => r.cursor), ['', 't3_moon', 't3_moon'])
  requests[2].resolve([post('moon'), post('eclipse')])
  await retry
  assert.deepEqual(get(listing).list.posts, [post('moon'), post('eclipse')])
  assert.equal(get(listing).list.phase, 'ready')
})

test('failed refresh retains the cursor, repeats advance it, and empty pages alone stop requests', async () => {
  const answers = [[post('a'), post('b')], false, [post('a')], false, [], [post('c')]]
  const cursors = []
  const listing = createListing(async (_, after) => {
    cursors.push(after)
    return answers.shift()
  })
  listing.reset(space)
  await listing.load('auto')
  const before = get(listing).list
  assert.equal((await listing.load('refresh')).kept, true)
  assert.equal(get(listing).list.posts, before.posts)
  await listing.load('auto')
  assert.equal(cursors.length, 2)
  await listing.load('edge')
  assert.equal(get(listing).list.phase, 'repeated')
  await listing.load('auto')
  await listing.load('gesture')
  assert.equal(get(listing).list.phase, 'failed')
  await listing.load('auto')
  await listing.load('gesture')
  assert.equal(get(listing).list.phase, 'ended')
  await listing.load('edge')
  await listing.load('gesture')
  assert.deepEqual(cursors, ['', '', 't3_b', 't3_a', 't3_a'])
  await listing.load('refresh')
  assert.deepEqual(get(listing).list.posts, [post('c')])
  assert.equal(get(listing).list.phase, 'ready')
})

test('pending edits survive a read failure and merge once with the saved list', async () => {
  let fail
  const writes = []
  let reads = 0
  const value = storedValue({
    get() {
      if (!reads++) return new Promise((_, reject) => { fail = reject })
      return Promise.resolve({ value: '["old"]' })
    },
    async set({ value }) { writes.push(JSON.parse(value)) }
  }, 'visits', [], raw => raw)
  value.update(items => ['first', ...items])
  value.update(items => ['second', ...items])
  assert.deepEqual(get(value), ['second', 'first'])
  assert.deepEqual(writes, [])
  fail(new Error('offline'))
  await value.ready
  await flush()
  assert.equal(reads, 2)
  assert.deepEqual(writes, [['second', 'first', 'old']])
  assert.deepEqual(get(value), writes[0])
})

test('an unreadable record is never overwritten, even after several edits', async () => {
  let reads = 0
  const writes = []
  const value = storedValue({
    async get() { reads++; return { value: '{broken' } },
    async set(record) { writes.push(record) }
  }, 'visits', [], raw => raw)
  await value.ready
  value.update(items => ['a', ...items])
  await flush()
  value.update(items => ['b', ...items])
  await flush()
  assert.equal(reads, 3)
  assert.deepEqual(get(value), ['b', 'a'])
  assert.deepEqual(writes, [])
})

test('slow and rejected writes do not race or block later updates', async () => {
  let rejectFirst
  const writes = []
  const value = storedValue({
    async get() { return { value: null } },
    async set({ value }) {
      writes.push(value)
      if (writes.length === 1) await new Promise((_, reject) => { rejectFirst = reject })
    }
  }, 'counter', 0, raw => raw)
  await value.ready
  value.set(1)
  value.set(2)
  await flush()
  assert.deepEqual(writes, ['1'])
  rejectFirst(new Error('blocked'))
  await flush()
  assert.deepEqual(writes, ['1', '2'])
})

test('history ranks exact, prefix, substring and ordered matches, with a stable cap', () => {
  const terms = ['mountain', 'new moon', 'moonlight', 'Moon', 'blue moon', 'moon dust', 'sun']
  assert.deepEqual(matchHistory(terms, ' MoOn '), ['Moon', 'moonlight', 'moon dust', 'new moon', 'blue moon'])
  assert.deepEqual(matchHistory(terms, 'mn'), terms.slice(0, 6))
  assert.deepEqual(matchHistory(['月与星辰', '星月'], '月星'), ['月与星辰'])
  const long = Array.from({ length: 100 }, (_, i) => 'sun' + i)
  assert.deepEqual(matchHistory([...long, 'sun'], 'sun'), ['sun', ...long.slice(0, 19)])
  assert.equal(matchHistory(long, ' '), long)
})

test('viewer keeps native resolution, clamps panning and leaves browser shortcuts alone', () => {
  const fit = zoomLevels(2400, 1200, 400, 800, 2, 0, true, false, 32000000)
  assert.equal(fit.nextZoomWidth, 1000)
  assert.equal(fit.nativeWidth, 1200)
  assert.deepEqual(zoomAxis(500, 400, 0.5, 0), { margin: '50px', offset: 0 })
  assert.deepEqual(zoomAxis(400, 900, 1, 0), { margin: '', offset: 500 })
  const state = { draggingTimeline: false, isZoomed: true, photo: true, video: false }
  assert.equal(viewerShortcut({ key: 'Escape' }, state), 'fit')
  assert.equal(viewerShortcut({ key: 'ArrowLeft', altKey: true }, state), undefined)
  assert.equal(viewerShortcut({ key: 'z', repeat: true }, state), 'wake')
})

test('a fresh gesture has an independent zoom origin and respects the image budget', async () => {
  const { beginZoom, swipe, isDoubleTap } = await server.ssrLoadModule('/src/utils/viewer/gestures.ts')
  const surface = { style: {} }
  const zoom = beginZoom(surface, { width: 400, height: 200, left: 5, top: 20 }, { x: 105, y: 120 }, 100)
  zoom.slide(140, 400, 800)
  assert.deepEqual(zoom.position(), { width: 800, fracX: 0.25, fracY: 0.5, mid: { x: 105, y: 120 } })
  zoom.clear()
  assert.equal(surface.style.transform, '')
  assert.equal(swipe(33, 10, 32, null).passed, true)
  assert.equal(swipe(33, 10, 400, null).passed, false)
  assert.equal(swipe(83, 12, 400, 'y').axis, 'y')
  assert.equal(isDoubleTap({ x: 0, y: 0, at: 0 }, 10, 10, 100), false)
})

test('cancellation clears loading immediately even when the reader ignores abort', async () => {
  let finish
  const listing = createListing(() => new Promise(resolve => { finish = resolve }))
  listing.reset(space)
  const pending = listing.load('auto')
  assert.equal(get(listing).busy, 'next')
  listing.cancel()
  assert.equal(get(listing).busy, null)
  finish([post('stale')])
  await pending
  assert.equal(get(listing).list.posts.length, 0)
})

test('wheel momentum is consumed on completion and only new gestures can retry', async () => {
  const { createRetryGate } = await server.ssrLoadModule('/src/utils/feed/retry.ts')
  const gate = createRetryGate()
  gate.wheel(10)
  gate.finish()
  gate.wheel(120)
  assert.equal(gate.take('gesture', 120), false)
  gate.wheel(600)
  assert.equal(gate.take('gesture', 600), true)
  assert.equal(gate.take('gesture', 2700), false)
  gate.touch()
  assert.equal(gate.take('gesture', 2750), true)
  assert.equal(gate.take('edge', 2800), false)
  assert.equal(gate.take('edge', 4800), true)
})
