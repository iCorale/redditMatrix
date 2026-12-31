import { png } from './support/png.mjs'
import assert from 'node:assert/strict'
import { setImmediate as flush, setTimeout as delay } from 'node:timers/promises'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, photos, viewport, grid
before(async () => {
  server = await createModuleServer()
  photos = await server.ssrLoadModule('/src/utils/photo/photos.ts')
  viewport = await server.ssrLoadModule('/src/utils/photo/viewport.ts')
  grid = await server.ssrLoadModule('/src/utils/photo/grid.ts')
})
after(() => server?.close())

function nextPhoto(url, priority = 2) {
  let unsubscribe
  const result = new Promise(resolve => {
    unsubscribe = photos.watchPhoto(url, priority).subscribe(photo => {
      if (photo) resolve(photo)
    })
  })
  return result.finally(() => unsubscribe())
}

// The image host accepts ordinary image requests and disallows reading bytes.
function imageHost(t) {
  const requests = [], decoded = []
  const host = { online: true, canvasAvailable: true, requests, decoded }
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    requests.push(options.cache)
    throw new TypeError('Cross-origin response is unavailable')
  })
  const previousImage = globalThis.Image, previousDocument = globalThis.document
  globalThis.Image = class {
    naturalWidth = 12000
    naturalHeight = 9000
    set src(url) {
      if (!url) return // Resetting a released image does not start a decode.
      decoded.push(url)
      queueMicrotask(() => host.online ? this.onload?.() : this.onerror?.())
    }
    removeAttribute() {}
  }
  globalThis.document = {
    createElement(name) {
      assert.equal(name, 'canvas')
      return { getContext: () => host.canvasAvailable ? { drawImage() {} } : null }
    },
  }
  t.after(() => {
    if (previousImage === undefined) delete globalThis.Image
    else globalThis.Image = previousImage
    if (previousDocument === undefined) delete globalThis.document
    else globalThis.document = previousDocument
  })
  return host
}

test('a large displayable original with no readable bytes serves the card and lightbox', async t => {
  const host = imageHost(t)
  const url = 'https://images.example/landscape.jpg'
  const [card, lightbox] = await Promise.all([nextPhoto(url), nextPhoto(url)])
  assert.equal(card, lightbox)
  assert.equal(card.kind, 'browser')
  assert.equal(card.src, url)
  assert.deepEqual([card.width, card.height], [12000, 9000])
  assert.ok(card.overview.width * card.overview.height <= grid.GRID_PIXELS)
  assert.ok(Math.max(card.overview.width, card.overview.height) <= grid.GRID_LONG_EDGE)
  assert.deepEqual(host.decoded, [url])
})

test('one explicit retry requests the same original again after a failure', async t => {
  const host = imageHost(t)
  const url = 'https://images.example/retry.jpg?signature=keep'
  host.online = false
  assert.equal((await nextPhoto(url)).kind, 'error')
  host.online = true
  photos.retryPhoto(url)
  assert.equal((await nextPhoto(url)).kind, 'browser')
  assert.deepEqual(host.requests, ['default', 'reload'])
  assert.deepEqual(host.decoded, [url, url])
})

test('three in-budget originals download together', async t => {
  let started = 0
  let openGate = () => {}
  const gate = new Promise(resolve => { openGate = resolve })
  t.after(() => openGate())
  const jpeg = Uint8Array.from([
    0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9
  ])
  t.mock.method(globalThis, 'fetch', async () => {
    started++
    await gate
    return new Response(jpeg, { headers: { 'Content-Type': 'image/jpeg' } })
  })
  const pending = Promise.all([
    nextPhoto('https://images.example/parallel-a.jpg'),
    nextPhoto('https://images.example/parallel-b.jpg'),
    nextPhoto('https://images.example/parallel-c.jpg')
  ])
  await Promise.resolve()
  assert.equal(started, 3)
  openGate()
  const loaded = await pending
  for (const photo of loaded) {
    assert.equal(photo.kind, 'native')
    assert.equal(String(photo.src).startsWith('blob:'), true)
  }
  photos.clearIdlePhotos()
})

test('a refused canvas allocation leaves the original available as an inline image', async t => {
  const host = imageHost(t)
  host.canvasAvailable = false
  const url = 'https://images.example/canvas-limit.jpg'
  assert.deepEqual(await nextPhoto(url), { kind: 'native', src: url })
})

test('clearing idle photos releases the overview and preserves an active lightbox', async t => {
  imageHost(t)
  const open = 'https://images.example/open.jpg'
  const idle = 'https://images.example/idle.jpg'
  const unsubscribe = photos.watchPhoto(open, 2).subscribe(() => {})
  const [view, oldCard] = await Promise.all([nextPhoto(open), nextPhoto(idle)])
  photos.clearIdlePhotos()
  assert.equal(oldCard.overview.width, 0)
  assert.ok(view.overview.width > 0)
  assert.equal(await nextPhoto(open), view)
  assert.notEqual(await nextPhoto(idle), oldCard)
  unsubscribe()
  photos.clearIdlePhotos()
  assert.equal(view.overview.height, 0)
})

test('a progressive JPEG releases the overview URL and can open offline from its compressed bytes', async t => {
  const host = imageHost(t)
  const url = 'https://images.example/progressive.jpg'
  // SOF2 prefix of a 12000 × 9000 grayscale JPEG. The image host mocks native decoding.
  const header = Uint8Array.from([255, 216, 255, 194, 0, 11, 8, 35, 40, 46, 224, 1, 1, 17, 0, 255, 217])
  const fetches = []
  globalThis.fetch.mock.mockImplementation(async src => {
    fetches.push(src)
    return new Response(header, { headers: { 'Content-Type': 'image/jpeg' } })
  })
  const revoke = t.mock.method(URL, 'revokeObjectURL')
  const unsubscribe = photos.watchPhoto(url, 2).subscribe(() => {})
  t.after(unsubscribe)
  const photo = await nextPhoto(url)
  assert.equal(photo.kind, 'browser')
  assert.deepEqual(fetches, [url])
  assert.deepEqual(revoke.mock.calls[0].arguments, [host.decoded[0]])
  host.online = false
  const OriginalImage = globalThis.Image
  globalThis.Image = class extends OriginalImage {
    set src(value) { host.online = value.startsWith('blob:'); super.src = value }
  }
  const source = new AbortController()
  await photos.loadDetailImage(photo, source.signal)
  const detail = host.decoded.at(-1)
  assert.equal(host.decoded.length, 2)
  assert.ok(host.decoded.every(value => value.startsWith('blob:')))
  assert.notEqual(detail, host.decoded[0])
  assert.equal(revoke.mock.callCount(), 1)
  source.abort()
  assert.deepEqual(revoke.mock.calls.at(-1).arguments, [detail])
})

test('a card keeps a screen-sized sample of a large original', () => {
  assert.equal(grid.fitsOnCard(16, 16), true)
  assert.equal(grid.fitsOnCard(4000, 3000), false)
  assert.equal(grid.overviewDenominator(4000, 3000), 2)
  assert.equal(grid.overviewDenominator(6000, 4000), 4)
  assert.equal(grid.overviewDenominator(12000, 9000), 8)
})

