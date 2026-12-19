import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server
before(async () => { server = await createModuleServer() })
after(() => server?.close())

function setGlobal(t, name, value) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, name)
  Object.defineProperty(globalThis, name, { value, configurable: true })
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, name, previous)
    else delete globalThis[name]
  })
}

test('mouse notches are throttled, controls keep focus and trackpad momentum only turns once', async t => {
  const { createWheel } = await server.ssrLoadModule('/src/utils/viewer/wheel.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  class Control { closest() { return true } }
  setGlobal(t, 'Element', Control)
  const actions = []
  const wheel = createWheel({
    markGesture() { actions.push('gesture') },
    image(dir) { actions.push('image', dir) },
    post(dir) { actions.push('post', dir) }
  })
  const send = (options, zoomed = false, dragging = false) => {
    let blocked = false
    wheel.handle({ deltaX: 0, deltaY: 1, deltaMode: 1, timeStamp: 0,
      preventDefault() { blocked = true }, ...options }, zoomed, dragging)
    return blocked
  }
  assert.equal(send({ ctrlKey: true }), false)
  assert.equal(send({}, true), false)
  assert.equal(send({}, false, true), true)
  send({ target: new Control() })
  send({ deltaX: 10 })
  assert.deepEqual(actions, [])
  send({})
  send({ timeStamp: 120 })
  send({ timeStamp: 181, deltaY: -1 })
  assert.deepEqual(actions.splice(0), ['gesture', 'post', 1, 'gesture', 'post', -1])
  t.mock.timers.tick(300)
  for (const deltaX of [20, 40, 30, 12, 8, 4]) send({ deltaMode: 0, deltaX, deltaY: 0 })
  assert.deepEqual(actions.splice(0), ['gesture', 'image', 1])
  send({ deltaMode: 0, deltaX: -55, deltaY: 0 })
  assert.deepEqual(actions.splice(0), ['gesture', 'image', -1])
  t.mock.timers.tick(300)
  send({ deltaMode: 0, deltaY: 60 })
  assert.deepEqual(actions, ['gesture', 'post', 1])
  wheel.destroy()
})

test('a viewer restores the document offset and only releases elements it made inert', async t => {
  const { lockViewer } = await server.ssrLoadModule('/src/utils/viewer/modal.ts')
  const item = inert => ({
    inert, hasAttribute() { return this.inert },
    setAttribute() { this.inert = true },
    removeAttribute() { this.inert = false }
  })
  const app = item(false), inactive = item(true)
  const initial = { position: 'relative', top: '3px', left: '', right: '', width: '90%' }
  const body = { children: [app, inactive], style: { ...initial }, appendChild(el) { this.children.push(el) } }
  const overlay = { ...item(false), focus(options) { assert.ok(options.preventScroll) }, remove() { body.children.pop() } }
  const scrolls = []
  setGlobal(t, 'document', { body })
  setGlobal(t, 'window', { scrollY: 1830, scrollTo(...args) { scrolls.push(args) } })
  const release = lockViewer(overlay)
  assert.deepEqual(body.children.map(el => el.inert), [true, true, false])
  assert.equal(body.style.top, '-1830px')
  release()
  assert.deepEqual(body.style, initial)
  assert.deepEqual(body.children.map(el => el.inert), [false, true])
  assert.deepEqual(scrolls, [[0, 1830]])
})

test('overlapping photo transitions release only their own names, even when a decode fails', async t => {
  const { canMorph, morphPhoto } = await server.ssrLoadModule('/src/utils/viewer/transition.ts')
  const names = new Set()
  const transitions = []
  setGlobal(t, 'window', { matchMedia: () => ({ matches: false }) })
  setGlobal(t, 'document', {
    documentElement: { classList: { add: name => names.add(name), remove: name => names.delete(name) } },
    startViewTransition(swap) {
      const gate = Promise.withResolvers()
      transitions.push({ swap, finish: gate.resolve })
      return { ready: Promise.resolve(), finished: gate.promise }
    }
  })
  const picture = () => ({
    complete: true, naturalWidth: 1200, naturalHeight: 900, hasAttribute: () => false,
    style: { setProperty(_, name) { this.name = name }, removeProperty() { delete this.name } },
    async decode() { throw Error('decode refused') }
  })
  const a = picture(), b = picture(), c = picture()
  assert.equal(canMorph(a, false), true)
  assert.equal(canMorph({ ...a, naturalHeight: 8000 }, false), false)
  assert.equal(canMorph({ ...a, hasAttribute: () => true }, false), false)
  const first = morphPhoto(a, async () => b)
  const second = morphPhoto(b, async () => c)
  assert.equal(a.style.name, undefined)
  await transitions[0].swap()
  transitions[0].finish()
  await first
  assert.equal(b.style.name, 'rm-photo')
  await transitions[1].swap()
  assert.equal(c.style.name, 'rm-photo')
  transitions[1].finish()
  await second
  assert.equal(c.style.name, undefined)
  assert.equal(names.size, 0)
})

test('collapsed and expanded cards share post boundaries and resume in either direction', async () => {
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const media = ['a', 'a', 'a', 'b', 'c', 'c'].map((postName, index) => ({ postName, id: postName + index }))
  const index = indexPosts(media)
  assert.deepEqual(index.cards.map(item => item.id), ['a0', 'b3', 'c4'])
  assert.deepEqual(media.map((_, i) => index.card(i)), [0, 0, 0, 1, 2, 2])
  assert.deepEqual(index.cards.map((_, i) => index.first(i)), [0, 3, 4])
  const expanded = indexPosts(media, true)
  assert.equal(expanded.cards, media)
  assert.equal(expanded.card(5), 5)
  assert.equal(expanded.first(5), 5)
  assert.equal(index.image(0, -1), null)
  assert.equal(index.image(0, 1), 1)
  assert.equal(index.image(2, 1), null)
  assert.equal(index.image(4, 1), 5)
  const opened = new Map([['a', 'a1'], ['c', 'c5']])
  assert.equal(index.resume(1, opened), 3)
  assert.equal(index.resume(0, opened), 1)
  assert.equal(index.resume(0, new Map()), 0)
  assert.equal(index.resume(2, opened), 5)
  assert.equal(index.resume(2, new Map([['c', 'missing']])), 4)
  assert.equal(index.resume(-1, opened), null)
  assert.equal(index.resume(3, opened), null)
})

test('a gallery counter stays local to its group and captions handle short and long intervals', async () => {
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const { galleryDots, compact, ago } = await server.ssrLoadModule('/src/utils/viewer/caption.ts')
  const posts = ['a', 'b', 'b', 'b', 'c'].map(postName => ({ postName }))
  const index = indexPosts(posts)
  assert.deepEqual(index.gallery(2), { at: 2, count: 3 })
  assert.deepEqual(galleryDots(1, 1), [])
  assert.deepEqual(galleryDots(3, 2).map(dot => dot.size), ['near', 'current', 'near'])
  assert.deepEqual(galleryDots(9, 1).map(dot => [dot.index, dot.size]),
    [[0, 'current'], [1, 'near'], [2, 'near'], [3, 'near'], [4, 'edge']])
  assert.deepEqual(galleryDots(9, 5).map(dot => [dot.index, dot.size]),
    [[2, 'edge'], [3, 'near'], [4, 'current'], [5, 'near'], [6, 'edge']])
  assert.deepEqual(galleryDots(9, 9).map(dot => [dot.index, dot.size]),
    [[4, 'edge'], [5, 'near'], [6, 'near'], [7, 'near'], [8, 'current']])
  assert.equal(index.gallery(4), null)
  assert.equal(index.gallery(5), null)
  assert.equal(compact(9999), '9999')
  assert.equal(compact(12_000), '1.2万')
  assert.equal(compact(20_000), '2万')
  const now = Date.now()
  for (const [minutes, expected] of [[0, '刚刚'], [32, '32 分钟前'], [80, '1 小时前'],
    [3000, '2 天前'], [45 * 1440, '1 个月前'], [800 * 1440, '2 年前']]) {
    assert.equal(ago(now - minutes * 60_000), expected)
  }
})

test('the grid preserves a locked viewer anchor through prefix eviction and a column change', async t => {
  const { captureGrid, restoredTop } = await server.ssrLoadModule('/src/utils/feed/position.ts')
  const { buildLayout } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const posts = Array.from({ length: 20 }, (_, i) => ({ id: 'p' + i, width: 400, height: 200 }))
  const sizes = new Map([[0, { width: 400, height: 400 }]])
  const layout = buildLayout(posts, 400, sizes)
  setGlobal(t, 'document', { body: { style: { position: 'fixed' }, getBoundingClientRect: () => ({ top: -1600 }) } })
  setGlobal(t, 'window', { scrollY: 0 })
  setGlobal(t, 'innerHeight', 650)
  const saved = captureGrid(layout, layout.byIndex[7].top - 5, posts, sizes)
  assert.equal(saved.y, 1600)
  assert.equal(saved.anchor, 'p7')
  assert.equal(saved.offset, 5)
  sizes.clear()
  assert.equal(saved.sizes.size, 1)
  const recent = posts.slice(3)
  const resized = buildLayout(recent, 900, sizes)
  assert.equal(restoredTop(saved, resized, recent, 60), resized.byIndex[4].top + 55)
  assert.equal(restoredTop(saved, null, recent, 60), 1600)
  assert.equal(restoredTop(saved, resized, [], 60), 1600)
})

test('a change of direction shifts predicted work and a distant landing does not prime the gap', async () => {
  const { planPictures } = await server.ssrLoadModule('/src/utils/feed/visibility.ts')
  const { buildLayout } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const { PHOTO_PRIORITY } = await server.ssrLoadModule('/src/utils/photo/grid.ts')
  const posts = Array.from({ length: 80 }, (_, i) => ({
    width: 397, height: 397, url: 'small' + i, fullUrl: 'original' + i
  }))
  const layout = buildLayout(posts, 397, new Map())
  const plan = (motion, focus = null, restoring = false) =>
    planPictures(layout, posts, 4000, 400, focus, restoring, motion, 397)
  const forward = plan(1200)
  assert.equal(forward.active.get(10), PHOTO_PRIORITY.visible)
  assert.equal(forward.active.get(13), PHOTO_PRIORITY.predicted)
  assert.ok(forward.primes.includes('original15'))
  const back = plan(-1200)
  assert.equal(back.active.get(7), PHOTO_PRIORITY.predicted)
  assert.ok(back.primes.includes('original5'))
  assert.equal(back.active.has(13), false)
  const returning = plan(0, 28000, true)
  assert.deepEqual([...returning.active.keys()], [70, 10])
  assert.deepEqual(returning.primes, [])
})

test('video and photo predictions share the continuous buffer at the active playback speed', async () => {
  const { watchPlayback } = await server.ssrLoadModule('/src/utils/viewer/clipQueue.ts')
  const ranges = [[0, 12.5], [20, 90]]
  const node = Object.assign(new EventTarget(), {
    readyState: 3, currentTime: 10, playbackRate: 1, duration: 90,
    buffered: { length: 2, start: i => ranges[i][0], end: i => ranges[i][1] }
  })
  const levels = []
  const stop = watchPlayback(node, level => levels.push(level))
  const emit = event => node.dispatchEvent(new Event(event))
  node.playbackRate = 2
  emit('ratechange')
  node.currentTime = 12.2
  emit('timeupdate')
  node.currentTime = 16
  emit('seeked')
  node.currentTime = 30
  emit('waiting')
  emit('progress')
  emit('playing')
  stop()
  emit('waiting')
  assert.deepEqual(levels, ['healthy', 'limited', 'blocked', 'blocked', 'blocked', 'blocked', 'healthy'])
})

test('a failed clip gets one background retry and changing target cancels it', async t => {
  const { createClipQueue } = await server.ssrLoadModule('/src/utils/viewer/clipQueue.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const videos = []
  class Clip extends EventTarget {
    loads = 0
    readyState = 0
    load() { if (this.src) this.loads++ }
    removeAttribute() { this.src = '' }
  }
  setGlobal(t, 'document', { createElement() {
    const node = new Clip()
    videos.push(node)
    return node
  } })
  const queue = createClipQueue(() => {}, () => {})
  const sync = id => queue.sync({ id, embedUrl: 'https://images.example/' + id + '.mp4' }, undefined, 'healthy')
  sync('first')
  videos[0].dispatchEvent(new Event('error'))
  t.mock.timers.tick(350)
  assert.equal(videos[0].loads, 2)
  videos[0].dispatchEvent(new Event('error'))
  t.mock.timers.tick(2000)
  assert.equal(videos[0].loads, 2)
  sync('second')
  videos[1].dispatchEvent(new Event('error'))
  sync('third')
  t.mock.timers.tick(500)
  assert.equal(videos[1].src, '')
  assert.equal(videos[1].loads, 1)
  assert.equal(queue.take('third', false), videos[2])
  queue.clear()
  assert.ok(videos[2].src.endsWith('/third.mp4'))
})

test('the nearest clip and poster start on eligibility without a dwell timer', async t => {
  const { createClipQueue } = await server.ssrLoadModule('/src/utils/viewer/clipQueue.ts')
  const { prepareNeighbor } = await server.ssrLoadModule('/src/utils/viewer/preload.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const loads = []
  class Video extends EventTarget {
    readyState = 0
    load() { if (this.src) loads.push([this.src, this.preload]) }
    removeAttribute() { this.src = '' }
  }
  setGlobal(t, 'document', { createElement: () => new Video() })
  setGlobal(t, 'Image', class {
    set src(value) { if (value) loads.push([value, this.fetchPriority]) }
    removeAttribute() {}
  })
  const clip = { id: 'lake', embedUrl: 'https://images.example/lake.mp4', url: 'https://images.example/lake.jpg' }
  const queue = createClipQueue(() => {}, () => {})
  queue.sync(clip, undefined, 'blocked')
  assert.deepEqual(loads, [])
  queue.sync(clip)
  const cancel = prepareNeighbor(clip)
  assert.deepEqual(loads, [[clip.embedUrl, 'auto'], [clip.url, 'low']])
  cancel()
  queue.clear()
  queue.sync(clip, undefined, 'limited')
  assert.deepEqual(loads.at(-1), [clip.embedUrl, 'metadata'])
  queue.sync(clip, undefined, 'swipe')
  assert.equal(queue.take(clip.id, false).preload, 'auto')
  t.mock.timers.tick(1000)
  assert.equal(loads.length, 3)
  queue.clear()
})

test('crossing back and forth borrows one slot and either clip can transfer before the next sync', async t => {
  const { createClipQueue } = await server.ssrLoadModule('/src/utils/viewer/clipQueue.ts')
  const videos = []
  class Video extends EventTarget {
    readyState = 0
    load() {}
    removeAttribute() { this.src = '' }
  }
  setGlobal(t, 'document', { createElement() {
    const node = new Video()
    videos.push(node)
    return node
  } })
  const clip = id => ({ id, embedUrl: 'https://images.example/' + id + '.mp4' })
  const queue = createClipQueue(() => {}, () => {})
  queue.sync(clip('c'), undefined, 'healthy')
  for (const id of ['a', 'c', 'a']) queue.sync(clip(id), undefined, 'swipe')
  assert.equal(videos.length, 2)
  assert.equal(queue.take('c', false), videos[0])
  queue.clear()
  assert.equal(videos[0].src, clip('c').embedUrl)
  assert.equal(videos[1].src, '')
})

test('the media window restores neighbours and only learns from accepted moves', async () => {
  const { mediaWindow, advance } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const { createPostIndexer } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const index = createPostIndexer(false)
  const items = ['a1', 'b1', 'b2', 'c1', 'd1', 'c2'].map(id => ({ id, postName: id[0] }))
  const opened = new Map([['c', 'c2']])
  const travel = { posts: 1, images: 1 }
  const first = mediaWindow(index(items), 2, opened, travel)
  assert.equal(first.neighbor('x', 1), null)
  const appended = [...items, { id: 'b3', postName: 'b' }]
  const next = mediaWindow(index(appended), 2, opened, travel)
  assert.equal(next.current, first.current)
  assert.equal(next.ahead, first.ahead)
  assert.equal(next.photos[1].id, 'd1')
  assert.deepEqual(['x', 'y'].flatMap(axis => [-1, 1].map(dir => next.neighbor(axis, dir))), [1, 6, 0, 5])
  const back = advance(travel, 2, 1, 0)
  assert.equal(back.images, -1)
  assert.equal(back.intent, undefined)
  assert.equal(advance(back, 6, 2, 0).intent, 'images')
  const up = advance(back, 1, 0, -1)
  assert.equal(up.images, 1)
  assert.equal(up.posts, -1)
  assert.equal(advance(up, 2, 1, -1).intent, 'posts')
  const shifted = mediaWindow(index(appended.slice(1)), 1, opened, up)
  assert.equal(shifted.current, first.current)
  assert.equal(shifted.ahead, undefined)
})

async function schedulerFixture(t) {
  const { createMediaScheduler } = await server.ssrLoadModule('/src/utils/viewer/mediaScheduler.ts')
  const { mediaWindow } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const nodes = []
  const posters = []
  class Clip extends EventTarget {
    readyState = 0
    loads = 0
    load() { if (this.src) this.loads++ }
    removeAttribute() { this.src = '' }
  }
  setGlobal(t, 'document', { createElement() {
    const node = new Clip()
    nodes.push(node)
    return node
  } })
  setGlobal(t, 'Image', class {
    set src(url) { if (url) posters.push(url) }
    removeAttribute() {}
  })
  const posts = ['a', 'b', 'c', 'd', 'e'].map(id => ({
    id, postName: id, embedUrl: 'https://images.example/' + id + '.mp4', url: id + '.png'
  }))
  const player = Object.assign(new Clip(), {
    readyState: 3, currentTime: 0, duration: 30, playbackRate: 1,
    buffered: { length: 1, start: () => 0, end: () => 10 }
  })
  const view = rows => mediaWindow(indexPosts(rows), 1, new Map(), { posts: 1, images: 1 })
  const scheduler = createMediaScheduler(() => {})
  const input = { window: view(posts.slice(0, 4)), active: true, ready: true, settled: true, player }
  return { nodes, posters, posts, player, view, scheduler, input }
}

test('one viewer scheduler preserves lead time and borrowed clips until cancellation, then suspends all forecasts', async t => {
  const { nodes, posters, posts, player, view, scheduler, input } = await schedulerFixture(t)
  scheduler.sync(input)
  t.mock.timers.tick(80)
  input.window = view(posts)
  scheduler.sync(input)
  t.mock.timers.tick(20)
  assert.deepEqual(nodes.map(node => node.src), posts.slice(2).map(item => item.embedUrl))
  assert.deepEqual(nodes.map(node => node.preload), ['auto', 'metadata', 'metadata'])
  for (const swipe of [posts[0], undefined, posts[2], undefined, posts[0]]) {
    scheduler.sync({ ...input, dragging: true, settled: false, swipe })
  }
  assert.equal(nodes.length, 4)
  assert.equal(nodes[1].src, '')
  assert.equal(nodes[2].src, '')
  assert.deepEqual(posters, ['c.png'])
  scheduler.sync(input)
  assert.equal(nodes[3].src, '')
  assert.equal(nodes[0].src, posts[2].embedUrl)
  player.dispatchEvent(new Event('waiting'))
  assert.equal(nodes[0].src, '')
  player.dispatchEvent(new Event('playing'))
  assert.equal(nodes[4].src, posts[2].embedUrl)
  scheduler.sync({ ...input, active: false })
  assert.equal(nodes[4].src, '')
  player.dispatchEvent(new Event('playing'))
  t.mock.timers.tick(1000)
  assert.equal(nodes.length, 5)
  scheduler.sync({ ...input, player: undefined, ready: false })
  assert.equal(nodes.length, 5)
  scheduler.sync({ ...input, player: undefined, ready: false, swipe: posts[2], dragging: true })
  const promoted = scheduler.take('c', false)
  scheduler.clear()
  assert.equal(promoted.src, posts[2].embedUrl)
})

test('reversing onto a photo restores the stalled player budget and cancels a video retry', async t => {
  const { nodes, posts, player, view, scheduler, input } = await schedulerFixture(t)
  const photo = { id: 'lake', postName: 'lake', url: 'lake.jpg' }
  const drag = { ...input, window: view([photo, ...posts.slice(1)]), dragging: true, settled: false }
  player.buffered.end = () => 0.1
  scheduler.sync({ ...drag, swipe: posts[2] })
  nodes[0].dispatchEvent(new Event('error'))
  scheduler.sync({ ...drag, swipe: photo })
  t.mock.timers.tick(500)
  assert.equal(nodes[0].loads, 1)
  assert.equal(nodes[0].src, '')
  scheduler.sync({ ...drag, swipe: posts[2] })
  assert.equal(nodes[1].src, posts[2].embedUrl)
  scheduler.clear()
})

test('unreported ranges allow only the next clip after actual playback and never override waiting or a gap', async t => {
  const { nodes, posts, player, scheduler, input } = await schedulerFixture(t)
  player.readyState = 4
  player.paused = false
  player.buffered = { length: 0 }
  const emit = event => player.dispatchEvent(new Event(event))
  scheduler.sync(input)
  emit('progress')
  assert.equal(nodes.length, 0)
  player.currentTime = 0.25
  emit('timeupdate')
  assert.equal(nodes[0]?.preload, 'auto')
  assert.equal(nodes[0].src, posts[2].embedUrl)
  nodes[0].readyState = 4
  nodes[0].buffered = { length: 1, start: () => 0, end: () => 10 }
  nodes[0].currentTime = 0
  nodes[0].playbackRate = 1
  nodes[0].dispatchEvent(new Event('loadeddata'))
  t.mock.timers.tick(500)
  assert.equal(nodes.length, 1)
  emit('waiting')
  assert.equal(nodes[0].preload, 'metadata')
  player.currentTime = 0.5
  emit('timeupdate')
  assert.equal(nodes[0].preload, 'metadata')
  emit('playing')
  player.currentTime = 0.75
  emit('timeupdate')
  assert.equal(nodes[0].preload, 'auto')
  player.buffered = { length: 1, start: () => 4, end: () => 8 }
  emit('progress')
  assert.equal(nodes[0].preload, 'metadata')
  scheduler.clear()
})

test('a second prediction earns video data only after both nearer buffers are safe', async t => {
  const { nodes, posts, scheduler, input, player } = await schedulerFixture(t)
  scheduler.sync(input)
  t.mock.timers.tick(100)
  assert.equal(nodes[1].preload, 'metadata')
  const next = nodes[0]
  Object.assign(next, { currentTime: 0, duration: 30, playbackRate: 1, readyState: 3,
    buffered: { length: 1, start: () => 0, end: () => 4 } })
  next.dispatchEvent(new Event('loadeddata'))
  assert.equal(nodes[1].preload, 'auto')
  assert.equal(nodes[1].loads, 1)
  Object.assign(nodes[1], { currentTime: 0, duration: 15, playbackRate: 1, readyState: 3,
    buffered: { length: 1, start: () => 0, end: () => 3.5 } })
  nodes[1].dispatchEvent(new Event('progress'))
  assert.equal(nodes[1].preload, 'metadata')
  nodes[1].buffered.end = () => 1
  nodes[1].dispatchEvent(new Event('progress'))
  assert.equal(nodes[1].preload, 'auto')
  player.buffered.end = () => 3
  player.dispatchEvent(new Event('progress'))
  assert.equal(nodes[1].preload, 'metadata')
  player.dispatchEvent(new Event('waiting'))
  assert.equal(nodes[1].src, '')
  assert.equal(scheduler.take(posts[2].id, false), next)
  scheduler.clear()
})

test('only closely spaced accepted moves on the same axis advance the distant metadata request', async t => {
  const { advance } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const { scheduler, nodes, input } = await schedulerFixture(t)
  const first = advance({ posts: 1, images: 1 }, 0, 1, 1, 100)
  assert.equal(first.rapid, false)
  assert.equal(advance(first, 1, 0, -1, 180).rapid, false)
  assert.equal(advance(first, 1, 2, 0, 200).rapid, false)
  assert.equal(advance(first, 1, 2, 1, 1800).rapid, false)
  input.window.travel = advance(first, 1, 2, 1, 300)
  scheduler.sync(input)
  assert.deepEqual(nodes.map(node => node.preload), ['auto', 'metadata'])
  scheduler.clear()
})

test('an idle metadata-only prediction gets one opening frame request without reloading or playing', async t => {
  const { scheduler, nodes, input, player } = await schedulerFixture(t)
  player.buffered.end = () => 3
  scheduler.sync(input)
  const node = nodes[0]
  const seeks = []
  Object.assign(node, {
    readyState: 1, networkState: 1, duration: 90, buffered: { length: 0 },
    seekable: { length: 1, start: () => 0, end: () => 90 }
  })
  Object.defineProperty(node, 'currentTime', { get: () => 0, set: time => seeks.push(time) })
  node.dispatchEvent(new Event('suspend'))
  assert.deepEqual(seeks, [])
  player.buffered.end = () => 9
  player.dispatchEvent(new Event('progress'))
  node.dispatchEvent(new Event('suspend'))
  node.dispatchEvent(new Event('progress'))
  assert.deepEqual(seeks, [0])
  assert.equal(node.loads, 1)
  assert.equal(scheduler.take('c', false), node)
  scheduler.clear()
  node.dispatchEvent(new Event('suspend'))
  assert.deepEqual(seeks, [0])
})

test('mixed forecasts count posts, restore albums, skip embeds and expand only on rapid travel', async () => {
  const { mediaWindow } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const posts = Array.from({ length: 10 }, (_, n) => ({ id: String(n), postName: String(n), url: n + '.jpg' }))
  for (const n of [3, 5, 6, 8, 9]) posts[n].embedUrl = 'https://images.example/' + n + '.mp4'
  posts[4].embedUrl = 'https://images.example/embed/4'
  const catalog = indexPosts([...posts, { id: 'saved', postName: '2', url: 'saved.jpg' }])
  const opened = new Map([['2', 'saved']])
  const normal = { posts: 1, images: 1 }
  const fast = { ...normal, rapid: true, intent: 'posts' }
  const ids = list => list.map(p => p.id)
  const view = mediaWindow(catalog, 0, opened, normal)
  assert.deepEqual(ids(view.videos), ['3'])
  assert.deepEqual(ids(view.photos), ['1', 'saved'])
  const rapid = mediaWindow(catalog, 0, opened, fast)
  assert.deepEqual(ids(rapid.videos), ['3', '5', '6', '8'])
  assert.deepEqual(ids(rapid.photos), ['1', 'saved', '7'])
  const reverse = mediaWindow(catalog, 9, opened, { ...fast, posts: -1 })
  assert.deepEqual(ids(reverse.videos), ['8', '6', '5', '3'])
  assert.deepEqual(ids(reverse.photos), ['7', 'saved', '1'])
})

test('swiping again before the first frame keeps all matching transfers alive', async t => {
  const { posts, nodes, view, scheduler, input } = await schedulerFixture(t)
  scheduler.sync({ ...input, window: view(posts) })
  t.mock.timers.tick(100)
  const pending = { ...input, window: view(posts), player: undefined, ready: false }
  scheduler.sync(pending)
  scheduler.sync({ ...pending, swipe: posts[2], dragging: true })
  assert.equal(nodes[1].src, posts[3].embedUrl)
  assert.equal(scheduler.take('c', false), nodes[0])
  scheduler.sync({ ...pending, window: view(posts.slice(1)) })
  assert.equal(scheduler.take('d', false), nodes[1])
  assert.equal(nodes[2].src, posts[4].embedUrl)
  scheduler.clear()
  assert.equal(nodes[2].src, '')
  assert.deepEqual(nodes.map(node => node.loads), [1, 1, 1])
})

test('rapid swipes cap speculative players at four and a stalled foreground releases them', async t => {
  const { posts, nodes, view, scheduler, input, player } = await schedulerFixture(t)
  const { mediaWindow } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const more = ['f', 'g'].map(id => ({ id, postName: id, embedUrl: 'https://images.example/' + id + '.mp4' }))
  const rows = [...posts, ...more]
  const window = mediaWindow(view(rows).catalog, 1, new Map(), { posts: 1, images: 1, intent: 'posts', rapid: true })
  scheduler.sync({ ...input, window })
  assert.deepEqual(nodes.map(node => node.src), rows.slice(2, 6).map(item => item.embedUrl))
  assert.deepEqual(nodes.map(node => node.preload), ['auto', 'metadata', 'metadata', 'metadata'])
  player.dispatchEvent(new Event('waiting'))
  t.mock.timers.tick(500)
  assert.deepEqual(nodes.map(node => node.src), ['', '', '', ''])
  scheduler.clear()
})

test('crossing an undecoded photo toward another photo keeps the following video', async t => {
  const { nodes, posts, view, scheduler, input } = await schedulerFixture(t)
  const photos = ['x', 'y'].map(id => ({ id, postName: id, url: id + '.jpg' }))
  const rows = [...posts.slice(0, 2), ...photos, posts[2]]
  scheduler.sync({ ...input, window: view(rows) })
  const window = view(rows.slice(1))
  scheduler.sync({ ...input, window, ready: false, player: undefined, photoAvailable: false, dragging: true, swipe: photos[1] })
  assert.equal(nodes[0].src, posts[2].embedUrl)
  assert.equal(scheduler.take('c', false), nodes[0])
  scheduler.clear()
})

test('rapid pending video handoffs replenish the next two slots without starting a full queue', async t => {
  const { posts, nodes, posters, view, scheduler, input, player } = await schedulerFixture(t)
  const window = view(posts)
  window.travel = { ...window.travel, rapid: true, intent: 'posts' }
  const pending = { ...input, window, player: undefined, ready: false }
  scheduler.sync(pending)
  assert.deepEqual(posters, ['c.png'])
  assert.deepEqual(nodes.map(node => node.preload), ['metadata', 'metadata'])
  scheduler.sync({ ...pending, dragging: true, swipe: posts[2] })
  assert.deepEqual(nodes.map(node => node.preload), ['auto', 'metadata'])
  assert.equal(scheduler.take('c', false), nodes[0])
  const next = view(posts.slice(1))
  next.travel = window.travel
  scheduler.sync({ ...pending, window: next })
  assert.deepEqual(nodes.slice(1).map(node => node.src), posts.slice(3).map(post => post.embedUrl))
  assert.deepEqual(nodes.map(node => node.loads), [1, 1, 1])
  player.buffered.end = () => 0.1
  scheduler.sync({ ...input, window: next })
  assert.deepEqual(nodes.slice(1).map(node => node.src), ['', ''])
  scheduler.clear()
})
