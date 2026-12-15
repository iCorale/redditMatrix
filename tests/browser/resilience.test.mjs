import { png } from '../support/png.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, fixture, rows } from './fixture.mjs'

async function setHidden(page, hidden) {
  // Drive the same event path in WebKit and Chromium without OS window focus.
  await page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await afterPaint(page)
}

test('offline feed waits for a new gesture and a slow retry owns the only request', async t => {
  const { page, open } = await fixture(t)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let requests = 0
  await page.route('**/best.json*', async route => {
    if (++requests === 1) return route.abort('internetdisconnected')
    await gate.promise
    await route.fulfill({ json: { data: { children: rows(60) } } })
  })
  await open()
  await page.getByText('没有读到列表').waitFor()
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
  })
  await afterPaint(page)
  await setHidden(page, true)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('touchstart'))
    window.dispatchEvent(new Event('touchmove'))
  })
  await setHidden(page, false)
  assert.equal(requests, 1)
  const retried = page.waitForRequest('**/best.json*')
  await page.mouse.wheel(0, 100)
  await retried
  await page.mouse.wheel(0, 120)
  await page.mouse.wheel(0, 200)
  await afterPaint(page)
  assert.equal(requests, 2)
  gate.resolve()
  await page.waitForSelector('#card-0 .shown')
  await afterPaint(page)
  assert.equal(requests, 2)
})

test('hiding releases grid images and restoring keeps the same scroll position', async t => {
  const { page, open, calls } = await fixture(t, () => rows(150), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 6000))
  await page.waitForSelector('#card-21 .shown')
  const y = await page.evaluate(() => scrollY)
  await setHidden(page, true)
  assert.equal(await page.locator('.masonry img, .masonry canvas').count(), 0)
  await page.setViewportSize({ width: 390, height: 700 })
  await afterPaint(page)
  assert.equal(await page.locator('.masonry .onscreen').count(), 0)
  await setHidden(page, false)
  await page.waitForSelector('#card-21 .shown')
  assert.equal(await page.evaluate(() => scrollY), y)
  assert.equal(calls.length, 1)
})

