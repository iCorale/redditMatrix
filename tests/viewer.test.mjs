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

test('measurement initializes from the link or the current tab and saves manual choices', async t => {
  const { measurement } = await server.ssrLoadModule('/src/store/diagnostics.svelte.ts')
  const saved = new Map()
  setGlobal(t, 'sessionStorage', {
    getItem: key => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, value),
    removeItem: key => saved.delete(key)
  })
  const url = new URL('https://matrix.example/settings')
  setGlobal(t, 'location', url)
  const start = search => {
    url.search = search
    measurement.initialize()
    return measurement.enabled
  }
  assert.equal(start(''), false)
  assert.equal(start('?q=cats&debug=1'), true)
  assert.equal(start('?q=cats'), true)
  assert.equal(start('?debug=invalid'), true)
  assert.equal(start('?debug=0'), false)
  assert.equal(start(''), false)
  measurement.set(true)
  assert.equal(measurement.enabled, true)
  assert.equal(start(''), true)
  measurement.set(false)
  assert.equal(measurement.enabled, false)
  assert.equal(start(''), false)
})

test('blocked storage keeps measurement usable until reload', async t => {
  const { measurement } = await server.ssrLoadModule('/src/store/diagnostics.svelte.ts')
  const denied = () => { throw Error('denied') }
  setGlobal(t, 'sessionStorage', { getItem: denied, setItem: denied, removeItem: denied })
  const url = new URL('https://matrix.example/settings?debug=1')
  setGlobal(t, 'location', url)
  measurement.initialize()
  assert.equal(measurement.enabled, true)
  url.search = ''
  measurement.initialize()
  assert.equal(measurement.enabled, false)
  measurement.set(true)
  assert.equal(measurement.enabled, true)
  measurement.set(false)
  assert.equal(measurement.enabled, false)
})

test('the measurement summary holds timings only', async () => {
  const { summarize } = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  const { describeSample } = await server.ssrLoadModule('/src/utils/viewer/diagnostics.ts')
  const base = { spinner: false, longFrames: 0, worstFrame: 0, stalls: 0 }
  const samples = [
    { ...base, kind: 'direct', prepared: true, ready: 4, ahead: 2.5, cover: true, content: 0, frame: 40, revealed: 60, dropped: 1, presented: 100 },
    { ...base, kind: 'direct', prepared: false, cover: true, content: 120, frame: 300, revealed: 320, spinner: true, longFrames: 2, worstFrame: 90, stalls: 1 },
    { ...base, kind: 'image', prepared: true, content: 0, frame: 0 },
    { ...base, kind: 'redgifs', prepared: true, ready: 2, ahead: 0, known: true, cover: true, content: 0, frame: 500, revealed: 1000, stalls: 2 },
    { ...base, kind: 'redgifs', prepared: false, known: false, cover: false, spinner: true, outcome: 'failed' }
  ]
  assert.deepEqual(summarize(samples), [
    '图片 1 次，已备 1，见 0/0，图 0/0，转圈 0，长帧 0，卡 0',
    '直链 2 次，已备 1（r4 1），已备缓冲中位 2.5s，见 0/120，帧 40/300，撤 60/320，转圈 1，长帧 2，卡 1，丢 1/100',
    'Redgifs 2 次，已备 1（r2 1），已备缓冲中位 0s，待查 1，无封面 1，见 0/0，帧 500/500，撤 1000/1000，转圈 1，长帧 0，卡 2，失败 1'
  ])
  assert.equal(describeSample(samples[1]), '直链 未备 见 120 帧 300 撤 320 卡 1 转圈 长帧 2·90')
  assert.equal(describeSample(samples[3]), 'Redgifs 已备 r2·0s 见 0 帧 500 撤 1000 卡 2')
  assert.equal(describeSample(samples[4]), 'Redgifs 未备 待查 无封面 转圈 失败')
})