test('only a contained crop of the same original pixels can skip decoding', () => {
  const old = { x: 10, y: 20, width: 8, height: 6, outputWidth: 8, outputHeight: 6, denominator: 1 }
  const next = { x: 12, y: 21, width: 6, height: 5, outputWidth: 6, outputHeight: 5, denominator: 1 }
  assert.ok(viewport.containsCrop(old, next))
  for (const change of [{ x: 9 }, { x: 13 }, { y: 19 }, { y: 22 }, { x: 11.5 }, { denominator: 2 }, { outputWidth: 5 }])
    assert.equal(viewport.containsCrop(old, { ...next, ...change }), false)
  for (const change of [{ y: 20.5 }, { denominator: 2 }, { outputHeight: 5 }])
    assert.equal(viewport.containsCrop({ ...old, ...change }, next), false)
})

function mockCrop(t, snapshot) {
  const previous = globalThis.createImageBitmap
  globalThis.createImageBitmap = snapshot
  t.after(() => {
    if (previous === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previous
  })
  const old = { x: 10, y: 20, width: 8, height: 6, outputWidth: 8, outputHeight: 6, denominator: 1 }
  const next = { x: 12, y: 21, width: 6, height: 5, outputWidth: 6, outputHeight: 5, denominator: 1 }
  return { old, next, canvas: { width: old.width, height: old.height } }
}

test('a cancelled crop closes its snapshot without resizing the old canvas or reading the file', async t => {
  const copy = Promise.withResolvers()
  let args, closed = 0
  const { old, next, canvas } = mockCrop(t, (...values) => { args = values; return copy.promise })
  const read = t.mock.method(globalThis, 'fetch', () => { throw Error('unexpected request') })
  const controller = new AbortController()
  const work = photos.paintRegion({ format: 'png', original: 'https://images.example/trim.png' },
    next, canvas, controller.signal, undefined, undefined, old)
  controller.abort()
  copy.resolve({ width: 6, height: 5, close() { closed++ } })
  await assert.rejects(work, { name: 'AbortError' })
  assert.deepEqual(args, [canvas, 2, 1, 6, 5])
  assert.equal(closed, 1)
  assert.equal(read.mock.callCount(), 0)
  assert.deepEqual(canvas, { width: 8, height: 6 })
})

test('an interrupted redraw after a failed snapshot cannot reuse the cleared pixels', async t => {
  let closed = 0, decodes = 0
  const { old, next, canvas } = mockCrop(t, async () => ({ width: 6, height: 5, close() { closed++ } }))
  canvas.getContext = () => ({ drawImage() { throw Error('draw failed') } })
  t.mock.method(globalThis, 'fetch', async () => new Response(TINY_JPEG))
  const photo = { format: 'jpg', orientation: 1, original: 'https://images.example/redraw.jpg' }
  const jpeg = {
    exposed() { assert.fail('a cleared canvas has no overlap') },
    draw() { decodes++; throw new DOMException('interrupted', 'AbortError') }
  }
  // An interruption leaves the last completed coordinates on the surface.
  for (const region of [next, { ...old, x: old.x + 1 }]) {
    const work = photos.paintRegion(photo, region, canvas, new AbortController().signal, jpeg, undefined, old)
    await assert.rejects(work, { name: 'AbortError' })
  }
  assert.equal(closed, 1)
  assert.equal(decodes, 2)
})

test('overlap strips cover every newly exposed pixel exactly once in either direction', () => {
  const from = { x: 100, y: 200, width: 17, height: 13, outputWidth: 17, outputHeight: 13, denominator: 1 }
  for (const dx of [-16, -3, 0, 5, 16]) for (const dy of [-12, -4, 0, 1, 12]) {
    if (!dx && !dy) continue
    const next = { ...from, x: from.x + dx, y: from.y + dy }
    const strips = viewport.exposed(from, next)
    assert.equal(viewport.patchBytes({ ...next, strips }), 4 * (17 * 13 - (17 - Math.abs(dx)) * (13 - Math.abs(dy))))
    for (let y = 0; y < 13; y++) for (let x = 0; x < 17; x++) {
      const inside = x + dx >= 0 && x + dx < 17 && y + dy >= 0 && y + dy < 13
      const copies = strips.filter(s => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height)
      assert.equal(copies.length, inside ? 0 : 1)
    }
  }
  for (const change of [{ x: 117 }, { y: 187 }, { x: 101.5 }, { denominator: 2 }, { outputHeight: 12 }, { width: 18 }])
    assert.equal(viewport.exposed(from, { ...from, x: 101, ...change }), undefined)
})

test('a large portrait fills a 3x display without lowering the JPEG sampling level', () => {
  const view = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 }
  const image = { left: -293, top: -228, right: 682, bottom: 1072, width: 975, height: 1300 }
  const region = viewport.viewportRegion(9000, 12000, image, view, 3, 0)
  assert.equal(region.denominator, 2)
  assert.deepEqual([region.outputWidth, region.outputHeight], [1170, 2532])
  assert.ok(region.width * region.height > viewport.MAX_PATCH_PIXELS)
  assert.equal(image.left + region.x * image.width / 4500, 0)
  assert.ok(region.outputWidth * region.outputHeight <= viewport.MAX_PATCH_PIXELS)
  const padded = viewport.viewportRegion(9000, 12000, image, view, 3, 64)
  assert.equal(padded.denominator, region.denominator)
  assert.equal(image.left + padded.x * image.width / 4500, -32)
  assert.deepEqual([padded.outputWidth, padded.outputHeight], [1362, 2724])
  assert.ok(padded.outputWidth > region.outputWidth && padded.outputHeight > region.outputHeight)
  assert.ok(padded.outputWidth * padded.outputHeight <= viewport.MAX_PATCH_PIXELS)
})

const TINY_JPEG = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00, 0xff, 0xd9
])

test('cycling through 500 originals bounds idle URLs without evicting the open photo', async t => {
  photos.clearIdlePhotos()
  t.mock.method(globalThis, 'fetch', async () => new Response(TINY_JPEG))
  const created = t.mock.method(URL, 'createObjectURL')
  const revoked = t.mock.method(URL, 'revokeObjectURL')
  const url = 'https://images.example/pinned.jpg'
  const stop = photos.watchPhoto(url, 4).subscribe(() => {})
  t.after(() => {
    stop()
    photos.clearIdlePhotos()
  })
  const open = await nextPhoto(url)
  assert.equal(open.kind, 'native')
  for (let i = 0; i < 500; i++) {
    const photo = await nextPhoto('https://images.example/frame-' + i + '.jpg')
    assert.equal(photo.kind, 'native')
    // One active viewer plus the 48-entry idle cache, after unsubscribe has settled.
    assert.ok(created.mock.callCount() - revoked.mock.callCount() <= 49, 'frame ' + i)
  }
  assert.equal(created.mock.callCount(), 501)
  photos.clearIdlePhotos()
  assert.equal(revoked.mock.callCount(), 500)
  assert.ok(!revoked.mock.calls.some(call => call.arguments[0] === open.src))
  assert.equal((await nextPhoto(url)).src, open.src)
  stop()
  photos.clearIdlePhotos()
  assert.deepEqual(
    revoked.mock.calls.map(call => call.arguments[0]).sort(),
    created.mock.calls.map(call => call.result).sort()
  )
})