test('a touch viewer keeps the original photo centred through rotation and returns to the grid', async t => {
  const { page, open } = await fixture(t, () => rows(60), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('button.nav-btn, button.nav-zone').count(), 0)
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.waitForSelector('.img-wrap.zoomed')
  for (const [width, height] of [[390, 844], [844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(([w, h]) => {
      const rect = document.querySelector('[data-photo]').getBoundingClientRect()
      return innerWidth === w && innerHeight === h && rect.width === 1200 &&
        Math.abs(rect.left + rect.width / 2 - w / 2) < 2 && Math.abs(rect.top + rect.height / 2 - h / 2) < 2
    }, [width, height])
  }
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  assert.equal(await page.locator('button.nav-btn, button.nav-zone').count(), 0)
  const photo = page.locator('[data-photo].fit')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await photo.dispatchEvent('touchstart', { touches: point(700) })
  await photo.dispatchEvent('touchmove', { touches: point(180) })
  await photo.dispatchEvent('touchend', { changedTouches: point(180) })
  await page.waitForSelector('.photo-box[aria-label="sky1"] [data-photo].visible')
  await page.getByRole('button', { name: '返回', exact: true }).tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForSelector('#card-1 .shown')
})

test('overlapping prefetch windows only retry a refused file when it becomes visible', async t => {
  const { page, open } = await fixture(t, () => rows(120))
  await page.addInitScript(() => {
    const fetchImage = window.fetch
    window.refused = 0
    window.fetch = (url, options) => {
      if (String(url).endsWith('/sky20.svg')) {
        window.refused++
        return Promise.reject(new TypeError('unreadable image bytes'))
      }
      return fetchImage(url, options)
    }
  })
  await open()
  await page.waitForFunction(() => window.refused === 1)
  for (const y of [450, 100, 450, 100]) {
    // Separate slow scrolls. A fling reverses the prefetch direction and
    // legitimately removes sky20 from the window before it comes back.
    await page.waitForTimeout(130)
    await page.evaluate(y => window.scrollTo(0, y), y)
    await afterPaint(page)
  }
  assert.equal(await page.evaluate(() => window.refused), 1)
  await page.evaluate(() => window.scrollTo(0, 3300))
  await page.waitForSelector('#card-20 img.shown')
  assert.equal(await page.evaluate(() => window.refused), 2)
})

test('a late page at the viewer edge cannot trigger another page while hidden', async t => {
  const gate = Promise.withResolvers()
  const { page, open, calls } = await fixture(t, n => {
    if (n === 1) return rows(1)
    if (n === 2) return gate.promise
    return []
  })
  t.after(() => gate.resolve([]))
  await open()
  await page.waitForSelector('.foot .rm-spinner')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('.btn-spinner')
  await setHidden(page, true)
  gate.resolve(rows(1, 'moon'))
  await page.waitForSelector('.btn-spinner', { state: 'detached' })
  await afterPaint(page)
  assert.equal(calls.length, 2)
  await setHidden(page, false)
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_moon0')
})

// Baseline grey JPEG with one-bit codes for zero DC difference and end of
// block. Four 8x8 blocks per byte, no full-size fixture or encoder needed.
function greyJpeg(width, height) {
  const table = [1, ...Array(16).fill(0)]
  const blocks = width / 8 * (height / 8)
  const scan = Buffer.alloc(Math.ceil(blocks / 4))
  if (blocks % 4) scan[scan.length - 1] = 255 >> (2 * (blocks % 4))
  return Buffer.concat([Buffer.from([
    255, 216, 255, 219, 0, 67, 0, ...Array(64).fill(1),
    255, 192, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0,
    255, 196, 0, 38, 0, ...table, 16, ...table,
    255, 218, 0, 8, 1, 1, 0, 0, 63, 0
  ]), scan, Buffer.from([255, 217])])
}

test('a 182 MP touch photo uses a bounded pinch preview and releases detail on zoom out', async t => {
  const url = 'https://images.example/huge.jpg'
  const width = 14000, height = 13000
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_huge', title: 'huge', url, width, height } }, ...rows(60)
  ], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(url, route => route.fulfill({
    contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: greyJpeg(width, height)
  }))
  await open()
  await page.locator('#card-0 .shown').waitFor()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  const layer = page.locator('.overlay')
  const points = span => [195 - span, 195 + span].map((clientX, identifier) => ({ clientX, clientY: 422, identifier }))
  const pinch = async (from, to, cancel = false) => {
    await layer.dispatchEvent('touchstart', { touches: points(from) })
    await layer.dispatchEvent('touchmove', { touches: points(to) })
    assert.ok(await page.locator('.img-wrap > canvas').evaluate(el => el.width * el.height <= 1_000_000))
    assert.equal(await page.locator('.photo-box').evaluate(el => el.style.transform), '')
    await layer.dispatchEvent(cancel ? 'touchcancel' : 'touchend', { changedTouches: points(to) })
    assert.equal(await page.locator('.img-wrap > canvas').count(), 0)
  }
  await pinch(60, 100, true)
  for (let i = 0; i < 5; i++) {
    await pinch(60, 100)
    await page.waitForSelector('.img-wrap.zoomed')
    if (!i) {
      await page.waitForSelector('canvas.detail:visible')
      assert.ok(await page.locator('canvas.detail').evaluate(el => el.width * el.height <= 4_194_304))
    }
    await pinch(100, 60)
    await page.waitForSelector('[data-photo].fit')
    assert.equal(await page.locator('.detail').count(), 0)
  }
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.waitForSelector('canvas.detail:visible')
  assert.equal(await page.locator('[data-photo]').evaluate(el => el.clientWidth), width)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  assert.equal(await page.locator('.detail').count(), 0)
})

// DC first, then a high horizontal frequency in every block. The 1/8
// overview is uniform grey. Only reading the second scan reveals the stripes.
function stripedProgressive(width, height) {
  const blocks = width / 8 * (height / 8)
  const table = [1, ...Array(15).fill(0)]
  return Buffer.concat([Buffer.from([
    255, 216, 255, 219, 0, 67, 0, ...Array(64).fill(8),
    255, 194, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0,
    255, 196, 0, 38, 0, ...table, 0, 16, ...table, 7,
    255, 218, 0, 8, 1, 1, 0, 0, 0, 0
  ]), Buffer.alloc(Math.ceil(blocks / 8)), Buffer.from([
    255, 218, 0, 8, 1, 1, 0, 28, 28, 0
  ]), Buffer.alloc(blocks, 127), Buffer.from([255, 217])])
}

test('a 182 MP progressive JPEG resolves its second scan at 1:1 on touch', async t => {
  const width = 14000, height = 13000
  const url = 'https://images.example/stripes.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_stripes', title: 'stripes', url, width, height } }, ...rows(60)
  ], true)
  await page.addInitScript(() => {
    window.decodes = { jobs: 0, workers: 0, released: 0 }
    window.Worker = class extends Worker {
      postMessage(data, ...args) {
        if (data.region) {
          if (!this.detail) window.decodes.workers++
          this.detail = true
          window.decodes.jobs++
        }
        super.postMessage(data, ...args)
      }
      terminate() {
        if (this.detail) window.decodes.released++
        super.terminate()
      }
    }
  })
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
      body: stripedProgressive(width, height) })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .shown').waitFor({ timeout: 15000 })
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor({ timeout: 15000 })
  const pixels = await detail.evaluate(el => {
    const data = el.getContext('2d').getImageData(0, 0, 16, 1).data
    return Array.from(data).filter((_, i) => i % 4 === 0)
  })
  for (let i = 1; i < pixels.length; i++) assert.ok(Math.abs(pixels[i] - pixels[i - 1]) > 50, String(pixels))
  assert.equal(await page.locator('.detail.native img').count(), 0)
  assert.equal(requests, 1)
  const initial = await detail.getAttribute('style')
  await page.locator('.img-wrap').evaluate(el => { el.scrollLeft += 20 })
  await afterPaint(page)
  assert.deepEqual(await page.evaluate(() => window.decodes), { workers: 1, jobs: 1, released: 0 })
  await page.locator('.img-wrap').evaluate(el => { el.scrollTop += 400 })
  await page.waitForFunction(style => document.querySelector('canvas.detail').getAttribute('style') !== style, initial)
  assert.deepEqual(await page.evaluate(() => window.decodes), { workers: 1, jobs: 2, released: 0 })
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  assert.equal(await page.evaluate(() => window.decodes.released), 1)
})

