import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { createModuleServer } from './support/modules.mjs'
import { feedPath, parseRoute } from '../src/utils/routes.ts'

let server, createListing, storedValue, matchHistory, zoomAxis, zoomLevels, viewerShortcut
before(async () => {
  server = await createModuleServer()
  ;({ createListing } = await server.ssrLoadModule('/src/store/listing.svelte.ts'))
  ;({ storedValue } = await server.ssrLoadModule('/src/store/persistence.ts'))
  ;({ matchHistory } = await server.ssrLoadModule('/src/utils/search.ts'))
  ;({ zoomAxis, zoomLevels } = await server.ssrLoadModule('/src/utils/viewer/zoom.ts'))
  ;({ viewerShortcut } = await server.ssrLoadModule('/src/utils/viewer/keyboard.ts'))
})
after(() => server?.close())

const space = { subreddit: 'space', query: '', sort: 'best' }
const post = id => ({ id, postName: 't3_' + id })
const snapshot = ({ list, busy }) => ({ list, busy })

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
  assert.equal(listing.busy, 'next')
  assert.equal(listing.list.posts.length, 0)
  requests[1].resolve([post('a'), post('b'), post('a')])
  await current
  assert.deepEqual(listing.list.posts, [post('a'), post('b')])
  assert.equal(listing.list.cursor, 't3_a')
})

test('loading and cancellation keep the restored snapshot and its cards by reference', async () => {
  const { listing, requests } = delayedListing()
  const first = Object.freeze(post('first'))
  const saved = Object.freeze({ posts: Object.freeze([first]), cursor: first.postName, phase: 'ready' })
  listing.reset(space, saved)
  const next = listing.load('auto')
  assert.equal(listing.busy, 'next')
  assert.equal(listing.list, saved)
  listing.cancel()
  await next
  assert.equal(listing.list, saved)
  const retry = listing.load('gesture')
  const second = post('second')
  requests[1].resolve([second])
  await retry
  assert.notEqual(listing.list, saved)
  assert.equal(listing.list.posts[0], first)
  assert.equal(listing.list.posts[1], second)
  assert.deepEqual(saved.posts, [first])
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
  assert.deepEqual(snapshot(listing), { busy: 'refresh', list: saved })
  requests[1].resolve([post('a'), post('c')])
  await refresh
  requests[0].resolve([post('stale')])
  await next
  assert.equal(refreshed, 1)
  assert.deepEqual(snapshot(listing), {
    busy: null, list: { posts: [post('a'), post('c')], cursor: 't3_c', phase: 'ready' }
  })
  assert.deepEqual(saved.posts, [post('a'), post('b')])
})

test('interrupting a refresh preserves the cursor and never cancels ordinary pagination', async () => {
  const { listing, requests } = delayedListing(() => assert.fail('interrupted refresh reset the grid'))
  const saved = { posts: [post('a')], cursor: 't3_a', phase: 'ready' }
  listing.reset(space, saved)
  const refresh = listing.load('refresh')
  listing.cancelRefresh()
  assert.equal(requests[0].signal.aborted, true)
  assert.equal(listing.busy, null)
  assert.equal(listing.list.posts, saved.posts)
  await listing.load('auto')
  assert.equal(requests.length, 1)
  const next = listing.load('edge')
  assert.equal(requests[1].cursor, saved.cursor)
  listing.cancelRefresh()
  requests[0].resolve([])
  assert.equal(await refresh, undefined)
  assert.equal(listing.busy, 'next')
  assert.equal(requests[1].signal.aborted, false)
  requests[1].resolve([post('b')])
  await next
  assert.deepEqual(listing.list.posts, [post('a'), post('b')])
})