test('a primed original is not downloaded again when its card asks for it', async t => {
  let started = 0
  let release = () => {}
  const gate = new Promise(resolve => { release = resolve })
  t.after(() => release())
  t.mock.method(globalThis, 'fetch', async (_url, options) => {
    started++
    await gate
    if (options?.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    return new Response(TINY_JPEG, { headers: { 'Content-Type': 'image/jpeg' } })
  })
  const url = 'https://images.example/primed-once.jpg'
  photos.primePhoto(url)
  await Promise.resolve()
  assert.equal(started, 1)
  photos.releasePrime(url)
  const pending = nextPhoto(url)
  await Promise.resolve()
  assert.equal(started, 1)
  release()
  const photo = await pending
  assert.equal(started, 1)
  assert.equal(photo.kind, 'native')
  photos.clearIdlePhotos()
})

test('a failed prefetch can be attempted again after leaving its window', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    throw new TypeError('offline')
  })
  const sync = photos.createPrimeWindow()
  const a = 'https://images.example/first.jpg', b = 'https://images.example/second.jpg'
  for (const window of [[a], [b, a], [a, b], [b], [a, b], []]) {
    sync(window)
    await flush()
  }
  assert.deepEqual(requests, [a, b, a])
})

test('batching puts visible photos first and resumes the nearest prefetch as soon as a slot opens', async t => {
  const inFlight = new Set()
  const resolvers = new Map()
  const stops = []
  const near = 'https://images.example/ahead-near.jpg'
  const mid = 'https://images.example/ahead-mid.jpg'
  const far = 'https://images.example/ahead-far.jpg'
  const visible = [
    'https://images.example/visible-a.jpg',
    'https://images.example/visible-b.jpg',
    'https://images.example/visible-c.jpg',
  ]
  t.mock.method(globalThis, 'fetch', (url, options) => {
    const key = String(url)
    inFlight.add(key)
    return new Promise((resolve, reject) => {
      const abort = () => {
        inFlight.delete(key)
        reject(new DOMException('Aborted', 'AbortError'))
      }
      if (options?.signal?.aborted) abort()
      else options?.signal?.addEventListener('abort', abort, { once: true })
      resolvers.set(key, () => {
        inFlight.delete(key)
        resolve(new Response(TINY_JPEG, { headers: { 'Content-Type': 'image/jpeg' } }))
      })
    })
  })
  t.after(async () => {
    for (const stop of stops) stop()
    for (const url of [near, mid, far]) photos.releasePrime(url)
    await delay(0)
    photos.clearIdlePhotos()
  })
  const sync = photos.createPrimeWindow()
  sync([far, mid, near])
  for (const url of visible) stops.push(photos.watchPhoto(url, 2).subscribe(() => {}))
  await Promise.resolve()
  assert.deepEqual([...inFlight].sort(), visible)
  sync([near, mid, far])
  resolvers.get(visible[0])()
  await delay(0)
  assert.deepEqual([...inFlight].sort(), [near, visible[1], visible[2]].sort())
  resolvers.get(near)()
  await delay(0)
  assert.deepEqual([...inFlight].sort(), [mid, visible[1], visible[2]].sort())
  // A cached file must be decodable while all three network slots are busy.
  const photo = await nextPhoto(near)
  assert.equal(photo.kind, 'native')
  assert.deepEqual([...inFlight].sort(), [mid, visible[1], visible[2]].sort())
})

test('a card takes a download slot from an off-screen prime', async t => {
  let started = 0
  const finish = []
  t.mock.method(globalThis, 'fetch', (_url, options) => {
    started++
    return new Promise((resolve, reject) => {
      const abort = () => reject(new DOMException('Aborted', 'AbortError'))
      if (options?.signal?.aborted) {
        abort()
        return
      }
      options?.signal?.addEventListener('abort', abort, { once: true })
      finish.push(() => resolve(new Response(TINY_JPEG, { headers: { 'Content-Type': 'image/jpeg' } })))
    })
  })
  t.after(() => { for (const done of finish) done() })
  photos.primePhoto('https://images.example/slot-a.jpg', 0)
  photos.primePhoto('https://images.example/slot-b.jpg', 1)
  photos.primePhoto('https://images.example/slot-c.jpg', 2)
  await Promise.resolve()
  assert.equal(started, 3)
  const pending = nextPhoto('https://images.example/slot-visible.jpg')
  for (let i = 0; i < 20 && started < 4; i++) await delay(0)
  assert.equal(started, 4)
  for (const done of finish) done()
  const photo = await pending
  assert.equal(photo.kind, 'native')
  photos.releasePrime('https://images.example/slot-a.jpg')
  photos.releasePrime('https://images.example/slot-b.jpg')
  photos.releasePrime('https://images.example/slot-c.jpg')
  photos.clearIdlePhotos()
})

test('a viewport larger than the pixel budget scales down only as far as needed', () => {
  const view = { left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900 }
  const region = viewport.viewportRegion(12000, 9000, view, view, 3, 64)
  const pixels = region.outputWidth * region.outputHeight
  assert.ok(pixels <= viewport.MAX_PATCH_PIXELS && pixels > viewport.MAX_PATCH_PIXELS * 0.99)
})

test('1:1 viewport patches cover each source pixel once and respect the worker budget', () => {
  for (const [width, height] of [[2048, 2048], [2732, 2048], [2733, 2049], [7680, 4320], [600, 9001]]) {
    const view = { left: 0, top: 0, right: width / 2, bottom: height / 2 }
    const rect = { left: -21, top: -33, right: 5979, bottom: 5967, width: 6000, height: 6000 }
    const region = viewport.viewportRegion(12000, 12000, rect, view, 2, 64)
    const tiles = viewport.viewportPatches(region)
    assert.equal(tiles.length === 1, width * height <= viewport.MAX_PATCH_PIXELS)
    assert.equal(tiles.reduce((area, t) => area + t.width * t.height, 0), width * height)
    for (const [i, tile] of tiles.entries()) {
      assert.equal(tile.denominator, 1)
      assert.equal(tile.outputWidth, tile.width)
      assert.equal(tile.outputHeight, tile.height)
      assert.ok(tile.width * tile.height <= viewport.MAX_PATCH_PIXELS)
      assert.ok(tile.x >= 42 && tile.y >= 66 && tile.x + tile.width <= 42 + width && tile.y + tile.height <= 66 + height)
      for (const prev of tiles.slice(0, i))
        assert.ok(prev.x + prev.width <= tile.x || prev.y + prev.height <= tile.y ||
          tile.x + tile.width <= prev.x || tile.y + tile.height <= prev.y)
    }
  }
})