test('browser-only touch photos automatically refine in place and reuse the source across pinches', async t => {
  const url = 'https://images.example/progressive.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_big', title: 'big', url, width: 10000, height: 8000 } }, ...rows(60)
  ], true)
  await page.setViewportSize({ width: 390, height: 844 })
  // Supply a progressive JPEG header and simulate only its resized browser decode.
  await page.route(url, route => route.fulfill({
    contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
    body: Buffer.from([255, 216, 255, 194, 0, 11, 8, 31, 64, 39, 16, 1, 1, 17, 0, 255, 217])
  }))
  await page.addInitScript(() => {
    const decode = window.createImageBitmap
    window.createImageBitmap = (file, options) => {
      if (file.type !== 'image/jpeg') return decode(file, options)
      const canvas = document.createElement('canvas')
      canvas.width = options.resizeWidth
      canvas.height = options.resizeHeight
      return decode(canvas)
    }
  })
  await open()
  await page.locator('#card-0 .shown').waitFor()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('canvas[data-photo].visible')
  assert.ok(await page.locator('canvas[data-photo]').evaluate(el => el.width > 1800 && el.width * el.height <= 3_000_000))
  await page.getByRole('button', { name: '放大', exact: true }).tap()
  assert.equal(await page.locator('.detail.native img, .detail-error').count(), 0)
  let attempts = 0
  await page.route(url, route => {
    attempts++
    return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="8000"/>' })
  })
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const original = page.locator('.detail.native img')
  await original.waitFor()
  assert.equal(await original.getAttribute('src'), url)
  assert.equal(await page.locator('.detail-error, a[href="' + url + '"]').count(), 0)
  const element = await original.elementHandle()
  const layer = page.locator('.overlay')
  const touches = span => [195 - span, 195 + span].map((clientX, identifier) => ({ clientX, clientY: 422, identifier }))
  await layer.dispatchEvent('touchstart', { touches: touches(90) })
  await layer.dispatchEvent('touchmove', { touches: touches(60) })
  await layer.dispatchEvent('touchend', { changedTouches: touches(60) })
  await page.waitForFunction(() => document.querySelector('[data-photo]').clientWidth < 9000)
  assert.equal(await original.evaluate((el, previous) => el === previous, element), true)
  assert.equal(attempts, 1)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  assert.equal(await original.count(), 0)
  assert.equal(await element.evaluate(el => el.getAttribute('src')), '')
  assert.equal(page.context().pages().length, 1)
})

