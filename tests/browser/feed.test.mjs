import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, homeInput, homeUrl, origin, rows } from './fixture.mjs'

test('a gif feed cover uses the poster shown on the first card', async t => {
  const poster = 'https://media.redgifs.com/Example-mobile.jpg'
  const { page, open } = await fixture(t, () => [{
    data: {
      name: 't3_gif0', title: 'clip', author: 'ada', score: 1, num_comments: 0, created_utc: 1,
      permalink: '/r/nsfw_gif/comments/gif0/clip/',
      url: 'https://www.redgifs.com/watch/Example',
      thumbnail: 'https://preview.redd.it/blur.jpg?width=140&blur=40',
      preview: { images: [{ source: { url: 'https://preview.redd.it/blur.jpg?width=320&blur=40', width: 320, height: 320 } }] }
    }
  }])
  await page.route(url => url.href.includes('redgifs-poster.json'), route => route.fulfill({ json: { url: poster } }))
  await page.route(url => url.href.startsWith(poster), route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="8" height="8"><rect width="8" height="8" fill="red"/></svg>'
  }))
  await open()
  await page.waitForSelector('#card-0 img.shown')
  assert.equal(await page.locator('#card-0 img').getAttribute('src'), poster)
  await page.locator('[aria-label="回到首页"]').click()
  const cover = page.locator('.cover[title="r/space"] img')
  await cover.waitFor()
  await page.waitForFunction(expected => document.querySelector('.cover[title="r/space"] img')?.getAttribute('src') === expected, poster)
  assert.equal(await cover.getAttribute('src'), poster)
})

test('home fits narrow screens, disables edge arrows and resets the rail on filter changes', async t => {
  const { page } = await fixture(t)
  await page.addInitScript(() => {
    const names = Array.from({ length: 24 }, (_, i) => 'space' + i)
    localStorage.setItem('CapacitorStorage.subreddits', JSON.stringify(names))
  })
  const outside = []
  page.on('request', request => { if (!request.url().startsWith(origin)) outside.push(request.url()) })
  await page.goto(homeUrl())
  await page.waitForSelector(homeInput)
  await page.waitForSelector('.arrow')
  assert.equal(await page.locator('.arrow').first().isDisabled(), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight), 650)
  await page.locator('.arrow').last().click()
  await page.waitForFunction(() => document.querySelector('.rail').scrollLeft > 0)
  await page.setViewportSize({ width: 320, height: 668 })
  await page.locator('.rail').evaluate(el => { el.scrollLeft = el.scrollWidth })
  await page.waitForFunction(() => document.querySelectorAll('.arrow')[1].disabled)
  const input = page.locator(homeInput)
  await input.fill('space1')
  await page.waitForFunction(() => document.querySelector('.rail').scrollLeft === 0)
  await input.fill('W'.repeat(21))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  assert.equal(await page.locator('.rail').count(), 0)
  assert.deepEqual(outside, ['https://theporndude.com/best-nsfw-reddit-sites'])
})


test('touch navigation preserves expanded discovery and a new filter resets it', async t => {
  const names = [...Array.from({ length: 25 }, (_, i) => 'pic' + i), 'cats']
  const { page } = await fixture(t, undefined, true, names)
  await page.setViewportSize({ width: 375, height: 660 })
  await page.goto(homeUrl())
  await page.locator('.more').tap()
  await page.locator('#discover .chip:not(.more)').last().tap()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('header [aria-label="回到首页"]').tap()
  await page.waitForSelector('.more[aria-expanded="true"]')
  await page.fill(homeInput, 'cats')
  assert.equal(await page.locator('#discover .chip').count(), 1)
  await page.locator('.clear').tap()
  await page.waitForSelector('.more[aria-expanded="false"]')
})