test('a grid overview matches its column in device pixels and respects the long edge', async t => {
  const host = imageHost(t)
  const url = 'https://images.example/portrait-budget.jpg'
  const unsubscribe = photos.watchPhoto(url, 2, 1170).subscribe(() => {})
  t.after(unsubscribe)
  const photo = await nextPhoto(url)
  assert.equal(photo.kind, 'browser')
  assert.deepEqual([photo.overview.width, photo.overview.height], [1170, 877])
  assert.equal(photos.photoPixels(url), 1170 * 877)
  assert.deepEqual(grid.overviewSize(1200, 12000, 1170), { width: 204, height: 2048 })
  assert.equal(host.decoded.length, 1)
})

test('dropping the last owner aborts a pending download but a same-flush transfer keeps it', async t => {
  const signals = []
  t.mock.method(globalThis, 'fetch', (_url, { signal }) => new Promise((_resolve, reject) => {
    signals.push(signal)
    signal.addEventListener('abort', () => reject(signal.reason), { once: true })
  }))
  const url = 'https://images.example/transfer.jpg'
  const card = photos.watchPhoto(url, 2).subscribe(() => {})
  await Promise.resolve()
  card()
  const lightbox = photos.watchPhoto(url, 4).subscribe(() => {})
  await Promise.resolve()
  assert.equal(signals.length, 1)
  assert.equal(signals[0].aborted, false)
  lightbox()
  await Promise.resolve()
  assert.equal(signals[0].aborted, true)
})

test('the progressive decode closes its temporary bitmap and keeps just the scaled canvas', async t => {
  const host = imageHost(t)
  const header = Uint8Array.from([255, 216, 255, 194, 0, 11, 8, 35, 40, 46, 224, 1, 1, 17, 0, 255, 217])
  globalThis.fetch.mock.mockImplementation(async () => new Response(header))
  const previous = globalThis.createImageBitmap
  let closed = 0
  globalThis.createImageBitmap = async (_file, options) => ({
    width: options.resizeWidth, height: options.resizeHeight, close() { closed++ }
  })
  t.after(() => {
    if (previous === undefined) delete globalThis.createImageBitmap
    else globalThis.createImageBitmap = previous
    photos.clearIdlePhotos()
  })
  const url = 'https://images.example/resized.jpg'
  const stop = photos.watchPhoto(url, 2, 1200).subscribe(() => {})
  const photo = await nextPhoto(url)
  stop()
  assert.equal(photo.kind, 'browser')
  assert.deepEqual([photo.overview.width, photo.overview.height], [1200, 900])
  assert.deepEqual([photo.width, photo.height], [12000, 9000])
  assert.equal(closed, 1)
  assert.deepEqual(host.decoded, [])
})

test('viewport lookup handles uneven columns and ignores cards touching the outer edges', async () => {
  const { buildLayout, cardsBetween } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const posts = [100, 250, 77, 137].map(height => ({ width: 400, height }))
  const layout = buildLayout(posts, 803, new Map())
  assert.equal(layout.height, 323)
  assert.deepEqual([...cardsBetween(layout, 100, 183)].map(c => c.index), [2, 1])
  assert.deepEqual([...cardsBetween(layout, 250, 330)].map(c => c.index), [3])
})

test('a long jump mounts two small windows, retaining focus, without the intervening cards', async () => {
  const { buildLayout, mountedCards } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const posts = Array.from({ length: 5000 }, () => ({}))
  const layout = buildLayout(posts, 803, new Map([[0, { width: 400, height: 250 }]]))
  assert.equal(layout.byIndex[2].top, 253)
  const mounted = mountedCards(layout, 0, 650, layout.byIndex[4000].top, 250)
  assert.ok(mounted.length < 50)
  assert.ok(mounted.some(card => card.index === 250))
  assert.ok(mounted.some(card => card.index === 4000))
  assert.ok(!mounted.some(card => card.index === 2000))
})

test('10,000 mixed-size cards give exact viewport results without scanning the feed', async t => {
  const { buildLayout, cardsBetween } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const sizes = [{}, { width: 20, height: 1 }, { width: 5, height: 8 }, { width: 4, height: 3 }]
  const posts = Array.from({ length: 10000 }, (_, i) => sizes[i % sizes.length])
  const learned = new Map([[0, { width: 2, height: 1 }], [9980, { width: 1, height: 2 }]])
  for (const width of [390, 900, 1800]) {
    const layout = buildLayout(posts, width, learned)
    const all = layout.columns.flat()
    assert.equal(new Set(all.map(card => card.index)).size, posts.length)
    // Count reads instead of setting a hardware-dependent millisecond threshold.
    let reads = 0, peak = 0
    const columns = layout.columns.map(column => new Proxy(column, {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads++
        return target[key]
      }
    }))
    for (let i = 0; i <= 100; i++) {
      const top = (layout.height - 800) * i / 100
      const expected = all.filter(card => card.top < top + 800 && card.bottom > top)
      reads = 0
      const visible = [...cardsBetween({ ...layout, columns }, top, top + 800)]
      assert.deepEqual(visible, expected)
      assert.ok(reads <= columns.length * 20 + expected.length * 3, 'linear scan at ' + top)
      peak = Math.max(peak, reads)
    }
    t.diagnostic(width + 'px, maximum column reads per viewport: ' + peak)
  }
})

test('the live pixel budget keeps visible and landing cards, then the nearest files', async () => {
  const { planWindow } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const item = (index, priority, distance) => ({ index, url: 'img' + index, pixels: 100, priority, distance })
  const cards = [item(4, 0.9, 100), item(1, 2, 0), item(3, 0.9, 50), item(6, 3, 600), item(5, 0, 300)]
  const small = planWindow(cards, 80)
  assert.deepEqual([...small.active.keys()], [6, 1])
  const normal = planWindow(cards, 300)
  assert.deepEqual([...normal.active.keys()], [6, 1, 3])
  assert.deepEqual(normal.primes, ['img4', 'img5'])
})

test('appending to a large grid reads only the new page and preserves earlier placements', async () => {
  const { buildLayout, reflowLayout } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  const posts = Array.from({ length: 10000 }, (_, i) => ({ width: 800, height: 50 + (i * 71) % 1300 }))
  const learned = new Map()
  const layout = buildLayout(posts, 1800, learned)
  const previous = layout.byIndex.slice()
  let reads = 0
  for (let index = 0; index < 25; index++) posts.push({ width: 800, height: 300 + index })
  const observed = new Proxy(posts, {
    get(target, key) {
      if (typeof key === 'string' && /^\d+$/.test(key)) reads++
      return target[key]
    }
  })
  reflowLayout(layout, observed, learned)
  assert.equal(reads, 25)
  assert.ok(previous.every((cell, i) => cell === layout.byIndex[i]))
  assert.deepEqual(layout, buildLayout(posts, 1800, learned))
})

