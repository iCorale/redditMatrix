import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

let browser, server, origin, outDir
before(async () => {
  // dist may be a separate checkout for publishing. Never write to it here.
  outDir = await mkdtemp(join(tmpdir(), 'rm-browser-'))
  const config = { build: { outDir, emptyOutDir: true }, logLevel: 'error' }
  await build(config)
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
  origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await chromium.launch({ channel: 'chrome' })
})

after(async () => {
  await browser?.close()
  server?.httpServer.close()
  if (outDir) await rm(outDir, { recursive: true, force: true })
})

const rows = (count, prefix = 'sky') => Array.from({ length: count }, (_, i) => ({
  data: { name: 't3_' + prefix + i, title: prefix + i, width: 1200, height: 900,
    url: 'https://images.example/' + prefix + i + '.svg' }
}))

async function fixture(t, listing = () => rows(60), touch = false) {
  const page = await browser.newPage({
    viewport: { width: 900, height: 650 }, reducedMotion: 'reduce', hasTouch: touch
  })
  page.setDefaultTimeout(5000)
  const calls = [], errors = []
  page.on('pageerror', error => errors.push(error.message))
  t.after(async () => {
    await page.close()
    assert.deepEqual(errors, [])
  })
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) return route.continue()
    if (url.host === 'images.example') return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="blue"/></svg>'
    })
    if (url.host !== 'www.reddit.com') return route.abort()
    if (url.pathname.endsWith('/related.json')) return route.fulfill({ json: { names: [] } })
    calls.push(url)
    const result = await listing(calls.length, url)
    if (typeof result === 'number') return route.fulfill({ status: result })
    return route.fulfill({ json: { data: { children: result } } })
  })
  const open = () => page.goto(origin + '/redditMatrix/r/space')
  return { page, calls, open }
}

test('cancelling search preserves the feed, scroll offset and lightbox history', async t => {
  const { page, calls, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.keyboard.type('sky/night')
  assert.equal(await page.inputValue('#searchbar'), 'sky/night')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#searchbar', { state: 'detached' })
  assert.equal(await page.evaluate(() => scrollY), 1200)
  await page.locator('#card-8 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.keyboard.press('/')
  assert.equal(await page.locator('#searchbar').count(), 0)
  await page.goBack()
  await page.waitForSelector('.overlay', { state: 'detached' })
  assert.equal(await page.evaluate(() => scrollY), 1200)
  await page.goForward()
  await page.waitForSelector('[data-photo][alt="sky8"]')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  assert.equal(calls.length, 1)
})

test('a cancelled touch does not select, a long press selects once and a tap toggles', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await open()
  await page.waitForSelector('#card-0 .shown')
  const session = await page.context().newCDPSession(page)
  const touch = type => session.send('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchStart' ? [{ x: 100, y: 210 }] : []
  })
  await touch('touchStart')
  await touch('touchCancel')
  await page.waitForTimeout(780)
  assert.equal(await page.locator('.check').count(), 0)
  await touch('touchStart')
  await page.waitForSelector('.check')
  await touch('touchEnd')
  await page.locator('#card-1 .img').tap()
  assert.equal(await page.locator('.check').count(), 2)
  await page.locator('[aria-label="取消选择"]').tap()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
})

test('the top button switches back to a local downward jump', async t => {
  const { page, calls, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => new Promise(resolve => {
    window.addEventListener('scroll', () => resolve(), { once: true })
    window.scrollTo(0, 400)
  }))
  await page.evaluate(() => window.scrollTo(0, 150))
  await page.locator('.scroll-btn[title="回到顶部"]').click()
  await page.waitForFunction(() => scrollY === 0)
  await page.locator('.scroll-btn[title="往下跳一段"]').click()
  await page.waitForFunction(() => scrollY === innerHeight * 6)
  assert.equal(calls.length, 1)
})

test('failure and repeated pages wait for a gesture, only an empty page ends the feed', async t => {
  const results = [rows(2), 502, rows(2).reverse(), []]
  const { page, calls, open } = await fixture(t, n => results[n - 1])
  await open()
  await page.getByText('加载失败', { exact: false }).waitFor()
  await page.evaluate(() => {
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
  })
  await page.locator('.scroll-btn').click()
  await page.waitForTimeout(150)
  assert.equal(calls.length, 2)
  await page.mouse.wheel(0, 100)
  await page.getByText('这一页没有新图片', { exact: false }).waitFor()
  assert.equal(calls[2].searchParams.get('after'), 't3_sky1')
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('.btn-spinner').count(), 0)
  await page.waitForTimeout(2050)
  assert.equal(calls.length, 3)
  await page.keyboard.press('ArrowRight')
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls[3].searchParams.get('after'), 't3_sky0')
  await page.keyboard.press('ArrowRight')
  await page.getByText('已经是最后一张').waitFor()
  assert.equal(calls.length, 4)
})