test('an interrupted refresh preserves an exhausted list until a new refresh wins', async () => {
  const { listing, requests } = delayedListing()
  const saved = { posts: [post('a')], cursor: 't3_a', phase: 'ended' }
  listing.reset(space, saved)
  const old = listing.load('refresh')
  listing.cancelRefresh()
  assert.equal(listing.list, saved)
  const current = listing.load('refresh')
  requests[1].resolve([post('fresh')])
  await current
  requests[0].resolve([post('late')])
  await old
  assert.deepEqual(listing.list, { posts: [post('fresh')], cursor: 't3_fresh', phase: 'ready' })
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
  assert.deepEqual(snapshot(listing), { busy: 'next', list: saved })
  requests[1].reject(new Error('offline'))
  await next
  assert.deepEqual(snapshot(listing), { busy: null, list: { ...saved, phase: 'failed' } })
  const auto = listing.load('auto')
  assert.equal(requests.length, 2)
  await auto
  const retry = listing.load('gesture')
  assert.deepEqual(requests.map(r => r.cursor), ['', 't3_moon', 't3_moon'])
  requests[2].resolve([post('moon'), post('eclipse')])
  await retry
  assert.deepEqual(listing.list.posts, [post('moon'), post('eclipse')])
  assert.equal(listing.list.phase, 'ready')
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
  const before = listing.list
  assert.equal((await listing.load('refresh')).kept, true)
  assert.equal(listing.list.posts, before.posts)
  await listing.load('auto')
  assert.equal(cursors.length, 2)
  await listing.load('edge')
  assert.equal(listing.list.phase, 'repeated')
  await listing.load('auto')
  await listing.load('gesture')
  assert.equal(listing.list.phase, 'failed')
  await listing.load('auto')
  await listing.load('gesture')
  assert.equal(listing.list.phase, 'ended')
  await listing.load('edge')
  await listing.load('gesture')
  assert.deepEqual(cursors, ['', '', 't3_b', 't3_a', 't3_a'])
  await listing.load('refresh')
  assert.deepEqual(listing.list.posts, [post('c')])
  assert.equal(listing.list.phase, 'ready')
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
  }, 'visits', { current: [] }, raw => raw)
  value.update(items => ['first', ...items])
  value.update(items => ['second', ...items])
  assert.deepEqual(value.current, ['second', 'first'])
  assert.deepEqual(writes, [])
  fail(new Error('offline'))
  await value.ready
  await flush()
  assert.equal(reads, 2)
  assert.deepEqual(writes, [['second', 'first', 'old']])
  assert.deepEqual(value.current, writes[0])
})

test('an unreadable record is never overwritten, even after several edits', async () => {
  let reads = 0
  const writes = []
  const value = storedValue({
    async get() { reads++; return { value: '{broken' } },
    async set(record) { writes.push(record) }
  }, 'visits', { current: [] }, raw => raw)
  await value.ready
  value.update(items => ['a', ...items])
  await flush()
  value.update(items => ['b', ...items])
  await flush()
  assert.equal(reads, 3)
  assert.deepEqual(value.current, ['b', 'a'])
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
  }, 'counter', { current: 0 }, raw => raw)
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
  assert.equal(swipe(83, 12, 400, 'y').passed, false)
  assert.equal(swipe(16, -360, 400, 'x').passed, false)
  assert.equal(swipe(60, 59, 100, null).passed, false)
  assert.equal(isDoubleTap({ x: 0, y: 0, at: 0 }, 10, 10, 100), false)
})