test('size corrections reflow the affected suffix across uneven columns', async () => {
  const { buildLayout, reflowLayout } = await server.ssrLoadModule('/src/utils/photo/window.ts')
  for (const width of [390, 900, 1800]) {
    const posts = Array.from({ length: 125 }, () => ({}))
    const learned = new Map()
    const layout = buildLayout([], width, learned)
    reflowLayout(layout, posts, learned)
    for (const index of [124, 98, 65, 1, 0]) {
      const previous = layout.byIndex.slice(0, index)
      learned.set(index, { width: 800, height: index % 2 ? 1200 : 20 })
      reflowLayout(layout, posts, learned, index)
      assert.ok(previous.every((cell, i) => cell === layout.byIndex[i]))
      assert.deepEqual(layout, buildLayout(posts, width, learned))
    }
    posts.length = 1
    reflowLayout(layout, posts, learned)
    assert.deepEqual(layout, buildLayout(posts, width, learned))
  }
})

test('a rejected detail Blob falls back to the original URL and releases the Blob once', async t => {
  const host = imageHost(t)
  const url = 'https://images.example/detail.jpg'
  const header = Uint8Array.from([255, 216, 255, 194, 0, 11, 8, 35, 40, 46, 224, 1, 1, 17, 0, 255, 217])
  globalThis.fetch.mock.mockImplementation(async () => new Response(header))
  const stop = photos.watchPhoto(url, 4).subscribe(() => {})
  t.after(() => { stop(); photos.clearIdlePhotos() })
  const photo = await nextPhoto(url)
  assert.equal(photo.kind, 'browser')
  const revoke = t.mock.method(URL, 'revokeObjectURL')
  const OriginalImage = globalThis.Image
  globalThis.Image = class extends OriginalImage {
    set src(value) { host.online = value === url; super.src = value }
  }
  const source = new AbortController()
  await photos.loadDetailImage(photo, source.signal)
  const [blob, original] = host.decoded.slice(-2)
  assert.ok(blob.startsWith('blob:'))
  assert.equal(original, url)
  source.abort()
  assert.deepEqual(revoke.mock.calls.map(call => call.arguments[0]), [blob])
})

test('removing a window of photos queues one cleanup and preserves a transferred photo', async t => {
  photos.clearIdlePhotos()
  t.mock.method(globalThis, 'fetch', async () => new Response(TINY_JPEG))
  const urls = Array.from({ length: 64 }, (_, i) => 'https://images.example/batch-' + i + '.jpg')
  const stops = urls.map(url => photos.watchPhoto(url, 2).subscribe(() => {}))
  const originals = await Promise.all(urls.map(url => nextPhoto(url)))
  await flush()
  const queued = t.mock.method(globalThis, 'queueMicrotask')
  const revoked = t.mock.method(URL, 'revokeObjectURL')
  for (const stop of stops) stop()
  const viewer = photos.watchPhoto(urls[0], 4).subscribe(() => {})
  assert.equal(queued.mock.callCount(), 1)
  await Promise.resolve()
  assert.equal(revoked.mock.callCount(), 15)
  assert.equal((await nextPhoto(urls[0])).src, originals[0].src)
  viewer()
  photos.clearIdlePhotos()
  assert.equal(revoked.mock.callCount(), 64)
})

test('the decoder rechecks priority after a wait and never starts cancelled work', async () => {
  const { decodeQueue } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const schedule = decodeQueue(1, entry => entry.rank)
  const gate = Promise.withResolvers()
  const order = []
  const start = (entry, controller = new AbortController()) => schedule(entry, controller.signal, async () => {
    order.push(entry.name)
    if (entry.name === 'active') await gate.promise
  })
  const active = start({ name: 'active', rank: 1 })
  const first = start({ name: 'first', rank: 2 })
  const promoted = { name: 'promoted', rank: 1 }
  const second = start(promoted)
  const stop = new AbortController()
  const cancelled = start({ name: 'cancelled', rank: 5 }, stop)
  stop.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  promoted.rank = 4
  gate.resolve()
  await Promise.all([active, first, second])
  assert.deepEqual(order, ['active', 'promoted', 'first'])
})

test('idle byte pressure releases the older photo without evicting a live original', async () => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const cache = createPhotoCache(20)
  for (const url of ['live', 'older', 'newer']) {
    const entry = cache.recentEntry(url)
    entry.result = { kind: 'native', src: url }
    entry.bytes = 15
  }
  cache.entries.get('live').listeners.set(() => {}, 1)
  cache.trim()
  assert.deepEqual([...cache.entries.keys()], ['live', 'newer'])
  cache.clearIdlePhotos()
  assert.deepEqual([...cache.entries.keys()], ['live'])
})

test('a decoder that throws before returning a promise releases its queue slot', async () => {
  const { decodeQueue } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const schedule = decodeQueue(1, () => 0)
  const { signal } = new AbortController()
  await assert.rejects(schedule({}, signal, () => { throw Error('invalid input') }), /invalid input/)
  assert.equal(await schedule({}, signal, async () => 'ready'), 'ready')
})

async function blockedDecodes(t, limit) {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const { createPhotoScheduler } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const cache = createPhotoCache(1024)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    return new Response(TINY_JPEG)
  })
  const pump = createPhotoScheduler(cache, async entry => {
    await gate.promise
    return { kind: 'native', src: entry.url }
  }, limit)
  return { cache, gate, pump, requests }
}

test('slow decodes block speculative downloads but allow visible demand and resume on completion', async t => {
  const { cache, gate, pump, requests } = await blockedDecodes(t, 1)
  const slow = cache.recentEntry('https://images.example/slow.jpg')
  slow.browserOnly = true
  slow.listeners.set(() => {}, grid.PHOTO_PRIORITY.visible)
  const speculative = cache.recentEntry('https://images.example/ahead.jpg')
  speculative.wantPrime = true
  pump()
  await flush()
  assert.ok(slow.task)
  assert.deepEqual(requests, [])
  const visible = cache.recentEntry('https://images.example/demand.jpg')
  visible.listeners.set(() => {}, grid.PHOTO_PRIORITY.visible)
  pump()
  await flush()
  assert.deepEqual(requests, [visible.url])
  gate.resolve()
  await flush()
  assert.deepEqual(requests, [visible.url, speculative.url])
  assert.ok(speculative.cached)
})

test('a predicted download counts lower-priority decodes from the same batch', async t => {
  const { cache, gate, pump, requests } = await blockedDecodes(t, 2)
  const predicted = cache.recentEntry('https://images.example/predicted.jpg')
  predicted.listeners.set(() => {}, grid.PHOTO_PRIORITY.predicted)
  for (const name of ['a', 'b']) {
    const ahead = cache.recentEntry('https://images.example/' + name + '.jpg')
    ahead.cached = { file: new Blob([TINY_JPEG]) }
    ahead.listeners.set(() => {}, 0.9)
  }
  pump()
  await flush()
  assert.deepEqual(requests, [])
  gate.resolve()
  await flush()
  assert.deepEqual(requests, [predicted.url])
})