test('switching sort starts a new page even if an interceptor ignores cancellation', async t => {
  let finish
  const slow = new Promise(resolve => { finish = resolve })
  const { page, calls, open } = await fixture(t, (n, url) => {
    if (n === 1) return slow
    return url.pathname.endsWith('/new.json') ? rows(60, 'new') : []
  })
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    window.fetch = (input, options) => String(input).includes('/hot.json')
      ? original(input) : original(input, options)
  })
  const initial = page.waitForRequest(request => request.url().includes('/hot.json'))
  const late = page.waitForResponse(response => response.url().includes('/hot.json'))
  await open()
  await initial
  try {
    await page.getByRole('tab', { name: '最新' }).click()
    await page.waitForSelector('#card-0 img[alt="new0"]')
  } finally {
    finish(rows(60, 'old'))
  }
  await late
  await page.waitForSelector('#card-8 .shown')
  assert.equal(await page.locator('img[alt="old0"]').count(), 0)
  assert.equal(calls.length, 2)
})

test('blocked storage does not cause a blank page or prevent changing sort', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    rows(60, url.pathname.endsWith('/new.json') ? 'new' : 'hot'))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage is disabled', 'SecurityError') }
    })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('tab', { name: '最新' }).click()
  await page.waitForSelector('#card-0 img.shown[alt="new0"]')
  assert.equal(calls.at(-1).pathname, '/r/space/new.json')
})

test('invalid saved preferences recover, IME confirmation does not submit twice', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    rows(60, url.searchParams.has('q') ? 'result' : 'sky'))
  await page.addInitScript(() => {
    localStorage.setItem('CapacitorStorage.theme.v2', 'null')
    localStorage.setItem('CapacitorStorage.searches', '{"broken":true}')
    localStorage.setItem('redditMatrix:sort:space', 'invalid')
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(calls[0].pathname, '/r/space/hot.json')
  await page.keyboard.press('/')
  await page.fill('#searchbar', '月球 / moon & sun')
  await page.dispatchEvent('#searchbar', 'keydown', { key: 'Enter', isComposing: true })
  assert.equal(await page.locator('#searchbar').count(), 1)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.query')
  await page.waitForSelector('#card-0 img.shown[alt="result0"]')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].searchParams.get('q'), '月球 / moon & sun')
})

test('a pending page shows the lightbox spinner only at the edge, then stops on failure', async t => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(2) : pending)
  await open()
  await page.waitForSelector('.foot .rm-spinner')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('.btn-spinner').count(), 0)
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('.btn-spinner')
  finish(403)
  await page.waitForSelector('.btn-spinner', { state: 'detached' })
  await page.getByText('加载失败', { exact: false }).waitFor()
  await page.waitForTimeout(150)
  assert.equal(calls.length, 2)
})

test('a cancelled pinch restores the touch surface and a new swipe works', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  const layer = page.locator('.overlay')
  const touches = (...xs) => xs.map((clientX, identifier) => ({ clientX, clientY: 300, identifier }))
  await layer.dispatchEvent('touchstart', { touches: touches(200, 450) })
  await layer.dispatchEvent('touchmove', { touches: touches(130, 520) })
  assert.match(await page.locator('[data-photo]').evaluate(img => img.style.transform), /scale/)
  await layer.dispatchEvent('touchcancel')
  assert.equal(await page.locator('[data-photo]').evaluate(img => img.style.transform), '')
  await layer.dispatchEvent('touchstart', { touches: touches(600) })
  await layer.dispatchEvent('touchmove', { touches: touches(300) })
  await layer.dispatchEvent('touchend', { changedTouches: touches(300) })
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
})

test('the keyboard can open, zoom and close a picture without navigating away', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('[data-photo].visible')
  const picture = page.locator('.photo-box')
  await picture.press('Enter')
  await page.waitForSelector('.img-wrap.zoomed')
  assert.equal(await page.locator('[data-photo]').evaluate(img => img.clientWidth), 1200)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
})

test('late search matches cannot overwrite a cleared query', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['moon', 'stars']))
  })
  let resume
  const pending = new Promise(resolve => { resume = resolve })
  await page.context().route('**/fuzzy_complete_bg.wasm', async route => {
    await pending
    await route.continue()
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  await page.getByText('stars', { exact: true }).waitFor()
  const request = page.waitForRequest('**/fuzzy_complete_bg.wasm')
  await page.fill('#searchbar', 'moon')
  await request
  await page.fill('#searchbar', '')
  resume()
  // Let the original request and Svelte's list transition finish.
  await page.waitForTimeout(400)
  assert.equal(await page.locator('dialog .pick').count(), 2)
  await page.fill('#searchbar', 'st')
  await page.waitForFunction(() => document.querySelectorAll('dialog .pick').length === 1)
  assert.equal(await page.locator('dialog .pick').innerText(), 'stars')
})

test('a jump with insufficient local cards never requests or moves on later arrival', async t => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(1) : pending)
  await open()
  await page.waitForSelector('.foot .rm-spinner')
  await page.locator('.scroll-btn').click()
  await page.waitForSelector('.scroll-btn[aria-busy="true"]')
  assert.equal(calls.length, 2)
  finish(rows(60, 'moon'))
  await page.waitForSelector('#card-8 .shown')
  await page.waitForSelector('.scroll-btn[aria-busy="false"]')
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.equal(calls.length, 2)
})
