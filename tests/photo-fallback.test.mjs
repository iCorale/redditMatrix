import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server, photos, viewport
before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom',
  })
  photos = await server.ssrLoadModule('/src/utils/photo/photos.ts')
  viewport = await server.ssrLoadModule('/src/utils/photo/viewport.ts')
})
after(() => server?.close())

function nextPhoto(url) {
  let unsubscribe
  const result = new Promise(resolve => {
    unsubscribe = photos.watchPhoto(url).subscribe(photo => {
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
  assert.ok(card.overview.width * card.overview.height <= 1_000_000)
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
  const fallback = host.decoded.at(-1)
  assert.equal(host.decoded.at(-2), url)
  assert.notEqual(fallback, host.decoded[0])
  assert.equal(revoke.mock.callCount(), 1)
  source.abort()
  assert.deepEqual(revoke.mock.calls.at(-1).arguments, [fallback])
})

test('a large portrait fills a 3x display without lowering the JPEG sampling level', () => {
  const view = { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844 }
  const image = { left: -293, top: -228, right: 682, bottom: 1072, width: 975, height: 1300 }
  const region = viewport.viewportRegion(9000, 12000, image, view, 3, 64)
  assert.equal(region.denominator, 2)
  assert.deepEqual([region.outputWidth, region.outputHeight], [1170, 2532])
  assert.ok(region.width * region.height > viewport.MAX_PATCH_PIXELS)
  assert.equal(image.left + region.x * image.width / 4500, 0)
  let rows = 0
  for (const strip of viewport.viewportStrips(region)) {
    assert.ok(strip.crop.width * strip.crop.height <= viewport.MAX_PATCH_PIXELS)
    assert.equal(strip.top, rows)
    assert.ok(Math.abs(strip.crop.y + strip.offset - region.y - rows * region.height / region.outputHeight) < 1e-8)
    rows += strip.height
  }
  assert.equal(rows, region.outputHeight)
})

test('a viewport larger than the pixel budget scales down only as far as needed', () => {
  const view = { left: 0, top: 0, right: 1200, bottom: 900, width: 1200, height: 900 }
  const region = viewport.viewportRegion(12000, 9000, view, view, 3, 64)
  const pixels = region.outputWidth * region.outputHeight
  assert.ok(pixels <= viewport.MAX_PATCH_PIXELS && pixels > viewport.MAX_PATCH_PIXELS * 0.99)
})
