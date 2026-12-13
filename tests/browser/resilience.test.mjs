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
  await page.locator('.nav-btn.right').tap()
  await page.waitForSelector('.photo-box[aria-label="sky1"] [data-photo].visible')
  await page.getByRole('button', { name: '关闭', exact: true }).tap()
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
