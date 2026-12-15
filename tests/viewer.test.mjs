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