test('PNG scanlines reconstruct all five filters before cropping and preserve alpha', async () => {
  const { pngPixels } = await server.ssrLoadModule('/src/utils/photo/png.ts')
  const rawWidth = 3, rawHeight = 5
  // All five rows represent the same three grayscale values, 20/60/80.
  const file = new Blob([png(rawWidth, rawHeight, 0, Buffer.from([
    0, 20, 60, 80,
    1, 20, 40, 20,
    2, 0, 0, 0,
    3, 10, 20, 10,
    4, 0, 0, 0
  ]))])
  const region = { x: 1, y: 0, width: 2, height: 5, denominator: 1, outputWidth: 2, outputHeight: 5 }
  const image = await pngPixels({ file, rawWidth, rawHeight, region })
  assert.deepEqual([...image.pixels], Array(5).fill([60, 60, 60, 255, 80, 80, 80, 255]).flat())
  const rgba = new Blob([png(2, 1, 6, Buffer.from([0, 255, 0, 0, 255, 0, 0, 255, 0]))])
  const result = await pngPixels({ file: rgba, rawWidth: 2, rawHeight: 1, targetWidth: 1 })
  assert.deepEqual([...result.pixels], [255, 0, 0, 128])
  await assert.rejects(pngPixels({ file: file.slice(0, -18), rawWidth, rawHeight }))
  await assert.rejects(pngPixels({ file, rawWidth: 10, rawHeight }))
  await assert.rejects(pngPixels({ file, rawWidth, rawHeight, region: { ...region, outputWidth: 1000000 } }))
})

test('PNG overviews average uneven rows and columns across all four supported colour modes', async () => {
  const { pngPixels } = await server.ssrLoadModule('/src/utils/photo/png.ts')
  // 5 × 5 to 2 × 2 splits each axis into 3 and 2. Red varies by column,
  // green by row. Transparency weights the right side of each bin more.
  const expected = [
    [0, [20, 20, 20, 255, 70, 70, 70, 255, 20, 20, 20, 255, 70, 70, 70, 255]],
    [2, [20, 20, 80, 255, 70, 20, 30, 255, 20, 70, 80, 255, 70, 70, 30, 255]],
    [4, [33, 33, 33, 50, 71, 71, 71, 175, 33, 33, 33, 50, 0, 0, 0, 0]],
    [6, [33, 20, 67, 50, 71, 20, 29, 175, 33, 70, 67, 50, 0, 0, 0, 0]]
  ]
  for (const [mode, rgba] of expected) {
    const bytes = []
    for (let y = 0; y < 5; y++) {
      bytes.push(0)
      for (let x = 0; x < 5; x++) {
        bytes.push(20 * x)
        if (mode === 2 || mode === 6) bytes.push(20 * y, 100 - 20 * x)
        if (mode === 4 || mode === 6) bytes.push(x >= 3 && y >= 3 ? 0 : 50 * x)
      }
    }
    const file = new Blob([png(5, 5, mode, Buffer.from(bytes))])
    const image = await pngPixels({ file, rawWidth: 5, rawHeight: 5, targetWidth: 2 })
    assert.deepEqual([image.width, image.height], [2, 2])
    assert.deepEqual([...image.pixels], rgba, 'PNG colour type ' + mode)
  }
})

test('1:1 PNG crops expand each colour mode and clear invisible colour', async () => {
  const { pngPixels } = await server.ssrLoadModule('/src/utils/photo/png.ts')
  const region = { x: 1, y: 0, width: 2, height: 1, denominator: 1, outputWidth: 2, outputHeight: 1 }
  for (const [mode, row, expected] of [
    [0, [1, 19, 24], [19, 19, 19, 255, 24, 24, 24, 255]],
    [2, [1, 2, 3, 19, 25, 80, 24, 27, 90], [19, 25, 80, 255, 24, 27, 90, 255]],
    [4, [1, 2, 19, 0, 24, 1], [0, 0, 0, 0, 24, 24, 24, 1]],
    [6, [1, 2, 3, 4, 19, 25, 80, 0, 24, 27, 90, 127], [0, 0, 0, 0, 24, 27, 90, 127]]
  ]) {
    const file = new Blob([png(3, 1, mode, Buffer.from([0, ...row]))])
    const result = await pngPixels({ file, rawWidth: 3, rawHeight: 1, region })
    assert.deepEqual([...result.pixels], expected, 'PNG colour type ' + mode)
  }
})

test('1:1 PNG crops preserve unpremultiplied RGBA values at an offset', async () => {
  const { pngPixels } = await server.ssrLoadModule('/src/utils/photo/png.ts')
  const stride = 1 + 3 * 4
  const data = Buffer.alloc(stride * 3)
  const top = [17, 231, 81, 1, 253, 59, 7, 127]
  const bottom = [14, 224, 3, 254, 50, 19, 233, 255]
  data.set(top, stride + 1 + 4)
  data.set(bottom, 2 * stride + 1 + 4)
  const file = new Blob([png(3, 3, 6, data)])
  const region = { x: 1, y: 1, width: 2, height: 2, denominator: 1, outputWidth: 2, outputHeight: 2 }
  const result = await pngPixels({ file, rawWidth: 3, rawHeight: 3, targetWidth: 1, region })
  assert.deepEqual([...result.pixels], [...top, ...bottom])
})

test('two baseline decodes can overlap while a heavy overview runs alone and an aborted job releases its place', async () => {
  const { decodeQueue } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const schedule = decodeQueue(2, entry => entry.rank)
  const gate = Promise.withResolvers()
  const stop = new AbortController()
  const order = []
  const run = (name, slots, rank, signal = new AbortController().signal) =>
    schedule({ rank }, signal, async () => {
      order.push(name)
      if (name === 'first' || name === 'second') await gate.promise
    }, slots)
  const first = run('first', 1, 2)
  const cancelled = run('cancelled', 2, 3, stop.signal)
  const second = run('second', 1, 2)
  assert.deepEqual(order, ['first'])
  stop.abort()
  await assert.rejects(cancelled, { name: 'AbortError' })
  const heavy = run('heavy', 2, 2)
  const last = run('last', 1, 1)
  assert.deepEqual(order, ['first', 'second'])
  gate.resolve()
  await Promise.all([first, second, heavy, last])
  assert.deepEqual(order, ['first', 'second', 'heavy', 'last'])
})

test('a neighbour decodes a cached Blob before navigation and releases the extra image on abort', async t => {
  const host = imageHost(t)
  globalThis.fetch.mock.mockImplementation(async () => new Response(TINY_JPEG))
  const url = 'https://images.example/warm-native.jpg'
  const photo = await nextPhoto(url)
  assert.equal(photo.kind, 'native')
  const released = []
  globalThis.Image.prototype.decode = t.mock.fn(async () => {})
  globalThis.Image.prototype.removeAttribute = key => released.push(key)
  const controller = new AbortController()
  await photos.warmPhoto(url, controller.signal)
  assert.deepEqual(host.decoded, [photo.src])
  assert.equal(globalThis.Image.prototype.decode.mock.callCount(), 1)
  assert.deepEqual(released, [])
  controller.abort()
  assert.deepEqual(released, ['srcset'])
  assert.equal(await nextPhoto(url), photo)
  assert.equal(globalThis.fetch.mock.callCount(), 1)
})