test('an image sample records how far preparation got and where the time went', async () => {
  const { summarize } = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  const { photoHandover, photoOutcome, describeSample } = await server.ssrLoadModule('/src/utils/viewer/diagnostics.ts')
  assert.deepEqual(photoHandover(undefined, 1000), { stage: 'idle' })
  assert.deepEqual(photoHandover({ active: false, ready: false, requested: 100 }, 1000), { stage: 'idle' })
  assert.deepEqual(photoHandover({ active: true, ready: false, requested: 100, received: 1_000_000, expected: 4_000_000 }, 1300),
    { stage: 'download', received: 25, warmed: 1200 })
  assert.deepEqual(photoHandover({ active: true, ready: false, requested: 100, received: 10 }, 1300),
    { stage: 'download', received: undefined, warmed: 1200 })
  assert.deepEqual(photoHandover({ active: true, ready: false, requested: 100, downloaded: 900 }, 1300), { stage: 'decode', warmed: 1200 })
  assert.deepEqual(photoHandover({ active: false, ready: true }, 1300), { stage: 'ready', warmed: undefined })

  const outcome = photoOutcome({ active: false, ready: true, requested: 100, downloaded: 3200, decoding: 3210, decoded: 3460,
    size: 5.24 * 1024 * 1024, pixels: 12_192_768, format: 'jpg', path: 'region', started: 3220,
    work: { load: 12.4, decode: 180.6, encode: 30.2 } })
  assert.deepEqual(outcome, { size: 5.2, pixels: 12.2, format: 'jpg', download: 3100, decode: 250,
    path: 'region', queue: 10, load: 12, compute: 181, encode: 30 })
  assert.deepEqual(photoOutcome({ active: false, ready: true }), {})
  // Without a readable file the browser downloaded and decoded it directly.
  const direct = photoOutcome({ active: false, ready: true, requested: 100, failure: 'network', host: 'reddit', decoding: 400, decoded: 2900,
    path: 'browser', reason: 'read' })
  assert.deepEqual(direct, { failure: 'network', host: 'reddit', decode: 2500, path: 'browser', reason: 'read' })
  // A readable file can still fall back when the regional decoder fails.
  const fallback = photoOutcome({ active: false, ready: true, requested: 100, downloaded: 600, decoding: 610, decoded: 4610,
    size: 4 * 1024 * 1024, pixels: 140_000_000, format: 'jpg', path: 'browser', reason: 'error', started: 620 })
  assert.deepEqual(fallback, { size: 4, pixels: 140, format: 'jpg', download: 500, decode: 4000, path: 'browser', reason: 'error' })

  const base = { kind: 'image', prepared: false, spinner: true, longFrames: 0, worstFrame: 0, stalls: 0 }
  const samples = [
    { ...base, stage: 'download', received: 25, warmed: 1200, content: 3400, frame: 3400, ...outcome,
      details: [820, 1400, 300].map(ms => ({ ms, path: 'region' })) },
    { ...base, stage: 'idle', content: 6500, frame: 6500, size: 9.8, pixels: 24, format: 'pjpg', download: 6000, decode: 400 },
    { ...base, prepared: true, spinner: false, stage: 'ready', content: 0, frame: 0 },
    { ...base, stage: 'download', warmed: 800, content: 2700, frame: 2700, ...direct },
    { ...base, stage: 'decode', warmed: 900, content: 4100, frame: 4100, ...fallback, details: [{ ms: 2600, path: 'browser' }] }
  ]
  assert.equal(describeSample(samples[0]), '图片 未备 下载中 25%·1200 见 3400 图 3400 原文件 5.2MB·12.2MP·jpg 下 3100 '
    + '解 250（等 10 载 12 算 181 编 30） 细节 分块 首 820 慢 1400 共 3 转圈')
  assert.equal(describeSample(samples[1]), '图片 未备 未开始 见 6500 图 6500 原文件 9.8MB·24MP·pjpg 下 6000 解 400 转圈')
  assert.equal(describeSample(samples[2]), '图片 已备 见 0 图 0')
  assert.equal(describeSample(samples[3]), '图片 未备 下载中·800 见 2700 图 2700 直读失败 network·reddit 浏览器 2500 转圈')
  assert.equal(describeSample(samples[4]), '图片 未备 解码中·900 见 4100 图 4100 原文件 4MB·140MP·jpg 下 500 浏览器 4000（分块失败） 细节 浏览器 2600 转圈')
  assert.deepEqual(summarize(samples), [
    '图片 5 次，已备 1，交接时未开始 1 下载中 2 解码中 1，见 3400/6500，图 3400/6500，原文件 5.2/9.8MB，下 3100/6000，解 400/4000，'
      + '解码 分块 1 浏览器 2（分块失败 1），分块 等 10/10 算 181/181，直读失败 network·reddit 1，浏览器 2500/2500，'
      + '细节首块 820/2600，最慢 1400/2600，转圈 4，长帧 0，卡 0'
  ])
})

test('copied detail timings separate seeking from decoding and keep browser fallback distinct', async () => {
  const { diagnosticsReport } = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  const patch = { ms: 745, fit: false, scale: 0.125, denominator: 8, x: 0.48, y: 0.823, path: 'region',
    cached: false, read: 45, worker: 690, draw: 10,
    work: { load: 20, decode: 620, encode: 12, jpeg: { reused: false, outbound: 12, prepare: 10, skip: 500, start: 1200, resumed: -1 } } }
  const report = diagnosticsReport([{ kind: 'image', prepared: true, details: [
    patch, { ...patch, path: 'browser', fit: true, x: 0.5, y: 0.5, failed: 100, browser: 50, draw: 2, ms: 152 }
  ] }], 'test')
  assert.match(report, /细节 分块转浏览器 首 745 慢 745 共 2/)
  assert.deepEqual(report.split('\n').slice(-2), [
    '  #1 分块 原图12.5% 中心 48%,82.3% 总 745 原文件 重读 45 新解码器 调度 38（去程 12 回程 26） 载入 20 准备 10 跳行 500 解码 110 位图 12 绘制 10 采样 1/8 起行 1200 索引未启用',
    '  #2 浏览器 适屏 原图12.5% 中心 50%,50% 总 152 分块失败 100 等原图 50 定位 2'
  ])
  patch.work.jpeg.outbound = 100
  assert.match(diagnosticsReport([{ kind: 'image', details: [patch] }], 'test'), /调度 38 载入 20/)
})

