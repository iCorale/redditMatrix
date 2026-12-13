import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { createModuleServer } from './support/modules.mjs'
import { get } from 'svelte/store'
import { feedPath, parseRoute } from '../src/utils/routes.ts'

let server, createListing, storedValue, matchHistory, zoomAxis, zoomLevels, viewerShortcut
before(async () => {
  server = await createModuleServer()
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

test('paging and viewer use the same request and end conditions', async () => {
  const { canLoadPage, viewerEdge, nearViewerEnd, needsPage } = await server.ssrLoadModule('/src/utils/feed/paging.ts')
  for (const phase of ['ready', 'failed', 'paused', 'repeated', 'ended']) {
    for (const busy of [null, 'next', 'refresh']) {
      const available = !busy && phase !== 'ended'
      assert.equal(canLoadPage(phase, busy, 'auto'), available && phase === 'ready')
      assert.equal(canLoadPage(phase, busy, 'gesture'), available)
      assert.equal(canLoadPage(phase, busy, 'edge'), available)
      assert.equal(canLoadPage(phase, busy, 'refresh'), busy !== 'refresh')
      assert.equal(viewerEdge(phase, busy, 0, 0), 'away')
      assert.equal(viewerEdge(phase, busy, 3, 5), 'away')
      const loading = busy === 'next' && phase !== 'ended'
      assert.equal(viewerEdge(phase, busy, 4, 5), loading ? 'loading' : phase)
    }
  }
  assert.equal(nearViewerEnd(null, 1), false)
  assert.equal(nearViewerEnd(1, 5), false)
  assert.equal(nearViewerEnd(2, 5), true)
  assert.equal(needsPage(null, 650, 0), true)
  assert.equal(needsPage(null, 650, 20), false)
  assert.equal(needsPage(5200, 650, 20), false)
  assert.equal(needsPage(5199, 650, 20), true)
})

test('waiting for a local jump never stores a destination or moves when the request finishes', async () => {
  const { createJump, jumpTarget } = await server.ssrLoadModule('/src/store/jump.ts')
  const moves = []
  const jump = createJump(async distance => { moves.push(distance); return true })
  const short = jumpTarget('down', 4549, 650, false)
  assert.equal(await jump.run(short, false), 'short')
  assert.equal(get(jump.status), 'idle')
  await jump.run(short, true)
  assert.equal(get(jump.status), 'preparing')
  jump.finishRequest()
  assert.equal(get(jump.status), 'idle')
  assert.deepEqual(moves, [])
  await jump.run(jumpTarget('down', 4550, 650, false), false)
  assert.equal(jump.paused, true)
  jump.finishRequest()
  assert.equal(jump.paused, true)
  jump.resume()
  assert.equal(jump.paused, false)
  assert.equal(await jump.run(jumpTarget('down', 800, 650, true), false), 'end')
  assert.equal(get(jump.status), 'ended')
  jump.leaveEnd()
  assert.equal(get(jump.status), 'idle')
  await jump.run(jumpTarget('up', null, 650, true), false)
  assert.deepEqual(moves, [3900, 'end', -3900])
})

test('a cancelled jump cannot change the new grid or capture a second click', async () => {
  const { createJump, createJumpControls } = await server.ssrLoadModule('/src/store/jump.ts')
  const dock = createJumpControls()
  const pending = Promise.withResolvers()
  const signals = []
  const old = createJump((_, signal) => { signals.push(signal); return pending.promise })
  const unbindOld = dock.bindFeedJump(() => old.run('end', false), old.status)
  dock.requestFeedJump('down')
  dock.requestFeedJump('down')
  assert.equal(signals.length, 1)
  assert.equal(get(dock.jumpStatus), 'leaping')
  const moves = []
  const current = createJump(async distance => { moves.push(distance); return true })
  const unbind = dock.bindFeedJump(dir => current.run(dir === 'up' ? -100 : 100, false), current.status)
  unbindOld()
  old.cancel()
  assert.equal(signals[0].aborted, true)
  await current.run('wait', true)
  pending.resolve(true)
  await flush()
  assert.equal(old.paused, false)
  assert.equal(get(dock.jumpStatus), 'preparing')
  current.finishRequest()
  dock.requestFeedJump('up')
  await flush()
  unbind()
  dock.requestFeedJump('down')
  assert.deepEqual(moves, [-100])
  assert.equal(get(dock.jumpStatus), 'unbound')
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
  const { PAGE_TIMEOUT_MS } = await server.ssrLoadModule('/src/store/listing.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listing, requests } = delayedListing()
  const saved = { posts: [post('a')], cursor: 't3_a', phase: 'ready' }
  listing.reset(space, saved)
  const next = listing.load('auto')
  t.mock.timers.tick(PAGE_TIMEOUT_MS - 1)
  assert.equal(get(listing).busy, 'next')
  t.mock.timers.tick(1)
  await next
  assert.equal(requests[0].signal.aborted, true)
  assert.deepEqual(get(listing), { busy: null, list: { ...saved, phase: 'failed' } })
  await listing.load('auto')
  assert.equal(requests.length, 1)
  const retry = listing.load('gesture')
  assert.equal(requests[1].cursor, 't3_a')
  requests[0].resolve([])
  await flush()
  assert.equal(get(listing).busy, 'next')
  requests[1].resolve([post('b')])
  await retry
  t.mock.timers.tick(PAGE_TIMEOUT_MS)
  assert.equal(requests[1].signal.aborted, false)
  assert.deepEqual(get(listing).list.posts, [post('a'), post('b')])
})

test('a timed out refresh preserves the previous list and cancellation settles a hung reader', async t => {
  const { PAGE_TIMEOUT_MS } = await server.ssrLoadModule('/src/store/listing.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { listing, requests } = delayedListing()
  const saved = { posts: [post('a')], cursor: 't3_a', phase: 'ready' }
  listing.reset(space, saved)
  const refresh = listing.load('refresh')
  t.mock.timers.tick(PAGE_TIMEOUT_MS)
  assert.equal((await refresh).kept, true)
  assert.deepEqual(get(listing), { busy: null, list: { ...saved, phase: 'paused' } })
  const retry = listing.load('gesture')
  listing.reset(space)
  await retry
  assert.equal(requests[1].signal.aborted, true)
  const first = listing.load('auto')
  t.mock.timers.tick(PAGE_TIMEOUT_MS)
  await first
  assert.deepEqual(get(listing), { busy: null, list: { posts: [], cursor: '', phase: 'failed' } })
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
  const value = storedValue(storage, 'counter', 0, raw => raw)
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

test('the storage retry action flushes every failed key and leaves recovered keys alone', async t => {
  const { webValue, retryStorage } = await server.ssrLoadModule('/src/store/persistence.ts')
  const { toast, dismissToast } = await server.ssrLoadModule('/src/store/toast.ts')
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
  assert.equal(get(toast).action.label, '重试')
  blocked = false
  get(toast).action.run()
  await flush()
  assert.equal(data.get('settings'), '1')
  assert.deepEqual(JSON.parse(data.get('history')), ['latest', 'earlier'])
  data.set('settings', '2')
  retryStorage()
  await flush()
  assert.equal(data.get('settings'), '2')
})