test('cancelled and failed neighbour preloads do not pin work or poison the next viewer request', async t => {
  const host = imageHost(t)
  const url = 'https://images.example/warm-failure.jpg'
  host.online = false
  await photos.warmPhoto(url, new AbortController().signal)
  await flush()
  host.online = true
  assert.equal((await nextPhoto(url)).kind, 'browser')
  const abort = new AbortController()
  const requested = Promise.withResolvers()
  const cancelled = Promise.withResolvers()
  globalThis.fetch.mock.mockImplementation((_, options) => {
    requested.resolve()
    return new Promise((_, reject) => {
      options.signal.addEventListener('abort', () => {
        cancelled.resolve()
        reject(options.signal.reason)
      })
    })
  })
  const warming = photos.warmPhoto('https://images.example/warm-cancel.jpg', abort.signal)
  await requested.promise
  abort.abort()
  await Promise.all([warming, cancelled.promise])
})

test('huge native canvas draws wait for scroll to settle but a viewer gets immediate priority', async t => {
  const host = imageHost(t)
  let draws = 0
  globalThis.document.createElement = () => ({ getContext: () => ({ drawImage() { draws++ } }) })
  photos.noteGridMotion()
  const pending = nextPhoto('https://images.example/scrolling.jpg')
  await flush()
  assert.equal(host.decoded.length, 1)
  assert.equal(draws, 0)
  assert.equal((await pending).kind, 'browser')
  assert.equal(draws, 1)
  photos.noteGridMotion()
  const viewer = nextPhoto('https://images.example/urgent.jpg', grid.PHOTO_PRIORITY.lightbox)
  await flush()
  assert.equal(draws, 2)
  await viewer
})

test('busy album downloads run one at a time, enforce the file cap and promote a live transfer', async t => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const { createPhotoScheduler } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const cache = createPhotoCache(1024)
  const pump = createPhotoScheduler(cache, async entry => ({ kind: 'native', src: entry.url }), 2, TINY_JPEG.length - 1)
  const requests = []
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    if (requests.length === 1) await gate.promise
    return new Response(TINY_JPEG)
  })
  const a = cache.recentEntry('https://images.example/near.jpg')
  const b = cache.recentEntry('https://images.example/far.jpg')
  a.galleryOrder = 0
  b.galleryOrder = 1
  pump()
  await flush()
  assert.deepEqual(requests, [a.url])
  a.listeners.set(() => {}, grid.PHOTO_PRIORITY.lightbox)
  gate.resolve()
  await flush()
  assert.equal(a.result.kind, 'native')
  assert.deepEqual(requests, [a.url, b.url])
  assert.equal(b.cached, undefined)
  assert.equal(b.browserOnly, undefined)
  const active = cache.recentEntry(b.url)
  active.listeners.set(() => {}, grid.PHOTO_PRIORITY.lightbox)
  pump()
  await flush()
  assert.equal(active.result.kind, 'native')
  assert.deepEqual(requests, [a.url, b.url, b.url])
})

test('warmed overviews share the idle file budget without dropping active detail or display surfaces', async () => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const cache = createPhotoCache(20)
  for (const url of ['active', 'old', 'near']) {
    const entry = cache.recentEntry(url)
    entry.original = new Blob([new Uint8Array(15)])
    entry.result = { kind: 'large', src: url }
    entry.warmers = 1
    entry.listeners.set(() => {}, 1.9)
    if (url === 'active') entry.listeners.set(() => {}, 4)
  }
  cache.trim()
  assert.equal(cache.entries.get('active').original.size, 15)
  assert.equal(cache.entries.get('near').original.size, 15)
  assert.equal(cache.entries.get('old').original, undefined)
  assert.equal(cache.entries.get('old').result.src, 'old')
})

test('a warmed next photo keeps its original ahead of later speculative files within the same budget', async () => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const cache = createPhotoCache(24)
  const bytes = size => new Blob([new Uint8Array(size)])
  const next = cache.recentEntry('next')
  next.result = { kind: 'large', src: 'next' }
  next.original = bytes(10)
  next.listeners.set(() => {}, 2.9)
  next.warmers = 1
  const back = cache.recentEntry('back')
  back.result = { kind: 'large', src: 'back' }
  back.original = bytes(15)
  back.listeners.set(() => {}, 1.9)
  back.warmers = 1
  cache.recentEntry('later').cached = { file: bytes(9) }
  cache.trim()
  assert.equal(next.original?.size, 10)
  assert.equal(back.original, undefined)
  assert.equal(back.result.src, 'back')
  assert.equal(cache.entries.get('later').cached.file.size, 9)
  next.listeners.clear()
  next.warmers = 0
  cache.recentEntry('newer').cached = { file: bytes(12) }
  cache.trim()
  assert.equal(next.original, undefined)
})

test('a gallery reversal keeps overlapping transfers and cancels the old direction before another file starts', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const live = new Set(), requests = []
  t.mock.method(globalThis, 'fetch', (url, options) => new Promise((_, reject) => {
    requests.push(url)
    live.add(url)
    options.signal.addEventListener('abort', () => {
      live.delete(url)
      reject(options.signal.reason)
    })
  }))
  const [a, b, c, d, e, f] = [...'abcdef'].map(id => 'https://images.example/gallery-' + id + '.jpg')
  const { update } = photos.createGalleryWindow()
  t.after(() => update([]))
  update([a, b, c, d, e])
  t.mock.timers.tick(140)
  await flush()
  assert.deepEqual(requests, [a, b, c])
  update([b, c, d, e, f], a)
  await flush()
  assert.deepEqual([...live], [a, b, c])
  update([a], c)
  t.mock.timers.tick(140)
  await flush()
  assert.deepEqual([...live], [a, c])
  assert.deepEqual(requests, [a, b, c])
  update([])
  await flush()
  assert.equal(live.size, 0)
})

test('visible demand interrupts only the farther of two gallery files and a busy viewer defers its retry', async t => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const { createPhotoScheduler } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const cache = createPhotoCache(1024)
  const pump = createPhotoScheduler(cache, async entry => ({ kind: 'native', src: entry.url }), 2)
  const requests = [], aborted = []
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const [near, far, urgent] = ['near', 'far', 'urgent'].map(name => cache.recentEntry('https://images.example/' + name + '.jpg'))
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    requests.push(url)
    if (url === near.url) await gate.promise
    if (url === far.url && !aborted.length) await new Promise((_, reject) => {
      signal.addEventListener('abort', () => { aborted.push(url); reject(signal.reason) })
    })
    return new Response(TINY_JPEG)
  })
  near.galleryOrder = 0
  far.galleryOrder = 1
  near.galleryLimit = far.galleryLimit = 2
  pump()
  await flush()
  assert.deepEqual(requests, [near.url, far.url])
  near.galleryLimit = far.galleryLimit = 1
  urgent.listeners.set(() => {}, grid.PHOTO_PRIORITY.lightbox)
  pump()
  await flush()
  assert.deepEqual(aborted, [far.url])
  assert.deepEqual(requests, [near.url, far.url, urgent.url])
  assert.equal(urgent.result.kind, 'native')
  gate.resolve()
  await flush()
  assert.deepEqual(requests, [near.url, far.url, urgent.url, far.url])
  assert.ok(near.cached && far.cached)
})