test('a Redgifs sample records the address lookup at the switch and its duration', async () => {
  const { summarize } = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  const { lookupHandover, lookupOutcome, describeSample } = await server.ssrLoadModule('/src/utils/viewer/diagnostics.ts')
  assert.deepEqual(lookupHandover(undefined, 1000), { lookup: 'none' })
  assert.deepEqual(lookupHandover({ started: 400 }, 1000), { lookup: 'pending', waited: 600 })
  assert.deepEqual(lookupHandover({ started: 400, finished: 900, failed: true }, 1000), { lookup: 'failed' })
  assert.deepEqual(lookupHandover({ started: 400, finished: 900, failed: false }, 1000), { lookup: 'empty' })
  assert.deepEqual(lookupOutcome({ started: 400, finished: 1650, failed: false }), { lookupTime: 1250 })
  assert.deepEqual(lookupOutcome({ started: 400, finished: 900, failed: true }), {})
  assert.deepEqual(lookupOutcome({ started: 400 }), {})

  const base = { kind: 'redgifs', prepared: false, known: false, cover: false, spinner: true, longFrames: 0, worstFrame: 0, stalls: 0 }
  const samples = [
    { ...base, lookup: 'pending', waited: 600, lookupTime: 1250, content: 700, frame: 900, revealed: 1000 },
    { ...base, lookup: 'none', lookupTime: 2000, content: 2100, frame: 2300, revealed: 2400 },
    { ...base, lookup: 'failed', outcome: 'failed' }
  ]
  assert.equal(describeSample(samples[0]), 'Redgifs 未备 待查 查询中·600 无封面 查 1250 见 700 帧 900 撤 1000 转圈')
  assert.equal(describeSample(samples[2]), 'Redgifs 未备 待查 失败过 无封面 转圈 失败')
  assert.deepEqual(summarize(samples), [
    'Redgifs 3 次，已备 0，待查 3（查询中 1 未发 1 失败过 1），查 1250/2000，无封面 3，见 700/2100，帧 900/2300，撤 1000/2400，转圈 3，长帧 0，卡 0，失败 1'
  ])
})

test('a deleted Redgifs clip is final, a cover without a file is asked again when fresh', async t => {
  const { getRedgifsMedia, peekRedgifsMedia } = await server.ssrLoadModule('/src/utils/api.ts')
  const asked = []
  const answers = {
    deletedclip: { status: 404, body: { error: 'gone' } },
    reddit404: { status: 404, body: { message: 'Not Found' } },
    coveronly: { status: 200, body: { url: 'https://media.redgifs.com/C-mobile.jpg', video: '' } }
  }
  setGlobal(t, 'fetch', async url => {
    const slug = new URL(url).searchParams.get('slug')
    asked.push(slug)
    const { status, body } = answers[slug]
    return new Response(JSON.stringify(body), { status })
  })
  assert.deepEqual(await getRedgifsMedia('deletedclip'), { poster: '', video: '', gone: true })
  assert.deepEqual(await getRedgifsMedia('deletedclip', true), { poster: '', video: '', gone: true })
  assert.equal(await getRedgifsMedia('reddit404'), false)
  assert.equal(peekRedgifsMedia('reddit404'), undefined)
  const cover = await getRedgifsMedia('coveronly')
  assert.equal(cover.video, '')
  assert.equal(await getRedgifsMedia('coveronly'), cover)
  await getRedgifsMedia('coveronly', true)
  assert.deepEqual(asked, ['deletedclip', 'reddit404', 'coveronly', 'coveronly'])
})

test('a pending viewer yields to an undelivered wheel only after the grid has moved', async t => {
  const { createOpeningInput } = await server.ssrLoadModule('/src/components/lightbox/openingInput.ts')
  const frames = new Set(), order = []
  const viewport = { scrollY: 0 }
  setGlobal(t, 'window', viewport)
  setGlobal(t, 'innerWidth', 390)
  setGlobal(t, 'requestAnimationFrame', callback => { frames.add(callback); return callback })
  setGlobal(t, 'cancelAnimationFrame', callback => frames.delete(callback))

  const tap = createOpeningInput(() => assert.fail('ordinary tap'))
  const ready = tap.wait()
  assert.equal(frames.size, 0)
  await ready

  const pending = createOpeningInput(() => {
    order.push('cancel')
    pending.dispose()
  })
  const wheel = { timeStamp: performance.now(), deltaY: 1800 }
  viewport.scrollY = 1800
  pending.events.checkScroll({ timeStamp: performance.now() })
  const loaded = pending.wait().then(() => order.push('resume'))
  await Promise.resolve()
  assert.deepEqual(order, [])
  pending.events.beginScroll(wheel)
  await loaded
  assert.deepEqual(order, ['cancel', 'resume'])
  assert.equal(frames.size, 0)
})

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
  const release = lockViewer(overlay, false)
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
  assert.equal(queue.take('third', false, 'https://images.example/third.mp4').node, videos[2])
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
  assert.equal(queue.take(clip.id, false, clip.embedUrl).node.preload, 'auto')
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
  assert.equal(queue.take('c', false, clip('c').embedUrl).node, videos[0])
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

