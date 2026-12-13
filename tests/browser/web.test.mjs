import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, fixture, homeUrl, recent, rows } from './fixture.mjs'

test('the web build reads existing settings in place and persists edits across reloads', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    if (sessionStorage.seeded) return
    sessionStorage.seeded = 'yes'
    localStorage.setItem('CapacitorStorage.theme.v2', JSON.stringify({ scheme: 'dark', accent: 'sky' }))
    localStorage.setItem('CapacitorStorage.subreddits', JSON.stringify(['moon']))
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['stars']))
    localStorage.setItem('CapacitorStorage.covers', JSON.stringify({ moon: 'https://images.example/old.jpg' }))
  })
  await page.goto(homeUrl() + 'settings')
  await page.waitForSelector('html[data-scheme="dark"][data-accent="sky"]')
  await page.getByRole('radio', { name: '浅色' }).click()
  await page.reload()
  await page.waitForSelector('html[data-scheme="light"][data-accent="sky"]')
  await open()
  await page.waitForSelector('#card-0 .shown')
  assert.deepEqual(await recent(page), ['space', 'moon'])
  const data = await page.evaluate(() => [
    JSON.parse(localStorage.getItem('CapacitorStorage.covers')).moon,
    JSON.parse(localStorage.getItem('CapacitorStorage.searches'))
  ])
  assert.deepEqual(data, ['https://images.example/old.jpg', ['stars']])
})

test('a full store retains the latest edit and retries it on focus without another edit', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('radio', { name: '浅色' }).waitFor()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    window.recover = () => { Storage.prototype.setItem = write }
    Storage.prototype.setItem = function (key, value) {
      if (key === 'CapacitorStorage.theme.v2') throw new DOMException('full', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
  await page.getByRole('radio', { name: '浅色' }).click()
  await page.getByRole('radio', { name: '深色' }).click()
  await page.getByText('部分更改暂未保存到浏览器').waitFor()
  await afterPaint(page)
  assert.equal(await page.evaluate(() => localStorage.getItem('CapacitorStorage.theme.v2')), null)
  await page.evaluate(() => {
    window.recover()
    window.dispatchEvent(new Event('focus'))
  })
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.scheme === 'dark')
  await page.reload()
  await page.waitForSelector('html[data-scheme="dark"]')
})

test('a timed out next page stops the viewer spinner and waits for user input', async t => {
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(2) : [])
  await page.addInitScript(() => {
    const schedule = window.setTimeout
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 50000) window.expirePage = callback
      return schedule(callback, delay, ...args)
    }
    const request = window.fetch
    window.fetch = (url, options) => {
      if (!window.stalled && String(url).includes('after=t3_sky1')) {
        window.stalled = options.signal
        return new Promise(() => {})
      }
      return request(url, options)
    }
  })
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('.btn-spinner')
  await page.evaluate(() => window.expirePage())
  await page.waitForSelector('.btn-spinner', { state: 'detached' })
  await page.locator('.overlay').getByText('下一页未能载入', { exact: false }).waitFor()
  assert.equal(await page.evaluate(() => window.stalled.aborted), true)
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await afterPaint(page)
  assert.equal(calls.length, 1)
  await page.keyboard.press('ArrowRight')
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls[1].searchParams.get('after'), 't3_sky1')
  assert.equal(calls.length, 2)
})

for (const viewer of [false, true]) {
  test('compacting 50,000 cards preserves the ' + (viewer ? 'viewer and its return target' : 'visible grid anchor'), async t => {
    const next = Promise.withResolvers()
    const { page, open, calls } = await fixture(t, () => next.promise)
    t.after(() => next.resolve([]))
    page.setDefaultTimeout(15000)
    // Generate the large first page in the renderer, without sending its
    // payload over the automation protocol. Subsequent requests use the fixture.
    await page.addInitScript(() => {
      const request = window.fetch
      window.fetch = (url, options) => {
        if (!String(url).includes('/best.json') || String(url).includes('after=')) return request(url, options)
        const children = Array.from({ length: 50_000 }, (_, i) => ({ data: {
          name: 't3_sky' + i, title: 'sky' + i, width: 1200, height: 900,
          url: 'https://images.example/sky' + i + '.svg'
        } }))
        return Promise.resolve(new Response(JSON.stringify({ data: { children } })))
      }
    })
    await open()
    await page.waitForSelector('#card-0 .shown')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForSelector('#card-49999 .shown')
    await page.waitForSelector('.foot .rm-spinner')
    const photo = page.locator('img.shown[alt="sky49999"]')
    const before = await photo.boundingBox()
    if (!viewer) await page.locator('#card-49999 .img').focus()
    if (viewer) {
      await page.locator('#card-49999 .img').click()
      await page.waitForSelector('[data-photo].visible[alt="sky49999"]')
      await page.waitForSelector('.btn-spinner')
    }
    next.resolve(rows(60, 'later'))
    await page.getByText('已释放最早的 10000 张图片', { exact: false }).waitFor({ state: 'attached' })
    if (viewer) {
      await page.locator('.caption .counter').filter({ hasText: '50000 / 50060+' }).waitFor()
      await page.waitForSelector('[data-photo].visible[alt="sky49999"]')
      await page.keyboard.press('ArrowRight')
      await page.waitForSelector('[data-photo].visible[alt="later0"]')
      await page.keyboard.press('Escape')
      await page.waitForSelector('.overlay', { state: 'detached' })
      await page.waitForFunction(() => {
        const rect = document.querySelector('img.shown[alt="later0"]')?.getBoundingClientRect()
        return rect && rect.y < innerHeight && rect.bottom > 0
      })
    } else {
      await page.waitForSelector('#card-39999 img.shown[alt="sky49999"]')
      await afterPaint(page)
      assert.ok(Math.abs((await photo.boundingBox()).y - before.y) < 2)
      await page.waitForSelector('#card-39999 .img:focus')
    }
    assert.equal(calls.length, 1)
    assert.equal(calls[0].searchParams.get('after'), 't3_sky49999')
  })
}