test('1:1 on a large PNG resolves single-pixel stripes from the original without a native detail image', async t => {
  const width = 8100, height = 4000
  const url = 'https://images.example/striped.png'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_stripes', title: 'stripes', url, width, height } }, ...rows(60)
  ], true)
  const line = Buffer.alloc(width + 1)
  for (let x = 0; x < width; x += 2) line[x + 1] = 255
  const body = png(width, height, 0, Buffer.alloc(line.length * height, line))
  await page.setViewportSize({ width: 390, height: 844 })
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body })
  })
  await open()
  await page.locator('#card-0 .shown').waitFor({ timeout: 15000 })
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor()
  const stripes = await detail.evaluate(el => {
    const data = el.getContext('2d').getImageData(0, 0, 3, 1).data
    return [data[0], data[4], data[8]]
  })
  assert.equal(Math.abs(stripes[0] - stripes[1]), 255)
  assert.equal(stripes[0], stripes[2])
  assert.equal(await page.locator('.detail.native img').count(), 0)
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  assert.equal(requests, 1)
})

test('animated transitions reuse the bounded overview without a second large image request', async t => {
  const url = 'https://images.example/transition.jpg'
  const width = 8000, height = 5000
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_large', title: 'large', url, width, height } }, ...rows(60)
  ], true)
  const requests = []
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(url, route => {
    requests.push(route.request().resourceType())
    return route.fulfill({
      contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
      body: greyJpeg(width, height)
    })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
  await page.keyboard.press('ArrowDown')
  const slide = page.locator('.page img')
  await slide.waitFor({ state: 'attached' })
  assert.match(await slide.getAttribute('src'), /^blob:/)
  await slide.evaluate(img => img.decode())
  assert.ok(await slide.evaluate(img => img.naturalWidth < 2048))
  await page.clock.runFor(600)
  assert.equal(await slide.count(), 0)
  assert.deepEqual(requests, ['fetch'])
})

test('140 MP originals stay card-sized through grid scroll, lightbox and return', async t => {
  const width = 10000, height = 14000
  const body = greyJpeg(width, height)
  const list = rows(32).map(({ data }) => ({ data: { ...data, width, height, url: data.url.replace('.svg', '.jpg') } }))
  const { page, open } = await fixture(t, () => list, true)
  await page.setViewportSize({ width: 390, height: 844 })
  const types = []
  await page.route('https://images.example/*.jpg', route => {
    types.push(route.request().resourceType())
    return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body })
  })
  await open()
  for (const i of [0, 4, 8]) {
    await page.evaluate(index => scrollTo(0, index * 549), i)
    const img = page.locator('#card-' + i + ' img.shown[data-region-photo]')
    await img.waitFor({ timeout: 15000 })
    assert.deepEqual(await img.evaluate(el => [el.naturalWidth, el.naturalHeight]), [390, 546])
  }
  await page.locator('#card-8 .img').tap()
  await page.waitForSelector('[data-photo][alt="sky8"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-8[data-returned] .img:focus')
  assert.ok(types.length > 2 && types.every(type => type === 'fetch'))
})