test('departure and reverse previews use only this post’s visible frame, incoming frame or cover', async () => {
  const { clipPreview } = await server.ssrLoadModule('/src/utils/viewer/preload.ts')
  const live = { id: 'a', canvas: {} }
  const incoming = { id: 'a', canvas: {} }
  const warmed = { id: 'a', canvas: {} }
  const poster = { id: 'a', url: 'resolved.png' }
  const saved = clipPreview('a', live, incoming, poster)
  assert.equal(saved.frame, live)
  assert.equal(clipPreview('a', saved.frame, warmed).frame, live)
  assert.equal(clipPreview('a', undefined, incoming, poster).frame, incoming)
  const failed = clipPreview('a', undefined, undefined, poster)
  assert.deepEqual(failed, { poster })
  assert.equal(clipPreview('a', failed.frame, warmed, failed.poster).frame, warmed)
  assert.deepEqual(clipPreview('a', undefined, { ...warmed, id: 'b' }, failed.poster), { poster })
  assert.equal(clipPreview('b', live, incoming, poster), undefined)
  assert.equal(clipPreview('a', undefined, undefined, { id: 'a', url: '' }), undefined)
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
  const input = { window: view(posts.slice(0, 4)), active: true, decoded: true, settled: true, player }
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
  scheduler.sync({ ...input, player: undefined, decoded: false })
  assert.equal(nodes.length, 5)
  scheduler.sync({ ...input, player: undefined, decoded: false, swipe: posts[2], dragging: true })
  const promoted = scheduler.take('c', false, posts[2].embedUrl).node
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
  assert.equal(scheduler.take(posts[2].id, false, posts[2].embedUrl).node, next)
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
  const { scheduler, nodes, input, player, posts } = await schedulerFixture(t)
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
  assert.equal(scheduler.take('c', false, posts[2].embedUrl).node, node)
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

test('a Redgifs post joins the video forecast once its file is known', async t => {
  const { mediaWindow } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const { getRedgifsMedia } = await server.ssrLoadModule('/src/utils/api.ts')
  const files = { forecastclip: 'https://media.redgifs.com/ForecastClip.mp4', forecastembed: '' }
  setGlobal(t, 'fetch', async url => {
    const slug = new URL(url).searchParams.get('slug')
    return { ok: true, json: async () => ({ url: 'https://media.redgifs.com/' + slug + '.jpg', video: files[slug] }) }
  })
  const posts = ['now', 'clip', 'photo', 'embed'].map(id => ({ id, postName: id, url: id + '.jpg' }))
  posts[1].embedUrl = 'https://www.redgifs.com/ifr/forecastclip'
  posts[3].embedUrl = 'https://www.redgifs.com/ifr/forecastembed'
  const catalog = indexPosts(posts)
  const view = () => mediaWindow(catalog, 0, new Map(), { posts: 1, images: 1 })
  const ids = list => list.map(item => item.id)
  assert.deepEqual(ids(view().videos), [])
  assert.deepEqual(ids(view().lookups), ['clip', 'embed'])
  await Promise.all(Object.keys(files).map(getRedgifsMedia))
  assert.deepEqual(ids(view().videos), ['clip'])
  assert.deepEqual(ids(view().lookups), [])
})

test('the viewer scheduler resolves upcoming Redgifs files once and preloads the result', async t => {
  const { nodes, scheduler, input, view } = await schedulerFixture(t)
  const requested = []
  let answer = () => ({ ok: false })
  setGlobal(t, 'fetch', async url => {
    requested.push(new URL(url).searchParams.get('slug'))
    return answer()
  })
  let resolved = 0
  const { createMediaScheduler } = await server.ssrLoadModule('/src/utils/viewer/mediaScheduler.ts')
  const lookups = createMediaScheduler(() => {}, () => resolved++)
  // The fixture views the second row. The current post is resolved by the lightbox itself.
  const rows = ['before', 'now', 'next', 'later'].map(id => ({
    id, postName: id, url: id + '.jpg', embedUrl: 'https://www.redgifs.com/ifr/sched' + id
  }))
  lookups.sync({ ...input, window: view(rows) })
  lookups.sync({ ...input, window: view(rows) })
  await new Promise(resolve => { setImmediate(resolve) })
  assert.deepEqual(requested, ['schednext', 'schedbefore', 'schedlater'])
  assert.equal(resolved, 0)
  assert.equal(nodes.length, 0)
  // A failed lookup waits for the post itself or a new viewer activation.
  lookups.sync({ ...input, window: view(rows) })
  assert.equal(requested.length, 3)
  lookups.clear()
  answer = () => {
    const slug = requested.at(-1)
    return { ok: true, json: async () => ({ url: 'https://media.redgifs.com/p.jpg', video: `https://media.redgifs.com/${slug}.mp4` }) }
  }
  lookups.sync({ ...input, window: view(rows) })
  await new Promise(resolve => { setImmediate(resolve) })
  assert.deepEqual(requested.slice(3), ['schednext', 'schedbefore', 'schedlater'])
  assert.equal(resolved, 3)
  lookups.sync({ ...input, window: view(rows) })
  assert.equal(nodes[0].src, 'https://media.redgifs.com/schednext.mp4')
  lookups.clear()
  scheduler.clear()
})

test('Redgifs addresses are asked ten posts ahead, nearest first, three at a time', async t => {
  const { input, view } = await schedulerFixture(t)
  const requested = []
  const answers = new Map()
  setGlobal(t, 'fetch', url => {
    const slug = new URL(url).searchParams.get('slug')
    requested.push(slug)
    return new Promise(resolve => {
      answers.set(slug, () => resolve({
        ok: true, json: async () => ({ url: 'https://media.redgifs.com/p.jpg', video: `https://media.redgifs.com/${slug}.mp4` })
      }))
    })
  })
  const { createMediaScheduler } = await server.ssrLoadModule('/src/utils/viewer/mediaScheduler.ts')
  const lookups = createMediaScheduler(() => {})
  const rows = Array.from({ length: 14 }, (_, n) => ({
    id: 'r' + n, postName: 'r' + n, url: n + '.jpg', embedUrl: 'https://www.redgifs.com/ifr/queue' + n
  }))
  // The fixture views r1. Ten posts ahead end at r11; r0 is the reverse neighbour.
  assert.deepEqual(view(rows).lookups.map(item => item.id), ['r2', 'r0', ...[3, 4, 5, 6, 7, 8, 9, 10, 11].map(n => 'r' + n)])
  const settle = () => new Promise(resolve => { setImmediate(resolve) })
  lookups.sync({ ...input, window: view(rows) })
  lookups.sync({ ...input, window: view(rows) })
  assert.deepEqual(requested, ['queue2', 'queue0', 'queue3'])
  answers.get('queue0')()
  await settle()
  assert.deepEqual(requested, ['queue2', 'queue0', 'queue3', 'queue4'])
  // A later window replaces the waiting list. Running lookups are kept.
  lookups.sync({ ...input, window: view(rows.slice(5)) })
  answers.get('queue2')()
  await settle()
  assert.deepEqual(requested.slice(4), ['queue7'])
  lookups.clear()
})

test('swiping again before the first frame keeps all matching transfers alive', async t => {
  const { posts, nodes, view, scheduler, input } = await schedulerFixture(t)
  scheduler.sync({ ...input, window: view(posts) })
  t.mock.timers.tick(100)
  const pending = { ...input, window: view(posts), player: undefined, decoded: false }
  scheduler.sync(pending)
  scheduler.sync({ ...pending, swipe: posts[2], dragging: true })
  assert.equal(nodes[1].src, posts[3].embedUrl)
  assert.equal(scheduler.take('c', false, posts[2].embedUrl).node, nodes[0])
  scheduler.sync({ ...pending, window: view(posts.slice(1)) })
  assert.equal(scheduler.take('d', false, posts[3].embedUrl).node, nodes[1])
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
  scheduler.sync({ ...input, window, decoded: false, player: undefined, photoAvailable: false, dragging: true, swipe: photos[1] })
  assert.equal(nodes[0].src, posts[2].embedUrl)
  assert.equal(scheduler.take('c', false, posts[2].embedUrl).node, nodes[0])
  scheduler.clear()
})

test('rapid pending video handoffs replenish the next two slots without starting a full queue', async t => {
  const { posts, nodes, posters, view, scheduler, input, player } = await schedulerFixture(t)
  const window = view(posts)
  window.travel = { ...window.travel, rapid: true, intent: 'posts' }
  const pending = { ...input, window, player: undefined, decoded: false }
  scheduler.sync(pending)
  assert.deepEqual(posters, ['c.png'])
  assert.deepEqual(nodes.map(node => node.preload), ['metadata', 'metadata'])
  scheduler.sync({ ...pending, dragging: true, swipe: posts[2] })
  assert.deepEqual(nodes.map(node => node.preload), ['auto', 'metadata'])
  assert.equal(scheduler.take('c', false, posts[2].embedUrl).node, nodes[0])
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

test('measurement trends preserve zero, skip pending frames and distinguish interruptions', async () => {
  const { frameStats } = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  const { attention, resultLabel } = await server.ssrLoadModule('/src/utils/viewer/diagnostics.ts')
  const waiting = { kind: 'image', prepared: false, longFrames: 0, spinner: false, stalls: 0 }
  const failed = { ...waiting, outcome: 'failed' }
  const times = [18, 0, 246, 14, 25]
  const frames = times.map(frame => ({ ...waiting, frame }))
  assert.deepEqual(frameStats([...frames, waiting, failed]), { times, median: 18, p90: 246 })
  assert.deepEqual(frameStats([waiting, failed]), { times: [], median: undefined, p90: undefined })
  assert.equal(resultLabel(waiting, true), '等待中')
  assert.equal(resultLabel(waiting, false), '已中断')
  assert.equal(resultLabel(frames[1], true), '0 ms')
  assert.equal(resultLabel(failed, false), '失败')
  assert.equal(attention(waiting), '')
  for (const patch of [failed, { stalls: 1 }, { spinner: true }, { longFrames: 1 }, { dropped: 1 }, { failure: 'network' }]) {
    assert.ok(attention({ ...waiting, ...patch }))
  }
})

test('sound readiness, fallback reasons and corrections survive a copied video report', async () => {
  const { diagnosticsReport } = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  const base = { kind: 'direct', prepared: true, spinner: false, longFrames: 0, worstFrame: 0, stalls: 0 }
  const report = diagnosticsReport([
    { ...base, sound: { ready: 450, changes: 3, fallback: { 未备好: 1 }, jumps: 0 } },
    { ...base, sound: { changes: 2, fallback: { 超限: 2 }, jumps: 1 } }
  ], 'Safari')
  assert.match(report, /声音已备 1\/2.*降级 3\/5（未备好 1 超限 2）.*硬跳 1/)
  assert.match(report, /声音 450 降级 1\/3（未备好 1） 硬跳 0/)
  assert.match(report, /声音未备 降级 2\/2（超限 2） 硬跳 1/)
})

for (const sound of [false, true]) test('video predictions run at full depth with ample buffer, sound=' + sound, async t => {
  const { nodes, posts, view, scheduler, input, player } = await schedulerFixture(t)
  const demand = { ...input, window: view(posts), sound }
  let download, track
  if (sound) {
    const { createSoundtrack } = await server.ssrLoadModule('/src/utils/viewer/soundtrack.ts')
    const { createRateSwitch } = await server.ssrLoadModule('/src/utils/viewer/playbackRate.ts')
    Object.assign(player, { src: posts[1].embedUrl, audioTracks: [{ enabled: true }] })
    setGlobal(t, 'fetch', (_, { signal }) => {
      download = signal
      return new Promise(() => {})
    })
    const audio = { activate() {}, context: new EventTarget(), load: async () => {} }
    track = createSoundtrack(player, audio, createRateSwitch(), scheduler.nextVideo)
  }
  scheduler.sync(demand)
  Object.assign(scheduler.nextVideo(), { readyState: 4, buffered: { length: 0 } })
  t.mock.timers.tick(100)
  assert.equal(!!download, sound)
  const [near, far, reserve] = nodes
  assert.deepEqual(nodes.map(node => node.src), posts.slice(2).map(post => post.embedUrl))
  assert.deepEqual(nodes.map(node => node.preload), ['auto', 'metadata', 'metadata'])
  assert.equal(scheduler.nextVideo(), near)
  Object.assign(near, { readyState: 3, currentTime: 0, duration: 10, playbackRate: 1,
    buffered: { length: 1, start: () => 0, end: () => 6 } })
  near.dispatchEvent(new Event('progress'))
  assert.equal(far.preload, 'auto')
  assert.equal(reserve.preload, 'metadata')
  if (sound) {
    assert.equal(download.aborted, false)
    track.dispose(false)
    assert.equal(download.aborted, true)
  }
  assert.equal(scheduler.take('c', true, posts[2].embedUrl).node, near)

  const next = view(posts.slice(1))
  next.travel = { ...next.travel, rapid: true, intent: 'posts' }
  scheduler.sync({ ...demand, window: next })
  assert.equal(scheduler.nextVideo(), far)
  assert.equal(scheduler.take('d', false, posts[3].embedUrl).node, far)
  scheduler.sync({ ...demand, window: view(posts.slice(2)) })
  assert.equal(scheduler.nextVideo(), reserve)
  assert.deepEqual(nodes.map(node => node.loads), [1, 1, 1])
  player.dispatchEvent(new Event('waiting'))
  assert.equal(scheduler.nextVideo(), undefined)
  scheduler.clear()
})

test('a stale prediction with the same post id cannot be promoted after the signed URL changes', async t => {
  const { nodes, posts, scheduler, input } = await schedulerFixture(t)
  const item = posts[2]
  const src = item.embedUrl
  scheduler.sync(input)
  assert.equal(nodes[0].src, src)
  assert.equal(scheduler.take(item.id, false, src + '?v=2'), undefined)
  assert.equal(scheduler.take(item.id, false, null), undefined)
  assert.equal(scheduler.take(item.id, true, src), undefined)
  nodes[0].readyState = 1
  const transfer = scheduler.take(item.id, true, src)
  assert.equal(transfer.node, nodes[0])
  nodes[0].readyState = 4
  assert.equal(transfer.readyStateAtTake, 1)
  assert.equal(transfer.prepared, false)
  assert.equal(transfer.src, src)
  assert.equal(scheduler.take(item.id, false, src), undefined)
  scheduler.clear()
  assert.equal(nodes[0].loads, 1)
  assert.equal(nodes[0].src, src)
})

test('a transfer with current data remains counted as prepared if the buffer drains later', async t => {
  const { nodes, posts, scheduler, input } = await schedulerFixture(t)
  scheduler.sync(input)
  nodes[0].readyState = 2
  const transfer = scheduler.take(posts[2].id, true, posts[2].embedUrl)
  nodes[0].readyState = 0
  assert.equal(transfer.readyStateAtTake, 2)
  assert.equal(transfer.prepared, true)
  scheduler.clear()
})

test('a late scheduler sees pre-decode waiting and only a fresh buffered advance frees downloads', async t => {
  const { observeMedia } = await server.ssrLoadModule('/src/utils/viewer/playback.ts')
  const { scheduler, input, player, nodes } = await schedulerFixture(t)
  const source = new AbortController()
  const playback = observeMedia(player, source.signal)
  const emit = event => player.dispatchEvent(new Event(event))
  player.readyState = 2
  emit('waiting')
  const since = playback.since
  assert.equal(typeof since, 'number')
  playback.frame(2)
  emit('waiting')
  assert.equal(playback.since, since)
  player.readyState = 4
  scheduler.sync({ ...input, playback })
  assert.equal(nodes.length, 0)
  emit('timeupdate')
  assert.equal(nodes.length, 0)
  const ranges = player.buffered
  player.buffered = { length: 0 }
  player.currentTime++
  emit('timeupdate')
  assert.equal(playback.since, undefined)
  assert.equal(playback.running, true)
  assert.equal(nodes.length, 0)
  player.buffered = ranges
  emit('progress')
  emit('timeupdate')
  assert.equal(nodes.length, 0)
  player.currentTime += 0.1
  emit('timeupdate')
  assert.equal(nodes.length, 1)
  const first = nodes[0]
  source.abort()
  emit('waiting')
  assert.equal(first.src, input.window.ahead.embedUrl)
  scheduler.clear()
  assert.equal(first.src, '')
})

test('waiting ends on continuous media frames but not on a seek, a loop or a solitary frame', async t => {
  const { observeMedia } = await server.ssrLoadModule('/src/utils/viewer/playback.ts')
  const { player } = await schedulerFixture(t)
  const source = new AbortController()
  const media = observeMedia(player, source.signal)
  const emit = event => player.dispatchEvent(new Event(event))
  emit('waiting')
  media.frame(4)
  assert.equal(media.blocked, true)
  media.frame(0)
  assert.equal(media.blocked, true)
  player.seeking = true
  emit('seeking')
  player.seeking = false
  player.currentTime = 8
  emit('timeupdate')
  media.frame(8)
  emit('seeked')
  media.frame(8)
  assert.equal(media.blocked, true)
  media.frame(8.05)
  assert.equal(media.blocked, false)
  source.abort()
})

test('a single delayed loading cue starts at 220 ms and a new gesture gets its own interval', async t => {
  const { delayFeedback } = await server.ssrLoadModule('/src/utils/viewer/playback.ts')
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let hints = 0
  const begin = () => delayFeedback(() => hints++)
  const stop = begin()
  t.mock.timers.tick(219)
  assert.equal(hints, 0)
  stop()
  begin()
  t.mock.timers.tick(219)
  assert.equal(hints, 0)
  t.mock.timers.tick(1)
  assert.equal(hints, 1)
  t.mock.timers.tick(1000)
  assert.equal(hints, 1)
})

for (const ready of [0, 4]) test('three fully buffered loop wraps preserve every prediction, neighbour readyState=' + ready, async t => {
  const { posts, nodes, view, scheduler, input, player } = await schedulerFixture(t)
  const { mediaWindow } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const tail = { id: 'f', postName: 'f', embedUrl: 'https://images.example/f.mp4' }
  const window = mediaWindow(view([...posts, tail]).catalog, 1, new Map(), { posts: 1, images: 1, intent: 'posts', rapid: true })
  Object.assign(player, { duration: 2, readyState: 4, loop: true, paused: false })
  player.buffered.end = () => 2
  scheduler.sync({ ...input, window })
  const files = nodes.map(node => node.src)
  assert.equal(files.length, 4)
  nodes[0].readyState = ready
  const emit = name => player.dispatchEvent(new Event(name))
  for (let i = 0; i < 3; i++) {
    player.currentTime = 1.98
    emit('timeupdate')
    player.seeking = true
    emit('seeking')
    player.seeking = false
    player.currentTime = 0
    emit('timeupdate')
    emit('seeked')
  }
  assert.equal(nodes.length, 4)
  assert.deepEqual(nodes.map(node => node.src), files)
  assert.deepEqual(nodes.map(node => node.loads), [1, 1, 1, 1])
  assert.equal(scheduler.nextVideo(), nodes[0])
  // Chromium briefly goes back to metadata and reports waiting on a
  // completely local loop. No new byte range is needed.
  player.seeking = true
  player.readyState = 1
  emit('seeking')
  emit('waiting')
  player.seeking = false
  player.readyState = 4
  emit('seeked')
  emit('playing')
  assert.deepEqual(nodes.map(node => node.src), files)
  player.seeking = true
  emit('seeking')
  emit('progress')
  assert.deepEqual(nodes.map(node => node.src), files)
  player.seeking = false
  player.currentTime = 1
  player.buffered.end = () => 0.5
  emit('seeked')
  assert.ok(nodes.slice(1).every(node => !node.src), 'an actual gap after the seek must still preempt distant predictions')
  scheduler.clear()
})

test('waiting during a seek blocks work until new progress in the new range', async t => {
  const { player, input, scheduler, nodes } = await schedulerFixture(t)
  const emit = name => player.dispatchEvent(new Event(name))
  scheduler.sync(input)
  assert.equal(nodes.length, 1)
  player.seeking = true
  player.readyState = 2
  emit('seeking')
  emit('waiting')
  assert.equal(nodes[0].src, '')
  player.seeking = false
  player.readyState = 4
  player.currentTime = 2
  emit('timeupdate')
  emit('seeked')
  emit('timeupdate')
  assert.equal(scheduler.nextVideo(), undefined)
  player.currentTime = 2.02
  emit('timeupdate')
  assert.equal(scheduler.nextVideo(), nodes[1])
  scheduler.clear()
})

test('continuous frames with unknown ranges wake the output and the download queue just once each', async t => {
  const { observeMedia } = await server.ssrLoadModule('/src/utils/viewer/playback.ts')
  const { watchPlayback } = await server.ssrLoadModule('/src/utils/viewer/clipQueue.ts')
  const { player } = await schedulerFixture(t)
  const controller = new AbortController()
  const media = observeMedia(player, controller.signal)
  const levels = []
  const stop = watchPlayback(player, level => levels.push(level), media)
  const buffer = player.buffered
  player.buffered = { length: 0 }
  player.dispatchEvent(new Event('waiting'))
  for (let i = 0; i < 120; i++) media.frame(i / 30)
  assert.equal(media.running, true)
  assert.equal(media.blocked, true)
  assert.equal(levels.length, 3)
  assert.deepEqual(levels, ['healthy', 'blocked', 'blocked'])
  player.buffered = buffer
  media.frame(119 / 30)
  assert.equal(levels.length, 3)
  media.frame(4)
  media.frame(4.1)
  assert.equal(media.blocked, false)
  assert.deepEqual(levels, ['healthy', 'blocked', 'blocked', 'healthy'])
  stop()
  controller.abort()
})

// WebKit can fire seeked after loadeddata. Chromium can finish the seek
// first. Both may still owe the playing event for an earlier startup wait.
async function restoringQueue(t, order, seeded = true) {
  const { posts, nodes, view, scheduler, input } = await schedulerFixture(t)
  const { observeMedia } = await server.ssrLoadModule('/src/utils/viewer/playback.ts')
  const window = view(posts)
  if (seeded) {
    scheduler.sync({ ...input, window, sound: true })
    t.mock.timers.tick(100)
    scheduler.sync({ ...input, window, player: undefined, decoded: false, sound: true })
    assert.deepEqual(nodes.map(node => node.src), posts.slice(2).map(post => post.embedUrl))
  }

  const player = Object.assign(new EventTarget(), {
    loop: true, duration: 14, currentTime: 5, playbackRate: 1.5, readyState: 0, paused: false, seeking: false,
    buffered: { length: 0, start: () => 0, end: () => 14 }
  })
  const emit = type => player.dispatchEvent(new Event(type))
  const owner = new AbortController()
  t.after(() => { owner.abort(); scheduler.clear() })
  const playback = observeMedia(player, owner.signal)
  if (order !== 'seeking only') emit('waiting')
  player.seeking = true
  emit('seeking')
  player.readyState = 4
  player.buffered.length = 1
  const settle = () => { player.seeking = false; emit('seeked') }
  if (order === 'before') settle()
  emit('loadeddata')
  const restored = { ...input, window, player, playback, sound: true }
  scheduler.sync(restored)
  return { posts, nodes, view, scheduler, player, emit, settle, restored }
}

for (const order of ['before', 'after']) test('cached restoration keeps existing predictions when seeked fires ' + order + ' data', async t => {
  const { posts, nodes, view, scheduler, player, emit, settle, restored } = await restoringQueue(t, order)
  const { mediaWindow } = await server.ssrLoadModule('/src/utils/viewer/window.ts')
  const tail = { id: 'f', postName: 'f', embedUrl: 'https://images.example/f.mp4' }
  const window = mediaWindow(view([...posts, tail]).catalog, 1, new Map(), { posts: 1, images: 1, intent: 'posts', rapid: true })
  if (order === 'after') settle()
  scheduler.sync({ ...restored, window })
  emit('progress')
  emit('timeupdate')
  t.mock.timers.tick(500)
  assert.deepEqual(nodes.map(node => node.src), posts.slice(2).map(post => post.embedUrl))
  assert.deepEqual(nodes.map(node => node.loads), [1, 1, 1])
  if (order === 'before') emit('playing')
  else {
    player.currentTime += 0.1
    emit('timeupdate')
  }
  assert.deepEqual(nodes.map(node => node.src), [...posts.slice(2), tail].map(post => post.embedUrl))
})

for (const pressure of ['waiting', 'incomplete', 'less data']) test('a cached restoration yields to ' + pressure, async t => {
  const { nodes, player, emit, scheduler } = await restoringQueue(t, 'before')
  assert.equal(scheduler.nextVideo(), nodes[0])
  if (pressure === 'incomplete') player.buffered.end = () => 5.1
  if (pressure === 'less data') player.readyState = 2
  emit(pressure === 'waiting' ? 'waiting' : 'progress')
  assert.deepEqual(nodes.map(node => node.src), ['', '', ''])
  player.buffered.end = () => 14
  player.readyState = 4
  emit('progress')
  emit('timeupdate')
  t.mock.timers.tick(500)
  assert.equal(scheduler.nextVideo(), undefined)
  emit('playing')
  assert.equal(scheduler.nextVideo(), nodes[3])
})

test('a local seek at attachment preserves a prediction through a cancelled reverse drag', async t => {
  const { nodes, posts, scheduler, restored, settle, emit } = await restoringQueue(t, 'seeking only')
  // No prior pressure. A fully local loop seek may itself report waiting.
  emit('waiting')
  assert.equal(scheduler.nextVideo(), nodes[0])
  scheduler.sync({ ...restored, dragging: true, swipe: posts[0] })
  assert.equal(scheduler.nextVideo().src, posts[0].embedUrl)
  scheduler.sync({ ...restored, dragging: true })
  scheduler.sync(restored)
  assert.equal(scheduler.nextVideo(), nodes[0])
  settle()
  assert.equal(scheduler.take('c', false, posts[2].embedUrl).node, nodes[0])
})

test('holding a cached handoff neither promotes metadata nor lets an old retry run', async t => {
  const { posts, nodes } = await schedulerFixture(t)
  const { createClipQueue } = await server.ssrLoadModule('/src/utils/viewer/clipQueue.ts')
  const queue = createClipQueue(() => {}, () => {})
  queue.sync(posts[2], undefined, 'limited')
  queue.sync(posts[2], posts[3], 'hold')
  t.mock.timers.tick(1000)
  assert.deepEqual(nodes.map(node => node.preload), ['metadata'])
  queue.sync(posts[2], undefined, 'healthy')
  nodes[0].dispatchEvent(new Event('error'))
  t.mock.timers.tick(349)
  queue.sync(posts[2], posts[3], 'hold')
  t.mock.timers.tick(1000)
  assert.deepEqual(nodes.map(node => node.loads), [1])
  queue.clear()
})

test('a held startup cannot fill an empty queue or schedule work after close', async t => {
  const { nodes, scheduler, emit } = await restoringQueue(t, 'before', false)
  emit('progress')
  t.mock.timers.tick(500)
  assert.equal(nodes.length, 0)
  scheduler.clear()
  emit('playing')
  t.mock.timers.tick(500)
  assert.equal(nodes.length, 0)
})