test('viewer transfer estimates ignore tiny hits, back off on stalls and recover gradually', async () => {
  const { createTransferPace } = await server.ssrLoadModule('/src/utils/photo/pace.ts')
  const pace = createTransferPace()
  const size = 256 * 1024
  pace.record(1200, 10, 10)
  pace.record(size, 1, 11)
  assert.equal(pace.limit(11), 2)
  pace.record(size, 80, 100)
  assert.equal(pace.limit(100), 3)
  pace.record(size, 100, 200)
  assert.equal(pace.limit(200), 4)
  pace.record(size, 1500, 1700)
  assert.equal(pace.limit(1700), 1)
  pace.record(size, 100, 1800)
  assert.equal(pace.limit(1800), 2)
  pace.record(0, 50, 1850)
  assert.equal(pace.limit(1850), 1)
  assert.equal(pace.limit(18000), 2)
})

test('two vertical moves prepare distinct later photos without decoding them, then reverse immediately', async t => {
  const { galleryPreloader } = await server.ssrLoadModule('/src/utils/viewer/preload.ts')
  const { indexPosts } = await server.ssrLoadModule('/src/utils/viewer/posts.ts')
  const posts = ['a', 'b', 'c', 'd', 'e', 'f'].map(id => ({ id, postName: id, url: 'https://images.example/follow-' + id + '.jpg' }))
  const catalog = indexPosts(posts)
  const window = galleryPreloader()
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(url)
    return new Response(TINY_JPEG)
  })
  t.after(() => { window.clear(); photos.clearIdlePhotos() })
  window.sync(catalog, 2, 1, true, [posts[4], posts[4], posts[5]], 'posts')
  t.mock.timers.tick(100)
  await flush()
  assert.deepEqual(requests, [])
  window.setIdle(true)
  await flush()
  assert.deepEqual(requests, [posts[4].url, posts[5].url])
  assert.equal(photos.photoPixels(posts[4].url), undefined)
  window.sync(catalog, 2, 1, true, [posts[0]], 'posts')
  t.mock.timers.tick(100)
  await flush()
  assert.deepEqual(requests, [posts[4].url, posts[5].url, posts[0].url])
  assert.equal((await nextPhoto(posts[4].url)).kind, 'native')
  assert.equal(requests.length, 3)
})

test('a new foreground image takes just one of four active slots when the window slows', async t => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const { createPhotoScheduler } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const cache = createPhotoCache(1024)
  const pump = createPhotoScheduler(cache, async entry => ({ kind: 'native', src: entry.url }), 2)
  const files = Array.from({ length: 4 }, (_, i) => cache.recentEntry('https://images.example/four-' + i + '.jpg'))
  const aborted = []
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    if (url.includes('four-')) await Promise.race([gate.promise, new Promise((_, reject) => {
      signal.addEventListener('abort', () => { aborted.push(url); reject(signal.reason) })
    })])
    return new Response(TINY_JPEG)
  })
  files.forEach((file, index) => { file.galleryOrder = index; file.galleryLimit = 4 })
  pump()
  await flush()
  assert.ok(files.every(file => file.fileAbort))
  for (const file of files) file.galleryLimit = 1
  const current = cache.recentEntry('https://images.example/new-choice.jpg')
  current.listeners.set(() => {}, grid.PHOTO_PRIORITY.lightbox)
  pump()
  await flush()
  assert.equal(current.result.kind, 'native')
  assert.deepEqual(aborted, [files[3].url])
})

test('expanding from one to four transfers accounts for the first file’s existing reservation', async t => {
  const { createPhotoCache } = await server.ssrLoadModule('/src/utils/photo/cache.ts')
  const { createPhotoScheduler } = await server.ssrLoadModule('/src/utils/photo/scheduler.ts')
  const cache = createPhotoCache(1024)
  // The first transfer keeps 24 bytes. The other three share 48 bytes,
  // so each 17-byte JPEG exceeds its speculative allowance by one byte.
  const pump = createPhotoScheduler(cache, async entry => ({ kind: 'native', src: entry.url }), 2, 24)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  const files = Array.from({ length: 4 }, (_, i) => cache.recentEntry('https://images.example/budget-' + i + '.jpg'))
  const fetch = t.mock.method(globalThis, 'fetch', async () => {
    await gate.promise
    return new Response(TINY_JPEG)
  })
  files[0].galleryOrder = 0
  files[0].galleryLimit = 1
  pump()
  await flush()
  assert.equal(fetch.mock.callCount(), 1)
  files.forEach((file, index) => { file.galleryOrder = index; file.galleryLimit = 4 })
  pump()
  await flush()
  assert.equal(fetch.mock.callCount(), 4)
  gate.resolve()
  await flush()
  assert.equal(files[0].cached.file.size, TINY_JPEG.length)
  assert.ok(files.slice(1).every(file => !file.cached && !file.browserOnly))
  const active = cache.recentEntry(files[1].url)
  active.listeners.set(() => {}, grid.PHOTO_PRIORITY.lightbox)
  pump()
  await flush()
  assert.equal(active.result.kind, 'native')
  assert.equal(fetch.mock.callCount(), 5)
})

test('a predecoded image can be borrowed, returned on cancellation and retained after promotion', async t => {
  const host = imageHost(t)
  const { displaySurface, prepareSurface } = await server.ssrLoadModule('/src/utils/photo/surface.ts')
  let attempts = 0
  Image.prototype.decode = async () => {
    if (++attempts === 1) throw new Error('interrupted')
  }
  Image.prototype.remove = () => {}
  const photo = { kind: 'native', src: 'blob:one' }
  const warm = prepareSurface(photo)
  assert.ok(await warm.decoded)
  assert.equal(attempts, 2)
  const preview = displaySurface(photo)
  preview.release()
  const active = displaySurface(photo)
  assert.equal(active.node, preview.node)
  warm.release(false)
  assert.deepEqual(host.decoded, [photo.src])
  const duplicate = displaySurface(photo)
  assert.notEqual(duplicate.node, active.node)
  duplicate.release()
  active.release()
  const cold = displaySurface(photo)
  assert.notEqual(cold.node, active.node)
  cold.release()
})

test('only an unclaimed decoded image can be counted as prepared at release', async t => {
  imageHost(t)
  const { preparedSurface, prepareSurface, displaySurface } = await server.ssrLoadModule('/src/utils/photo/surface.ts')
  const decoding = Promise.withResolvers()
  Image.prototype.complete = true
  Image.prototype.remove = () => {}
  Image.prototype.decode = () => decoding.promise
  const photo = { kind: 'native', src: 'blob:one' }
  assert.equal(preparedSurface(photo), false)
  const warm = prepareSurface(photo)
  assert.equal(preparedSurface(photo), false)
  decoding.resolve()
  await warm.decoded
  assert.equal(preparedSurface(photo), true)
  assert.equal(preparedSurface({ ...photo }), false)
  const displayed = displaySurface(photo)
  assert.equal(preparedSurface(photo), false)
  displayed.release()
  assert.equal(preparedSurface(photo), true)
  warm.release(false)
  assert.equal(preparedSurface(photo), false)
})