test('cancellation clears loading immediately even when the reader ignores abort', async () => {
  let finish
  const listing = createListing(() => new Promise(resolve => { finish = resolve }))
  listing.reset(space)
  const pending = listing.load('auto')
  assert.equal(listing.busy, 'next')
  listing.cancel()
  assert.equal(listing.busy, null)
  finish([post('stale')])
  await pending
  assert.equal(listing.list.posts.length, 0)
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

test('paging and viewer use the same request and end conditions', async () => {
  const { canLoadPage, viewerEdge, nearViewerEnd, needsPage } = await server.ssrLoadModule('/src/utils/feed/paging.ts')
  for (const phase of ['ready', 'failed', 'paused', 'repeated', 'ended']) {
    for (const busy of [null, 'next', 'refresh']) {
      const available = !busy && phase !== 'ended'
      assert.equal(canLoadPage(phase, busy, 'auto'), available && phase === 'ready')
      assert.equal(canLoadPage(phase, busy, 'gesture'), available)
      assert.equal(canLoadPage(phase, busy, 'edge'), available)
      assert.equal(canLoadPage(phase, busy, 'refresh'), busy !== 'refresh')
      assert.equal(viewerEdge(phase, busy, false), 'away')
      const loading = busy === 'next' && phase !== 'ended'
      assert.equal(viewerEdge(phase, busy, true), loading ? 'loading' : phase)
    }
  }
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  assert.equal(nearViewerEnd(null, 5), false)
  assert.equal(nearViewerEnd(1, 5), false)
  assert.equal(nearViewerEnd(2, 5), true)
  const gallery = indexPosts('abcddde'.split('').map(postName => ({ postName })))
  assert.deepEqual([...gallery.postOf].map(i => nearViewerEnd(i, gallery.count)),
    [false, false, true, true, true, true, true])
  assert.equal(needsPage(null, 650, 0), true)
  assert.equal(needsPage(null, 650, 20), false)
  assert.equal(needsPage(5200, 650, 20), false)
  assert.equal(needsPage(5199, 650, 20), true)
})

test('waiting for a local jump never stores a destination or moves when the request finishes', async () => {
  const { createJump, jumpTarget } = await server.ssrLoadModule('/src/store/jump.svelte.ts')
  const moves = []
  const jump = createJump(async distance => { moves.push(distance); return true })
  const short = jumpTarget('down', 0)
  assert.equal(await jump.run(short, false), 'short')
  assert.equal(jump.status, 'idle')
  await jump.run(short, true)
  assert.equal(jump.status, 'preparing')
  jump.finishRequest()
  assert.equal(jump.status, 'idle')
  assert.deepEqual(moves, [])
  await jump.run(jumpTarget('down', 44000), false)
  assert.equal(jump.paused, true)
  jump.finishRequest()
  assert.equal(jump.paused, true)
  jump.resume()
  assert.equal(jump.paused, false)
  assert.equal(await jump.run(jumpTarget('down', 80), false), 'end')
  assert.equal(jump.status, 'ended')
  jump.syncEnd(false)
  assert.equal(jump.status, 'idle')
  await jump.run(jumpTarget('up', 0), false)
  assert.deepEqual(moves, ['end', 'end', 'start'])
})

test('a cancelled jump cannot change the new grid or capture a second click', async () => {
  const { createJump, createJumpControls } = await server.ssrLoadModule('/src/store/jump.svelte.ts')
  const dock = createJumpControls()
  const pending = Promise.withResolvers()
  const signals = []
  const old = createJump((_, signal) => { signals.push(signal); return pending.promise })
  const unbindOld = dock.bind(() => old.run('end', false), old)
  dock.request('down')
  dock.request('down')
  assert.equal(signals.length, 1)
  assert.equal(dock.status, 'leaping')
  const moves = []
  const current = createJump(async distance => { moves.push(distance); return true })
  const unbind = dock.bind(dir => current.run(dir === 'up' ? 'start' : 'end', false), current)
  unbindOld()
  old.cancel()
  assert.equal(signals[0].aborted, true)
  await current.run('wait', true)
  pending.resolve(true)
  await flush()
  assert.equal(old.paused, false)
  assert.equal(dock.status, 'preparing')
  current.finishRequest()
  dock.request('up')
  await flush()
  unbind()
  dock.request('down')
  assert.deepEqual(moves, ['start'])
  assert.equal(dock.status, 'unbound')
})

test('navigation matches only complete routes under the current base', () => {
  const read = (path, base = '/redditMatrix/') => parseRoute(new URL(path, 'https://app.example'), base)
  assert.equal(read('/redditMatrix').kind, 'home')
  assert.equal(read('/redditMatrix/index.html').kind, 'home')
  assert.equal(read('/redditMatrix/settings/?q=space').kind, 'settings')
  assert.equal(read('/redditMatrix2/r/space').kind, 'missing')
  assert.equal(read('/redditMatrix/r/space/more').kind, 'missing')
  assert.equal(read('/redditMatrix/r/a%2Fb').kind, 'missing')
  assert.equal(read('/redditMatrix/r/s%70ace/').subreddit, 'space')
  assert.equal(read('/redditMatrix/r/%zz').kind, 'missing')
  assert.equal(read('/r/space').kind, 'missing')
  assert.deepEqual(read('/r/space/?q=night+sky', '/'), { kind: 'feed', subreddit: 'space', q: 'night sky' })
})

test('navigation encodes search terms once and preserves the community spelling', () => {
  const q = '月亮 + sky & water? #1/2 %20'
  const path = feedPath('Night_Sky', q)
  const url = new URL(path, 'https://app.example')
  assert.equal(url.hash, '')
  assert.deepEqual([...url.searchParams], [['q', q]])
  assert.deepEqual(parseRoute(url, '/'), { kind: 'feed', subreddit: 'Night_Sky', q })
  assert.equal(feedPath('space', ''), '/r/space')
})

test('the grid batches layout per frame and a prediction settling never requests a page', async t => {
  const { createGridScheduler } = await server.ssrLoadModule('/src/utils/feed/scheduler.ts')
  const frames = new Map(), checks = []
  let id = 0
  const raf = globalThis.requestAnimationFrame, cancel = globalThis.cancelAnimationFrame
  globalThis.requestAnimationFrame = callback => {
    frames.set(++id, callback)
    return id
  }
  globalThis.cancelAnimationFrame = key => frames.delete(key)
  t.after(() => {
    if (raf) globalThis.requestAnimationFrame = raf
    else delete globalThis.requestAnimationFrame
    if (cancel) globalThis.cancelAnimationFrame = cancel
    else delete globalThis.cancelAnimationFrame
  })
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const scheduler = createGridScheduler(paging => checks.push(paging))
  function paint() {
    assert.equal(frames.size, 1)
    const [key, callback] = frames.entries().next().value
    frames.delete(key)
    callback()
  }
  scheduler.schedule('pictures')
  scheduler.scroll(100, 0, 400)
  scheduler.scroll(900, 16, 400)
  scheduler.schedule('pictures')
  assert.equal(scheduler.forecast, 1400)
  paint()
  t.mock.timers.tick(100)
  assert.equal(scheduler.forecast, 0)
  paint()
  assert.deepEqual(checks, [true, false])
  scheduler.scroll(900, 180, 400)
  scheduler.scroll(0, 190, 400)
  assert.equal(scheduler.forecast, -1400)
  scheduler.cancel()
  t.mock.timers.tick(150)
  assert.equal(frames.size, 0)
  assert.equal(scheduler.forecast, 0)
  scheduler.schedule('pictures')
  paint()
  assert.deepEqual(checks, [true, false, false])
})

test('timeline drag owns viewer shortcuts until cancelled, except browser shortcuts', () => {
  const dragging = { draggingTimeline: true, isZoomed: false, photo: false, video: true }
  let prevented = 0
  const key = { key: 'Escape', preventDefault() { prevented++ } }
  assert.equal(viewerShortcut({ ...key, metaKey: true }, dragging), undefined)
  assert.equal(viewerShortcut({ ...key, key: 'ArrowLeft' }, dragging), undefined)
  assert.equal(viewerShortcut(key, dragging), 'cancel')
  assert.equal(prevented, 2)
  assert.equal(viewerShortcut(key, { ...dragging, draggingTimeline: false }), 'close')
})

test('a hung page times out, keeps its cursor and waits for a fresh gesture', async t => {
  const { PAGE_TIMEOUT_MS } = await server.ssrLoadModule('/src/store/listing.svelte.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listing, requests } = delayedListing()
  const saved = { posts: [post('a')], cursor: 't3_a', phase: 'ready' }
  listing.reset(space, saved)
  const next = listing.load('auto')
  t.mock.timers.tick(PAGE_TIMEOUT_MS - 1)
  assert.equal(listing.busy, 'next')
  t.mock.timers.tick(1)
  await next
  assert.equal(requests[0].signal.aborted, true)
  assert.deepEqual(snapshot(listing), { busy: null, list: { ...saved, phase: 'failed' } })
  await listing.load('auto')
  assert.equal(requests.length, 1)
  const retry = listing.load('gesture')
  assert.equal(requests[1].cursor, 't3_a')
  requests[0].resolve([])
  await flush()
  assert.equal(listing.busy, 'next')
  requests[1].resolve([post('b')])
  await retry
  t.mock.timers.tick(PAGE_TIMEOUT_MS)
  assert.equal(requests[1].signal.aborted, false)
  assert.deepEqual(listing.list.posts, [post('a'), post('b')])
})

test('a timed out refresh preserves the previous list and cancellation settles a hung reader', async t => {
  const { PAGE_TIMEOUT_MS } = await server.ssrLoadModule('/src/store/listing.svelte.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listing, requests } = delayedListing()
  const saved = { posts: [post('a')], cursor: 't3_a', phase: 'ready' }
  listing.reset(space, saved)
  const refresh = listing.load('refresh')
  t.mock.timers.tick(PAGE_TIMEOUT_MS)
  assert.equal((await refresh).kept, true)
  assert.deepEqual(snapshot(listing), { busy: null, list: { ...saved, phase: 'paused' } })
  const retry = listing.load('gesture')
  listing.reset(space)
  await retry
  assert.equal(requests[1].signal.aborted, true)
  const first = listing.load('auto')
  t.mock.timers.tick(PAGE_TIMEOUT_MS)
  await first
  assert.deepEqual(snapshot(listing), { busy: null, list: { posts: [], cursor: '', phase: 'failed' } })
})

test('a failed write retries the same value and a recovery writes only the latest edit', async () => {
  let blocked = true, saved = '1'
  const attempts = []
  const storage = {
    async get() { return { value: saved } },
    async set({ value }) {
      attempts.push(value)
      if (blocked) throw Error('quota exceeded')
      saved = value
    }
  }
  const value = storedValue(storage, 'counter', { current: 0 }, raw => raw)
  await value.ready
  value.set(2)
  await flush()
  assert.equal(saved, '1')
  blocked = false
  value.set(2)
  await flush()
  assert.equal(saved, '2')
  blocked = true
  value.set(3)
  value.set(4)
  await flush()
  blocked = false
  await value.retry()
  await value.retry()
  assert.equal(saved, '4')
  assert.deepEqual(attempts, ['2', '2', '3', '4', '4'])
})

test('browser preferences keep the most recent failed write until storage recovers', async t => {
  const { readPreference, writePreference, retryPreferences, webStorage } =
    await server.ssrLoadModule('/src/utils/preferences.ts')
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map([['sort', 'best']])
  let blocked = true
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      if (blocked) throw Error('full')
      data.set(key, value)
    },
    removeItem: key => data.delete(key)
  } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  writePreference('sort', 'hot')
  writePreference('sort', 'new')
  assert.equal(readPreference('sort'), 'new')
  assert.equal(data.get('sort'), 'best')
  blocked = false
  retryPreferences()
  assert.equal(data.get('sort'), 'new')
  writePreference('sort', 'top')
  retryPreferences()
  assert.equal(data.get('sort'), 'top')
  await webStorage.set({ key: 'theme.v2', value: 'dark' })
  assert.equal(data.get('CapacitorStorage.theme.v2'), 'dark')
  assert.deepEqual(await webStorage.get({ key: 'theme.v2' }), { value: 'dark' })
  webStorage.remove('theme.v2')
  assert.deepEqual(await webStorage.get({ key: 'theme.v2' }), { value: null })
})

test('a stale toast action or timeout cannot affect a replacement, including one opened by an action', async t => {
  const { showToast, currentToast, runToastAction, dismissToast } = await server.ssrLoadModule('/src/store/toast.svelte.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(dismissToast)
  const withdraw = showToast('old', { label: 'old', run: () => assert.fail('stale action') }, 100)
  const old = currentToast()
  showToast('new', { label: 'next', run: () => showToast('last', undefined, 20) }, 200)
  const next = currentToast()
  withdraw()
  assert.equal(currentToast(), next)
  runToastAction(old.id)
  t.mock.timers.tick(100)
  assert.equal(currentToast(), next)
  runToastAction(next.id)
  runToastAction(next.id)
  assert.equal(currentToast().message, 'last')
  t.mock.timers.tick(20)
  assert.equal(currentToast(), null)
})

test('grid hints yield to results and undo actions and expire on leaving the grid', async t => {
  const { showToast, currentToast, dismissToast, showGridGuide, endGridGuide, runToastAction } =
    await server.ssrLoadModule('/src/store/toast.svelte.ts')
  t.after(dismissToast)
  assert.equal(showGridGuide('jump', 1000), true)
  endGridGuide()
  assert.equal(currentToast(), null)
  let restored = false
  showToast('removed', { label: 'undo', run: () => { restored = true } })
  const undo = currentToast()
  assert.equal(showGridGuide('jump', 1000), false)
  endGridGuide()
  assert.equal(currentToast(), undo)
  runToastAction(undo.id)
  assert.ok(restored)
  showToast('failure')
  assert.equal(showGridGuide('jump', 1000), false)
  assert.equal(currentToast().message, 'failure')
})

test('early preference edits merge with persisted fields and leave unchanged snapshots alone', async t => {
  const { webStorage } = await server.ssrLoadModule('/src/utils/preferences.ts')
  const read = Promise.withResolvers()
  const records = {
    'theme.v2': { scheme: 'light', accent: 'sky', customAccent: '#123456' },
    subreddits: ['Moon', ' moon ', 'ocean'], searches: ['stars'], covers: {}
  }
  const writes = []
  t.mock.method(webStorage, 'get', async ({ key }) => {
    await read.promise
    return { value: JSON.stringify(records[key]) }
  })
  t.mock.method(webStorage, 'set', async ({ key, value }) => {
    records[key] = JSON.parse(value)
    writes.push([key, records[key]])
  })
  const { theme } = await server.ssrLoadModule('/src/store/theme.ts')
  const user = await server.ssrLoadModule('/src/store/user.ts')
  theme.setScheme('dark')
  user.rememberSearch('  Moon ')
  user.rememberSubreddit('space')
  assert.deepEqual(user.recent.searches, ['moon'])
  assert.equal(theme.current.scheme, 'dark')
  assert.deepEqual(writes, [])
  read.resolve()
  await flush()
  assert.deepEqual(theme.current, { ...records['theme.v2'], scheme: 'dark' })
  assert.deepEqual(user.recent.subreddits, ['space', 'moon', 'ocean'])
  const searches = user.recent.searches
  assert.deepEqual(searches, ['moon', 'stars'])
  assert.deepEqual(Object.fromEntries(writes), {
    'theme.v2': theme.current, subreddits: user.recent.subreddits, searches
  })
  user.rememberSearch('Moon')
  user.rememberSubreddit('space')
  user.restoreSubreddit('moon', 0)
  await flush()
  assert.equal(writes.length, 3)
  assert.equal(user.recent.searches, searches)
  user.forgetSearch('stars')
  user.forgetSubreddit('moon')
  user.restoreSubreddit('moon', 1)
  user.rememberCover('Moon', 'https://images.example/moon.jpg')
  theme.setAccent('lime')
  assert.equal(theme.current.customAccent, '')
  theme.setCustom('#abcabc')
  assert.equal(theme.current.customAccent, '#abcabc')
  theme.reset()
  await flush()
  assert.deepEqual(searches, ['moon', 'stars'])
  assert.deepEqual(Object.fromEntries(writes), {
    'theme.v2': { scheme: 'system', accent: 'rose', customAccent: '' },
    subreddits: ['space', 'moon', 'ocean'], searches: ['moon'], covers: { moon: 'https://images.example/moon.jpg' }
  })
})

test('the storage retry action flushes every failed key and leaves recovered keys alone', async t => {
  const { webValue, retryStorage } = await server.ssrLoadModule('/src/store/webValue.svelte.ts')
  const { currentToast, dismissToast, runToastAction } = await server.ssrLoadModule('/src/store/toast.svelte.ts')
  const { webStorage } = await server.ssrLoadModule('/src/utils/preferences.ts')
  t.after(dismissToast)
  const data = new Map()
  let blocked = true
  t.mock.method(webStorage, 'get', async ({ key }) => {
    if (blocked && key === 'history') throw Error('read blocked')
    return { value: key === 'history' ? '["earlier"]' : null }
  })
  t.mock.method(webStorage, 'set', async ({ key, value }) => {
    if (blocked) throw Error('full')
    data.set(key, value)
  })
  const settings = webValue('settings', 0, raw => raw)
  const history = webValue('history', [], raw => raw)
  await Promise.all([settings.ready, history.ready])
  settings.set(1)
  history.update(items => ['latest', ...items])
  await flush()
  assert.equal(data.size, 0)
  assert.equal(currentToast().action.label, '重试')
  const first = currentToast()
  await retryStorage()
  assert.equal(currentToast(), first, 'background retries must not restart the toast timer')
  runToastAction(first.id)
  await flush()
  assert.match(currentToast().message, /仍有更改/)
  assert.equal(currentToast().action.label, '重试')
  blocked = false
  runToastAction(currentToast().id)
  assert.equal(currentToast(), null)
  await flush()
  assert.equal(data.get('settings'), '1')
  assert.deepEqual(JSON.parse(data.get('history')), ['latest', 'earlier'])
  data.set('settings', '2')
  retryStorage()
  await flush()
  assert.equal(data.get('settings'), '2')
})

test('storage events re-read only the affected key, and pagehide commits a queued edit once', async t => {
  const isolated = await createModuleServer()
  t.after(() => isolated.close())
  const { webValue, syncStorage, finishStorage } = await isolated.ssrLoadModule('/src/store/webValue.svelte.ts')
  const { storedKey } = await isolated.ssrLoadModule('/src/utils/preferences.ts')
  const records = new Map()
  const writes = []
  const area = {
    getItem: name => records.get(name) ?? null,
    setItem(name, value) { records.set(name, value); writes.push(value) }
  }
  const lock = Promise.withResolvers()
  const locks = { request: (_key, work) => lock.promise.then(work) }
  for (const [key, value] of Object.entries({ localStorage: area, window: { navigator: { locks } } })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    Object.defineProperty(globalThis, key, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else delete globalThis[key]
    })
  }
  const one = webValue('one', 0, raw => raw)
  const two = webValue('two', 0, raw => raw)
  await Promise.all([one.ready, two.ready])
  records.set(storedKey('one'), '5')
  records.set(storedKey('two'), '7')
  syncStorage({ storageArea: {}, key: storedKey('two') })
  syncStorage({ storageArea: area, key: storedKey('one'), newValue: '2' })
  await flush()
  assert.deepEqual([one.current, two.current], [5, 0])
  records.clear()
  syncStorage({ storageArea: area, key: null })
  await flush()
  assert.deepEqual([one.current, two.current], [0, 0])
  assert.deepEqual(writes, [])
  one.update(n => n + 1)
  one.update(n => n + 1)
  records.set(storedKey('one'), '10')
  await flush()
  assert.deepEqual(writes, [])
  finishStorage()
  await flush()
  assert.equal(one.current, 12)
  assert.deepEqual(writes, ['12'])
  lock.resolve()
  await flush()
  assert.deepEqual(writes, ['12'])
})

test('an initial read can recover without an edit and a clean retry never rewrites another tab', async () => {
  let saved = '{broken'
  const value = storedValue({
    async get() { return { value: saved } },
    async set() { assert.fail('a read must not write') }
  }, 'searches', { current: [] }, raw => raw)
  await value.ready
  assert.equal(value.failure, 'read')
  assert.equal(value.unsaved, false)
  saved = '["moon"]'
  await value.retry()
  assert.equal(value.failure, null)
  assert.deepEqual(value.current, ['moon'])
  const snapshot = value.current
  await value.sync()
  assert.equal(value.current, snapshot)
  saved = '["stars"]'
  await value.retry()
  assert.equal(value.current, snapshot)
  await value.sync()
  assert.deepEqual(value.current, ['stars'])
  saved = null
  await value.sync()
  assert.deepEqual(value.current, [])
})

test('failed edits rebase on the latest record without replaying successful edits or duplicating entries', async () => {
  let saved = '["old"]'
  let blocked = false
  const value = storedValue({
    async get() { return { value: saved } },
    async set({ value }) {
      if (blocked) throw Error('quota exceeded')
      saved = value
    }
  }, 'searches', { current: [] }, raw => raw)
  await value.ready
  value.update(items => [...items, 'saved'])
  await flush()
  blocked = true
  value.update(items => items.filter(item => item !== 'old'))
  value.update(items => [...items, 'local'])
  await flush()
  assert.equal(value.failure, 'write')
  assert.deepEqual(value.current, ['saved', 'local'])
  saved = '["old","remote"]'
  await value.retry()
  assert.deepEqual(value.current, ['remote', 'local'])
  assert.equal(saved, '["old","remote"]')
  saved = '{broken'
  await value.retry()
  assert.equal(value.failure, 'read')
  assert.equal(value.unsaved, true)
  assert.equal(saved, '{broken')
  blocked = false
  saved = '["newer","old"]'
  await value.retry()
  assert.equal(saved, '["newer","local"]')
  assert.equal(value.unsaved, false)
  assert.equal(value.failure, null)
})

test('an edit arriving during a locked write survives a queued external notification', async () => {
  let saved = '["base"]'
  const writing = Promise.withResolvers()
  const release = Promise.withResolvers()
  let locked = false
  const writes = []
  const value = storedValue({
    async exclusive(key, work) {
      assert.equal(key, 'visits')
      assert.equal(locked, false)
      locked = true
      try { await work() } finally { locked = false }
    },
    async get() { return { value: saved } },
    async set({ value }) {
      assert.ok(locked)
      writes.push(value)
      saved = value
      if (writes.length === 1) {
        writing.resolve()
        await release.promise
      }
    }
  }, 'visits', { current: [] }, raw => raw)
  await value.ready
  value.update(items => [...items, 'one'])
  await writing.promise
  value.update(items => [...items, 'two'])
  const synced = value.sync()
  saved = '["one","remote"]'
  release.resolve()
  await synced
  assert.deepEqual(writes, ['["base","one"]', '["one","remote","two"]'])
  assert.deepEqual(value.current, ['one', 'remote', 'two'])
})

test('a delayed collision is repaired once, even if the first verification read fails', async () => {
  const initial = '["base"]'
  let saved = initial
  let blocked = false
  const writes = []
  const value = storedValue({
    async get() {
      if (blocked) throw Error('unavailable')
      return { value: saved }
    },
    async set({ value }) { saved = value; writes.push(value) }
  }, 'visits', { current: [] }, raw => raw)
  await value.ready
  value.update(items => [...items, 'local'])
  await flush()
  assert.equal(saved, '["base","local"]')

  // The other tab wrote first, but our tab still read "base" under its lock.
  const earlier = { oldValue: initial, newValue: '["base","other"]' }
  blocked = true
  await value.sync(earlier)
  assert.equal(value.failure, 'read')
  blocked = false
  await value.retry()
  assert.equal(value.failure, null)
  assert.equal(saved, '["base","other","local"]')
  const snapshot = value.current
  await value.sync(earlier)
  assert.equal(value.current, snapshot)
  assert.deepEqual(writes, ['["base","local"]', '["base","other","local"]'])

  // A delayed event must never replace a newer record already in storage.
  saved = '["latest"]'
  await value.sync({ oldValue: writes[0], newValue: '["older"]' })
  assert.deepEqual(value.current, ['latest'])
  assert.equal(writes.length, 2)
})

test('a passive result cannot cancel an undo or extend its deadline', async t => {
  const { showToast, currentToast, dismissToast, runToastAction, showGridGuide } =
    await server.ssrLoadModule('/src/store/toast.svelte.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  t.after(dismissToast)
  const undo = { label: 'undo', run: () => assert.fail('undo expired') }
  showToast('cleared', undo, 4000)
  const id = currentToast().id
  t.mock.timers.tick(3000)
  const stale = showToast('copied', undefined, 1500)
  assert.equal(currentToast().action, undo)
  assert.equal(currentToast().result, 'copied')
  showToast('failed', undefined, 2000)
  stale()
  assert.equal(currentToast().result, 'failed')
  assert.equal(showGridGuide('jump', 500), false)
  t.mock.timers.tick(999)
  assert.equal(currentToast().id, id)
  t.mock.timers.tick(1)
  runToastAction(id)
  assert.equal(currentToast().message, 'failed')
  assert.equal(currentToast().action, undefined)
  t.mock.timers.tick(1000)
  assert.equal(currentToast(), null)
})

test('search snapshots commit references with accepted posts, including repeated pages and sort changes', async t => {
  const { getPosts } = await server.ssrLoadModule('/src/utils/api.ts')
  const moon = { ...space, query: 'moon' }
  const requests = []
  const page = (ref, name = 'moon') => Response.json({ data: {
    children: name ? [{ data: { name: 't3_' + name, url: 'https://images.example/moon.jpg' } }] : [],
    rm_page: ref
  } })
  const late = Promise.withResolvers()
  const answers = [page('first'), new Response(null, { status: 502 }), page('second'), page(undefined, ''), page('bad ref'),
    page(null, ''), late.promise, page('fresh'), page('sorted'), page('final', 'orbit')]
  t.mock.method(globalThis, 'fetch', async input => {
    const { searchParams } = new URL(input)
    requests.push(['after', 'sort', 'rm_page'].map(key => searchParams.get(key)))
    return answers.shift()
  })
  const listing = createListing(({ subreddit, query, sort }, after, signal, search) =>
    getPosts(subreddit, query, after, sort, undefined, signal, search))
  listing.reset(moon)
  await listing.load('auto')
  const first = listing.list
  assert.equal(first.searchRef, 'first')
  assert.equal((await listing.load('refresh')).kept, true)
  assert.equal(listing.list.searchRef, 'first')
  await listing.load('auto')
  assert.equal(requests.length, 2)
  await listing.load('gesture')
  assert.equal(listing.list.posts, first.posts)
  assert.equal(listing.list.phase, 'repeated')
  assert.equal(listing.list.searchRef, 'second')
  for (const count of [3, 4]) {
    await listing.load('auto')
    assert.equal(requests.length, count)
    await listing.load('gesture')
    assert.equal(listing.list.phase, 'failed')
    assert.equal(listing.list.searchRef, 'second')
  }
  await listing.load('gesture')
  assert.equal(listing.list.phase, 'ended')
  await listing.load('gesture')
  assert.equal(requests.length, 6)
  const cancelled = listing.load('refresh')
  listing.cancelRefresh()
  await listing.load('refresh')
  late.resolve(page('late'))
  await cancelled
  await flush()
  assert.equal(listing.list.searchRef, 'fresh')
  listing.reset({ ...moon, sort: 'new' })
  await listing.load('auto')
  assert.equal(listing.list.searchRef, 'sorted')
  listing.reset(moon, first)
  await listing.load('auto')
  assert.equal(listing.list.posts.at(-1).postName, 't3_orbit')
  assert.deepEqual(requests, [
    [null, 'best', 'start'], [null, 'best', 'start'], ['t3_moon', 'best', 'first'],
    ['t3_moon', 'best', 'second'], ['t3_moon', 'best', 'second'], ['t3_moon', 'best', 'second'],
    [null, 'best', 'start'], [null, 'best', 'start'], [null, 'new', 'start'], ['t3_moon', 'best', 'first']
  ])
})

test('a legacy search response keeps after pagination and the plain getPosts array contract', async t => {
  const { getPosts } = await server.ssrLoadModule('/src/utils/api.ts')
  const calls = []
  t.mock.method(globalThis, 'fetch', async input => {
    const { searchParams } = new URL(input)
    calls.push([searchParams.get('after'), searchParams.get('rm_page')])
    return Response.json({ data: { children: searchParams.has('after') ? [] : [
      { data: { name: 't3_moon', url: 'https://images.example/moon.jpg' } }
    ] } })
  })
  assert.ok(Array.isArray(await getPosts('space', 'moon', '')))
  const listing = createListing(({ subreddit, query, sort }, after, signal, search) =>
    getPosts(subreddit, query, after, sort, undefined, signal, search))
  listing.reset({ ...space, query: 'moon' })
  await listing.load('auto')
  assert.equal(listing.list.searchRef, undefined)
  await listing.load('gesture')
  assert.equal(listing.list.phase, 'ended')
  assert.deepEqual(calls, [[null, null], [null, 'start'], ['t3_moon', null]])
})
