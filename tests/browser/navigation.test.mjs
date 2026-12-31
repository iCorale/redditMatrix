import assert from 'node:assert/strict'
import { test } from 'node:test'
import { searchAdapter } from '../support/search.mjs'
import { afterPaint, delayChunk, fixture, homeInput, homeUrl, interruptRestore, origin, rows, searchFor, viewerChunk } from './fixture.mjs'

test('navigation replaces an earlier snapshot when a new sort returns no posts', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    url.searchParams.has('q') ? rows(60, 'moon') : url.pathname.endsWith('/new.json') ? [] : rows(60))
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.goBack()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await page.getByRole('tab', { name: '最新', exact: true }).click()
  await page.locator('.state').waitFor()
  await page.goForward()
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.goBack()
  await page.waitForFunction(() => !location.search && document.querySelector('.state, #card-0'))
  assert.equal((await page.innerText('.sort.active')).trim(), '最新')
  assert.equal(await page.locator('#card-0').count(), 0)
  assert.equal(calls.length, 3)
})

test('navigation preserves a failed first page until fresh input after Back', async t => {
  const { page, calls, open } = await fixture(t, n => [502, rows(60, 'moon'), rows(60)][n - 1])
  await open()
  await page.getByText('没有读到列表').waitFor()
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.goBack()
  await page.waitForFunction(() => !location.search && document.querySelector('.state, #card-0'))
  assert.equal(calls.length, 2)
  await page.mouse.wheel(0, 120)
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  assert.equal(calls.length, 3)
})

test('[A8] rapid Back and Forward keep both scroll positions when restoration has not painted', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    rows(60, url.searchParams.has('q') ? 'moon' : 'sky'))
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await page.evaluate(() => window.scrollTo(0, 1850))
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.evaluate(() => window.scrollTo(0, 1150))
  await interruptRestore(page)
  await page.waitForFunction(() => scrollY === 1150)
  await page.goBack()
  await page.waitForSelector('#card-10 img.shown[alt="sky10"]')
  await page.waitForFunction(() => scrollY === 1850)
  assert.equal(calls.length, 2)
})

test('[A2 A8] a new wheel gesture takes over a history restore before it paints', async t => {
  const { page, calls, open } = await fixture(t, (_, url) => rows(120, url.searchParams.get('q') || 'sky'))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 6000))
  await page.waitForSelector('#card-36 .shown')
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await interruptRestore(page, { scroll: 400 })
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 400)
  await page.waitForSelector('#card-2 img.shown[alt="sky2"]')
  assert.equal(calls.length, 2)
})

test('[A2 A8] a history restore keeps a tall anchor visible after it shrinks', async t => {
  const { page, calls, open } = await fixture(t, (_, url) => {
    if (url.searchParams.has('q')) return rows(60, 'moon')
    const items = rows(60)
    items[0].data.height = 3600
    return items
  })
  await page.route('**/sky0.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="3600"><rect width="100%" height="100%" fill="blue"/></svg>'
  }))
  await page.setViewportSize({ width: 700, height: 650 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 1200))
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.setViewportSize({ width: 320, height: 650 })
  await page.goBack()
  await page.waitForSelector('#card-0 .shown')
  const card = await page.locator('#card-0').boundingBox()
  assert.ok(card.y <= 0 && card.y + card.height >= 650, JSON.stringify(card))
  assert.equal(calls.length, 2)
})

test('[A3 A8] rapid Forward interrupts a viewer close without blanking the photo or retaining grid images', async t => {
  // Leave more than eight screens below the return target so normal paging
  // cannot race the assertion about requests during history traversal.
  const { page, calls, open } = await fixture(t, () => rows(120))
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  for (let i = 0; i < 50; i++) await page.keyboard.press('ArrowDown')
  const photo = page.locator('[data-photo][alt="sky50"].visible')
  await photo.waitFor()
  await interruptRestore(page, { key: 'ArrowDown' })
  await afterPaint(page)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky50')
  assert.equal(await photo.count(), 1)
  assert.equal(await page.locator('.masonry img').count(), 0)
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky51"].visible')
  await page.goBack()
  await page.waitForSelector('#card-51 .img:focus')
  assert.equal(calls.length, 1)
})

test('related names are unique regardless of case and keep the first spelling', async t => {
  const { page, open } = await fixture(t)
  await page.route('**/related.json*', route => route.fulfill({ json: {
    names: ['Moon', 'Sky', null, 'Moon', 'sky', 'not a name']
  } }))
  await open()
  await page.getByRole('button', { name: '相关版块' }).click()
  assert.deepEqual(await page.locator('.related-row button').allTextContents(), ['r/Moon', 'r/Sky'])
})

test('navigation from the search field and a history suggestion survives Back', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    rows(60, url.searchParams.get('q') || 'sky'))
  await open()
  await page.waitForSelector('#card-0 [aria-label="sky0"] .shown')
  const field = page.locator('#searchbar')
  const search = page.getByRole('button', { name: '在版块内搜索', exact: true })
  await search.click()
  await field.fill('moon')
  await field.press('Enter')
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  await page.goBack()
  await page.waitForSelector('#card-0 [aria-label="sky0"] .shown')
  await page.keyboard.press('/')
  const suggestion = page.getByRole('button', { name: 'moon', exact: true })
  await suggestion.click()
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  assert.equal(new URL(page.url()).searchParams.get('q'), 'moon')
  assert.equal(await page.locator('dialog').count(), 0)
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null, 'moon', 'moon'])
})

test('navigation keeps the Pages base through fallback, settings and history', async t => {
  const { page, calls } = await fixture(t)
  const base = origin + '/redditMatrix/'
  await page.goto(base + 'missing')
  await page.getByRole('heading', { name: '这个页面不存在' }).waitFor()
  await page.locator('main').getByRole('button', { name: '回到首页' }).click()
  await page.getByRole('button', { name: '外观与浏览设置' }).click()
  await page.getByRole('heading', { name: '配色模式' }).waitFor()
  assert.equal(page.url(), base + 'settings')
  await page.goBack()
  await page.getByRole('button', { name: '外观与浏览设置' }).waitFor()
  assert.equal(page.url(), base)
  await page.goBack()
  await page.getByRole('heading', { name: '这个页面不存在' }).waitFor()
  assert.equal(page.url(), base + 'missing')
  assert.equal(calls.length, 0)
})

test('navigation separates the viewer entry from search and restores each without fetching', async t => {
  const { page, open, calls } = await fixture(t, (_, url) => rows(60, url.searchParams.has('q') ? 'moon' : 'sky'))
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  const query = '月亮 + night & sky #1/2'
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill(query)
  await page.locator('#searchbar').press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  const search = page.url()
  assert.equal(new URL(search).searchParams.get('q'), query)
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  const cancelled = await page.locator('[data-photo]').evaluate(image => {
    const event = new WheelEvent('wheel', { deltaMode: 1, deltaY: 3, bubbles: true, cancelable: true })
    image.dispatchEvent(event)
    return event.defaultPrevented
  })
  assert.ok(cancelled, 'the viewer must consume the wheel without scrolling the feed')
  await page.waitForSelector('[data-photo].visible[alt="moon1"]')
  assert.equal(page.url(), search)
  await page.goBack()
  await page.waitForSelector('.overlay', { state: 'detached' })
  assert.equal(page.url(), search)
  await page.goBack()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await page.goForward()
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="moon1"]')
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null, query])
})

const feedChunk = /\/assets\/_subreddit_-[^/]+\.js$/

async function pendingRefresh(t) {
  const pending = Promise.withResolvers()
  const { page, open, calls } = await fixture(t, n => n === 2 ? pending.promise : rows(45, n === 1 ? 'sky' : 'fresh'), true)
  await page.setViewportSize({ width: 390, height: 844 })
  // Deliver the old response even if the transport ignores cancellation.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    window.fetch = (input, options) => String(input).includes('/best.json') ? original(input) : original(input, options)
  })
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  const started = page.waitForRequest('**/best.json*')
  await page.locator('.refresh-seg').tap()
  const request = await started
  await page.waitForSelector('.refresh')
  const header = await page.locator('header').boundingBox()
  const notice = await page.locator('.refresh').boundingBox()
  assert.ok(notice.y >= header.y + header.height, 'refresh notice must clear toolbar controls')
  async function finish(posts = rows(45, 'late')) {
    pending.resolve(posts)
    await (await request.response()).finished()
    await afterPaint(page)
    assert.equal(await page.locator('.refresh').count(), 0)
  }
  return { page, calls, finish }
}

test('[A1] a late refresh preserves the focused search draft and its submission', async t => {
  const { page, calls, finish } = await pendingRefresh(t)
  await page.getByRole('button', { name: '在版块内搜索' }).tap()
  const field = page.locator('#searchbar')
  await field.fill('blue sky')
  await finish()
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
  assert.equal(await field.inputValue(), 'blue sky')
  await field.press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="fresh0"]')
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null, null, 'blue sky'])
})

test('[A1 A4] a late refresh with identical posts preserves the report switch and the next tap', async t => {
  const { page, calls, finish } = await pendingRefresh(t)
  await page.getByRole('button', { name: '换帖测量' }).tap()
  const toggle = page.getByRole('switch')
  await toggle.tap()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await finish(rows(45))
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await toggle.tap()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await page.getByRole('button', { name: '关闭报告' }).tap()
  await page.locator('#card-1 .img').tap()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(calls.length, 2)
})

test('[A1 A3] a late refresh cannot replace an open viewer or its current post', async t => {
  const { page, calls, finish } = await pendingRefresh(t)
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await finish()
  assert.equal(await page.locator('[data-photo].visible[alt="sky1"]').count(), 1)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky1')
  await page.goBack()
  await page.waitForSelector('#card-1[data-returned] .img:focus')
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(calls.length, 2)
})

test('leaving search before a late refresh keeps the scroll position and allows another refresh', async t => {
  const { page, calls, finish } = await pendingRefresh(t)
  await page.evaluate(() => scrollTo(0, 1200))
  await page.waitForSelector('#card-4 .shown')
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#searchbar', { state: 'detached' })
  await finish()
  assert.equal(await page.evaluate(() => scrollY), 1200)
  assert.equal(await page.locator('#card-4 img[alt="sky4"]').count(), 1)
  assert.equal(await page.getByText('已刷新', { exact: true }).count(), 0)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-0 img.shown[alt="fresh0"]')
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.equal(calls.length, 3)
})

test('[A1 A3] a late refresh cannot interrupt the first viewer import', async t => {
  const { page, finish } = await pendingRefresh(t)
  const viewer = await delayChunk(t, page)
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('.masonry[aria-busy="true"]')
  await finish()
  assert.equal(await page.locator('.masonry[aria-busy="true"]').count(), 1)
  viewer.finish()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
})

test('the delayed viewer message follows the most recently tapped media type', async t => {
  const posts = rows(60)
  posts[0].data.url = 'https://images.example/clip.mp4'
  const { page, open } = await fixture(t, () => posts, true)
  const viewer = await delayChunk(t, page)
  await page.route('**/clip.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').tap()
  await page.getByText('正在打开视频…').waitFor()
  assert.equal(await page.getByText('正在打开图片…').count(), 0)
  await page.locator('#card-1 .img').tap()
  await page.getByText('正在打开图片…').waitFor()
  assert.equal(await page.getByText('正在打开视频…').count(), 0)
  await page.locator('#card-0 .img').tap()
  viewer.finish()
  await page.waitForSelector('.overlay video')
  assert.equal(await page.locator('.opening').count(), 0)
})

test('navigation loads the viewer on demand and discards a late open after changing sort', async t => {
  const { page, open, calls } = await fixture(t, (_, url) =>
    rows(60, url.pathname.endsWith('/new.json') ? 'moon' : 'sky'))
  const viewer = await delayChunk(t, page)
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  assert.equal(viewer.requests, 0)
  await page.locator('#card-0 .img').click()
  await page.locator('.masonry[aria-busy="true"]').waitFor()
  assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
  await page.getByRole('tab', { name: '最新', exact: true }).click()
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="moon1"]')
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  assert.equal(viewer.requests, 1)
  assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
  assert.equal(calls.length, 2)
})

test('navigation keeps one pending related request across a viewer round trip and a search', async t => {
  const { page, open, calls } = await fixture(t, (_, url) =>
    rows(60, url.searchParams.has('q') ? 'moon' : 'sky'))
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  t.after(() => finish())
  const requests = []
  await page.route('**/related.json*', async route => {
    requests.push(route.request().url())
    await pending
    await route.fulfill({ json: { names: ['stars'] } })
  })
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('moon')
  await page.locator('#searchbar').press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  finish()
  await page.getByRole('button', { name: '相关版块' }).click()
  await page.locator('.related-row').getByText('stars', { exact: false }).waitFor()
  assert.equal(requests.length, 1)
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null, 'moon'])
})

test('[A3] navigation cancels a pending viewer with Escape without leaving a history entry', async t => {
  const { page, open, calls } = await fixture(t)
  const { finish } = await delayChunk(t, page)
  await open()
  await page.waitForSelector('#card-0 .shown')
  const before = await page.evaluate(() => history.length)
  const requested = page.waitForRequest(viewerChunk)
  await page.locator('#card-0 .img').press('Enter')
  await requested
  await page.keyboard.press('Escape')
  await page.locator('.masonry[aria-busy="false"]').waitFor()
  const loaded = page.waitForResponse(viewerChunk)
  finish()
  await loaded
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => history.length), before)
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(calls.length, 1)
})

test('navigation keeps search visible while its history scrolls independently', async t => {
  const { page, open, calls } = await fixture(t)
  await page.addInitScript(() => {
    const terms = Array.from({ length: 30 }, (_, i) => 'sky ' + i)
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(terms))
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 700))
  const dialog = page.locator('dialog[open]')
  for (let i = 0; i < 3; i++) {
    await page.keyboard.press('/')
    await page.waitForSelector('#searchbar:focus')
    await dialog.locator('li').last().scrollIntoViewIfNeeded()
    assert.ok(await dialog.evaluate(el => {
      const bar = el.querySelector('header').getBoundingClientRect()
      return el.scrollTop > 0 && bar.top === el.getBoundingClientRect().top && bar.height > 0
    }))
    await page.keyboard.press('Escape')
    await dialog.waitFor({ state: 'detached' })
    assert.equal(await page.evaluate(() => scrollY), 700)
  }
  assert.equal(calls.length, 1)
})

test('navigation keeps a usable feed when the viewer chunk is unavailable', async t => {
  const { page, open, calls } = await fixture(t)
  await page.route(viewerChunk, route => route.fulfill({ status: 503, body: '' }))
  await open()
  await page.waitForSelector('#card-0 .shown')
  const before = await page.evaluate(() => history.length)
  await page.locator('#card-0 .img').click()
  await page.getByText('查看器加载失败', { exact: true }).waitFor()
  assert.equal(await page.evaluate(() => history.length), before)
  assert.equal(await page.locator('.masonry').getAttribute('aria-busy'), 'false')
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  assert.equal(calls.length, 1)
})

test('navigation keeps the visit when resubmitting an equivalent search URL', async t => {
  const { page, calls } = await fixture(t)
  await page.goto(origin + '/redditMatrix/r/space/?q=night+sky')
  await page.waitForSelector('#card-0 .shown')
  const visit = () => page.evaluate(() => [history.length, history.state?.rmFeed])
  const before = await visit()
  assert.ok(before[1])
  await page.keyboard.press('/')
  const field = page.locator('#searchbar')
  assert.equal(await field.inputValue(), 'night sky')
  await field.press('Enter')
  await field.waitFor({ state: 'detached' })
  assert.deepEqual(await visit(), before)
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.keyboard.press('Escape')
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.waitForFunction(() => !history.state?.rmLightbox)
  assert.equal(await page.evaluate(() => history.state.rmFeed), before[1])
  assert.equal(calls.length, 1)
})

test('navigation restores different visits to the same URL across a history jump', async t => {
  const { page, open, calls } = await fixture(t, (_, url) =>
    rows(75, url.searchParams.has('q') ? 'moon' : url.pathname.endsWith('/new.json') ? 'sun' : 'sky'))
  await open()
  await page.waitForSelector('#card-0 .shown')
  const first = await page.evaluate(() => history.state.rmFeed)
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.waitForFunction(() => scrollY === 1200)
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('moon')
  await page.locator('#searchbar').press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.locator('.query').click()
  await page.waitForFunction(() => scrollY === 1200)
  await page.getByRole('tab', { name: '最新', exact: true }).press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="sun0"]')
  const second = await page.evaluate(() => history.state.rmFeed)
  assert.notEqual(first, second)
  await page.evaluate(() => history.go(-2))
  await page.waitForFunction(id => history.state?.rmFeed === id && scrollY === 1200, first)
  assert.equal((await page.innerText('.sort.active')).trim(), '最佳')
  await page.waitForSelector('#card-8 img.shown[alt="sky8"]')
  await page.evaluate(() => history.go(2))
  await page.waitForFunction(id => history.state?.rmFeed === id && scrollY === 0, second)
  await page.waitForSelector('#card-0 img.shown[alt="sun0"]')
  assert.equal((await page.innerText('.sort.active')).trim(), '最新')
  assert.equal(calls.length, 3)
})

test('navigation preserves a search draft typed before the feed module arrives', async t => {
  const { page, calls } = await fixture(t, (_, url) => rows(60, url.searchParams.has('q') ? 'moon' : 'sky'))
  const feed = await delayChunk(t, page, feedChunk)
  await page.goto(origin + '/redditMatrix/r/space', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '在版块内搜索', exact: true }).click()
  const field = page.locator('#searchbar')
  await field.fill('night sky')
  assert.equal(calls.length, 0)
  feed.finish()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
  assert.equal(await field.inputValue(), 'night sky')
  await field.press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null, 'night sky'])
})

test('navigation Forward gives the cached viewer exclusive keyboard focus', async t => {
  const { page, open, calls } = await fixture(t)
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('draft')
  await page.goForward()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.ok(await page.locator('.overlay').evaluate(el => el.contains(document.activeElement)))
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await page.keyboard.press('Escape')
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '换帖测量' }).click()
  await page.getByRole('switch').waitFor()
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.ok(await page.locator('.overlay').evaluate(el => el.contains(document.activeElement)))
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.waitForSelector('#card-1 .img:focus')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(calls.length, 1)
})

test('navigation cancels a pending viewer even when a local jump finishes first', async t => {
  const { page, open, calls } = await fixture(t)
  const viewer = await delayChunk(t, page)
  await open()
  const requested = page.waitForRequest(viewerChunk)
  await page.locator('#card-0 .img').click()
  await requested
  await page.locator('.scroll-btn').click()
  await page.waitForFunction(() => scrollY > 0 && scrollY + innerHeight === document.documentElement.scrollHeight)
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await page.locator('.masonry[aria-busy="false"]').waitFor()
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => history.state?.rmLightbox), undefined)
  assert.equal(await page.evaluate(() => document.documentElement.scrollHeight - innerHeight - scrollY), 0)
  assert.equal(calls.length, 1)
})

async function coldViewer(t, page, open) {
  const viewer = await delayChunk(t, page)
  await open()
  await page.waitForSelector('#card-0 .shown')
  // Let the initial image requests finish before tearing down this document.
  // WebKit can report interrupted fixture responses as access control errors.
  await page.waitForLoadState('networkidle')
  // Seed the actual session state without warming the module cache on WebKit.
  const visit = await page.evaluate(() => {
    history.pushState({ ...history.state, rmLightbox: 't3_sky0' }, '')
    return history.state.rmFeed
  })
  const requested = page.waitForRequest(viewerChunk)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await requested
  return { viewer, visit }
}

test('changing sort cancels a cold viewer restore even when the photo is in the new list', async t => {
  const { page, open, calls } = await fixture(t, (_, url) =>
    url.pathname.endsWith('/new.json') ? [...rows(10, 'new'), ...rows(60)] : rows(60))
  const { viewer, visit } = await coldViewer(t, page, open)
  await page.getByRole('tab', { name: '最新', exact: true }).click()
  await page.waitForSelector('#card-0 img.shown[alt="new0"]')
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await page.locator('.masonry[aria-busy="false"]').waitFor()
  await page.waitForFunction(() => !history.state?.rmLightbox)
  assert.equal(await page.evaluate(() => history.state.rmFeed), visit)
  assert.equal(await page.locator('.overlay').count(), 0)
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  assert.equal(calls.length, 3)
})

test('navigation search cancels a cold viewer restore and consumes only its history entry', async t => {
  const { page, open, calls } = await fixture(t)
  const { viewer, visit } = await coldViewer(t, page, open)
  await page.getByRole('button', { name: '在版块内搜索' }).click()
  await page.locator('#searchbar').fill('draft')
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await page.waitForFunction(() => !history.state?.rmLightbox)
  assert.equal(await page.locator('#searchbar:focus').inputValue(), 'draft')
  await page.keyboard.press('Escape')
  await page.locator('#searchbar').waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => history.state.rmFeed), visit)
  assert.equal(await page.locator('.overlay').count(), 0)
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  assert.equal(calls.length, 2)
})

test('navigation discards an early draft when the visit changes before mount', async t => {
  const { page, calls } = await fixture(t)
  const feed = await delayChunk(t, page, feedChunk)
  await page.goto(origin + '/redditMatrix/r/space', { waitUntil: 'domcontentloaded' })
  await page.getByRole('button', { name: '在版块内搜索', exact: true }).click()
  await page.locator('#searchbar').fill('moon')
  await page.locator('#searchbar').press('Enter')
  await page.waitForSelector('.query')
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('draft')
  // WebKit can wait for the delayed module before firing load.
  await page.goBack({ waitUntil: 'commit' })
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await page.locator('.query').waitFor()
  await page.goBack({ waitUntil: 'commit' })
  await page.locator('.query').waitFor({ state: 'detached' })
  feed.finish()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null])
})

test('[A8] navigation Back closes search or the report before leaving the feed', async t => {
  const { page, calls } = await fixture(t)
  await page.goto(homeUrl())
  await page.fill(homeInput, 'space')
  await page.press(homeInput, 'Enter')
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('draft')
  await page.goBack()
  await page.locator('#searchbar').waitFor({ state: 'detached' })
  // Closing the layer precedes the asynchronous history restore.
  await page.waitForURL(/\/r\/space\/?$/)
  await page.waitForFunction(() => scrollY === 1200)
  // scrollY changes before the scroll event. Observe the bar hiding before
  // reversing, or the browser can coalesce both scrolls into one downward move.
  await page.waitForSelector('header.hidden')
  await page.evaluate(() => window.scrollBy(0, -80))
  await page.waitForSelector('header:not(.hidden)')
  const cardTop = await page.locator('#card-8').evaluate(el => el.getBoundingClientRect().top)
  await page.getByRole('button', { name: '换帖测量' }).click()
  await page.getByRole('switch').waitFor()
  await page.goBack()
  await page.locator('dialog[open]').waitFor({ state: 'detached' })
  await page.waitForURL(/\/r\/space\/?$/)
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.ok(Math.abs(await page.locator('#card-8').evaluate(el => el.getBoundingClientRect().top) - cardTop) < 80)
  await page.goBack()
  await page.waitForSelector(homeInput)
  assert.equal(calls.length, 1)
})

for (const layer of ['search', 'report']) {
  test('[A1 A8] Forward to a different feed takes over an open ' + layer, async t => {
    const { page, open, calls } = await fixture(t, (_, url) => rows(60, url.searchParams.get('q') || 'sky'), true)
    await open()
    await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
    await searchFor(page, 'moon')
    await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
    const target = await page.evaluate(() => history.state.rmFeed)
    await page.goBack()
    await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
    if (layer === 'search') {
      await page.keyboard.press('/')
      await page.locator('#searchbar').fill('draft')
    } else {
      await page.getByRole('button', { name: '换帖测量' }).tap()
      await page.getByRole('switch').waitFor()
    }
    await page.goForward()
    await page.waitForSelector('dialog[open]', { state: 'detached' })
    assert.equal(new URL(page.url()).searchParams.get('q'), 'moon')
    assert.equal(await page.evaluate(() => history.state.rmFeed), target)
    assert.deepEqual(await page.locator('.query span').allTextContents(), ['moon'])
    await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible[alt="moon0"]')
    assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_moon0')
    await page.goBack()
    await page.waitForSelector('#card-0 .img:focus')
    await page.goBack()
    await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
    assert.equal(calls.length, 2)
  })
}

test('navigation Back from search keeps a forward lightbox entry', async t => {
  const { page, calls } = await fixture(t)
  await page.goto(homeUrl())
  await page.fill(homeInput, 'space')
  await page.press(homeInput, 'Enter')
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('draft')
  await page.goBack()
  await page.locator('#searchbar').waitFor({ state: 'detached' })
  await page.waitForSelector('#card-0 .shown')
  await page.waitForURL(/\/r\/space\/?$/)
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.keyboard.press('Escape')
  await page.locator('.overlay').waitFor({ state: 'detached' })
  assert.equal(calls.length, 1)
})

test('navigation saves the background scroll position when Back skips the open viewer', async t => {
  const { page, open, calls } = await fixture(t, (_, url) => rows(70, url.searchParams.get('q') || 'sky'))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 700))
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('moon')
  await page.locator('#searchbar').press('Enter')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.locator('#card-8 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.evaluate(() => history.go(-2))
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await page.waitForFunction(() => scrollY === 700)
  await page.goForward()
  await page.waitForSelector('#card-8 img.shown[alt="moon8"]')
  await page.waitForFunction(() => scrollY === 1200)
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(calls.length, 2)
})

test('navigation opening then dismissing search invalidates an earlier viewer import', async t => {
  const { page, open, calls } = await fixture(t)
  const viewer = await delayChunk(t, page)
  await open()
  const requested = page.waitForRequest(viewerChunk)
  await page.locator('#card-0 .img').click()
  await requested
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.locator('.masonry[aria-busy="false"]').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => history.state?.rmLightbox), undefined)
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(calls.length, 1)
})

test('navigation restores an offscreen viewer target even when the grid kept its card mounted', async t => {
  const { page, open, calls } = await fixture(t)
  await open()
  const card = page.locator('#card-19 .img')
  await card.click()
  await page.waitForSelector('[data-photo].visible[alt="sky19"]')
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForSelector('#card-0 .shown')
  assert.ok(await card.evaluate(el => el.getBoundingClientRect().top >= innerHeight))
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky19"]')
  await page.goBack()
  await page.waitForSelector('#card-19 .img:focus')
  await page.waitForFunction(() => {
    const rect = document.activeElement.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= innerHeight
  })
  assert.equal(calls.length, 1)
})

test('navigation reads the last cached destination before saving the departing feed', async t => {
  const { page, open, calls } = await fixture(t, (_, url) =>
    rows(60, url.searchParams.get('q') || 'sky'))
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  await page.evaluate(() => window.scrollTo(0, 1200))
  await page.waitForFunction(() => scrollY === 1200)
  for (let i = 1; i <= 6; i++) {
    await searchFor(page, 'moon' + i)
    await page.waitForSelector('#card-0 img.shown[alt="moon' + i + '0"]')
  }
  assert.equal(calls.length, 7)
  // Saving search 6 now evicts the original visit from the six-entry cache.
  await page.evaluate(() => history.go(-6))
  await page.waitForSelector('#card-8 img.shown[alt="sky8"]')
  assert.equal(await page.evaluate(() => scrollY), 1200)
  assert.equal(calls.length, 7)
})

test('report loading moves keyboard focus into the loaded sheet', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.getByRole('button', { name: '换帖测量' }).press('Enter')
  await page.getByRole('switch').waitFor()
  assert.equal(await page.evaluate(() => !!document.activeElement.closest('dialog')), true)
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  assert.equal(await page.getByRole('button', { name: '换帖测量' }).evaluate(el => document.activeElement === el), true)
})

test('a stale quick copy error cannot cover a newer report', async t => {
  const { page } = await fixture(t, undefined, true)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => new Promise((resolve, reject) => { window.rejectCopy = reject }) }
    })
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.locator('.brief').tap()
  await page.locator('.diagnostics').getByText('复制').tap()
  await page.getByText('查看报告').tap()
  const report = page.getByRole('dialog', { name: '换帖测量' })
  await report.getByRole('button', { name: '关闭报告' }).waitFor()
  await page.evaluate(() => window.rejectCopy(new Error('blocked')))
  await afterPaint(page)
  assert.equal(await page.locator('.manual-copy').count(), 0)
  await page.keyboard.press('Escape')
  await report.waitFor({ state: 'detached' })
  await page.waitForSelector('.overlay')
})

test('[A1 A8] Forward out of a search draft restores the target feed at its own reading depth', async t => {
  const { page, open, calls } = await fixture(t, (_, url) => rows(160, url.searchParams.get('q') || 'sky'), true)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 6000))
  await page.waitForSelector('#card-36 .shown[alt="sky36"]')
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 .shown[alt="moon0"]')
  await page.evaluate(() => scrollTo(0, 400))
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-36 .shown[alt="sky36"]')
  await page.waitForFunction(() => scrollY === 6000)
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('draft')
  await page.goForward()
  await page.waitForSelector('dialog[open]', { state: 'detached' })
  await page.waitForSelector('.query')
  await afterPaint(page)
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 400)
  await page.waitForSelector('#card-4 .shown[alt="moon4"]')
  assert.equal(calls.length, 2)
})

test('[A1 A2 A8] a new Home key overrides deferred search scroll correction', async t => {
  const { page, open, calls } = await fixture(t, () => rows(160))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 6000))
  await page.waitForSelector('#card-36 .shown')
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('draft')
  await page.evaluate(() => {
    const frame = window.requestAnimationFrame
    const queued = []
    window.requestAnimationFrame = callback => queued.push(callback)
    window.resumeFrames = () => {
      window.requestAnimationFrame = frame
      for (const fn of queued) frame(fn)
    }
  })
  await page.keyboard.press('Escape')
  await page.waitForSelector('dialog[open]', { state: 'detached' })
  await page.keyboard.press('Home')
  // WebKit can still be animating Home when a second scrollTo runs.
  // Keep the app's correction queued until the native scroll has finished.
  await page.waitForFunction(() => scrollY === 0, undefined, { polling: 20 })
  await page.evaluate(() => window.resumeFrames())
  await afterPaint(page)
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 0)
  await page.waitForSelector('#card-0 .shown')
  assert.equal(calls.length, 1)
})

for (const next of ['photo', 'link', 'report']) {
  test('[A1 A3 A8] pending clipboard feedback yields to a newer ' + next, async t => {
    const { page } = await fixture(t, undefined, true)
    await page.addInitScript(() => {
      window.pendingCopies = []
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: () => new Promise((resolve, reject) => { window.pendingCopies.push({ resolve, reject }) }) }
      })
    })
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible')
    await page.locator('.brief').tap()
    const quick = page.locator('.diagnostics').getByText('复制', { exact: true })
    if (next === 'report') await page.keyboard.press('c')
    else await quick.tap()
    if (next === 'photo') {
      await page.keyboard.press('ArrowDown')
      await page.waitForSelector('[data-photo].visible[alt="sky1"]')
    } else {
      if (next === 'link') await page.keyboard.press('c')
      else await quick.tap()
      await page.evaluate(() => window.pendingCopies[1].resolve())
      await page.getByText(next === 'link' ? '已复制链接' : '已复制测量结果').waitFor()
    }
    await page.evaluate(result => {
      if (result === 'report') window.pendingCopies[0].resolve()
      else window.pendingCopies[0].reject(new Error('late rejection'))
    }, next)
    await afterPaint(page)
    assert.equal(await page.locator('dialog[open]').count(), 0)
    assert.equal(await page.getByText('已复制链接').count(), Number(next === 'link'))
    assert.equal(await page.getByText('已复制测量结果').count(), Number(next === 'report'))
  })
}

for (const source of ['measurement', 'link']) {
  test('[A3 A8] rapid Back and Forward never revives a pending copy from ' + source, async t => {
    const { page } = await fixture(t, undefined, true)
    await page.addInitScript(() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => new Promise((_resolve, reject) => { window.rejectOld = reject }) }
    }))
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible')
    if (source === 'link') await page.keyboard.press('c')
    else {
      await page.locator('.brief').tap()
      await page.locator('.diagnostics').getByText('复制', { exact: true }).tap()
    }
    await interruptRestore(page)
    await page.waitForSelector('[data-photo].visible')
    await afterPaint(page)
    await page.evaluate(() => window.rejectOld(new Error('obsolete')))
    await afterPaint(page)
    assert.equal(await page.locator('dialog[open], .toast').count(), 0)
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  })
}

for (const restore of [false, true]) {
  test('[A1 A2 A3 A8] opening related communities cancels a pending viewer ' + (restore ? 'restore' : 'tap'), async t => {
    const { page, open, calls } = await fixture(t, () => rows(60), true)
    await page.route('**/related.json*', route => route.fulfill({ json: { names: ['moon'] } }))
    const viewer = restore ? (await coldViewer(t, page, open)).viewer : await delayChunk(t, page)
    if (!restore) {
      await open()
      await page.locator('#card-0 .img').tap()
    }
    await page.waitForSelector('.opening')
    const length = await page.evaluate(() => history.length)
    const button = page.getByRole('button', { name: '相关版块' })
    if (restore) await button.press('Enter')
    else await button.tap()
    await page.waitForSelector('.related-row')
    const loaded = page.waitForResponse(viewerChunk)
    viewer.finish()
    await (await loaded).finished()
    await page.locator('.masonry[aria-busy=false]').waitFor()
    await afterPaint(page)
    assert.equal(await page.locator('.overlay').count(), 0)
    assert.equal(await page.evaluate(() => history.length), length)
    assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
    assert.equal(await page.locator('.related-row button').count(), 1)
    if (restore) assert.equal(await page.locator('.related-row button:focus').count(), 1)
    await page.keyboard.press('Escape')
    await page.waitForSelector('.related-seg:focus')
    assert.equal(calls.length, restore ? 2 : 1)
  })
}

// The normal CI build has no external parser. When supplied, test its own
// listing JSON end to end, including how it persists and reads each cursor.
async function moonSearch(t, reply) {
  const { page, open } = await fixture(t)
  const requests = []
  const adapter = process.env.MATRIX_PARSER && searchAdapter(reply)
  // Model a proxy that finishes its own work even after the caller aborts.
  await page.addInitScript(() => {
    const original = window.fetch.bind(window)
    window.fetch = (input, options) => String(input).includes('/search.json') ? original(input) : original(input, options)
  })
  await page.route('https://i.redd.it/*', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="blue"/></svg>'
  }))
  await page.route('**/search.json*', async route => {
    const url = new URL(route.request().url())
    const after = url.searchParams.get('after'), ref = url.searchParams.get('rm_page')
    requests.push([after, ref])
    if (adapter) {
      const result = await adapter.request(url)
      return result?.data ? route.fulfill({ json: result }) : route.fulfill({ status: result?.status || 502 })
    }
    const answer = ref === 'end' ? { names: [] } : await reply(after ? ref : null, url.searchParams.get('sort'))
    if (typeof answer === 'number') return route.fulfill({ status: answer })
    const children = answer.names.map(name => ({
      data: { name: 't3_' + name, title: name, url: 'https://images.example/' + name + '.svg' }
    }))
    return route.fulfill({ json: { data: { children, rm_page: children.length ? answer.next || 'end' : null } } })
  })
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  return { page, requests }
}

const moonPage = (label, next) => ({
  names: Array.from({ length: 60 }, (_, i) => i === 59 ? 'last' : label + i), next
})

for (const second of ['end', 'different']) {
  test('[A1 A7 A8] search snapshots restore their own next page across Back and Forward · ' + second, async t => {
    const answers = [moonPage('first', 'orbit'), moonPage('second', second === 'end' ? '' : 'eclipse')]
    const { page, requests } = await moonSearch(t, cursor => cursor ? moonPage(cursor) : answers.shift())
    const visit = () => page.evaluate(() => history.state.rmFeed)
    await searchFor(page, 'moon')
    await page.waitForSelector('#card-0 img.shown[alt="first0"]')
    const first = await visit()
    await page.locator('.query').click()
    await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
    await searchFor(page, 'moon')
    await page.waitForSelector('#card-0 img.shown[alt="second0"]')
    const other = await visit()
    assert.notEqual(first, other)
    await page.evaluate(() => history.go(-2))
    await page.waitForSelector('#card-0 img.shown[alt="first0"]')
    assert.equal(await visit(), first)
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
    await page.waitForSelector('#card-60 img.shown, .foot.note')
    assert.equal(await page.evaluate(() =>
      document.querySelector('#card-60 img.shown')?.alt ?? document.querySelector('.foot.note')?.textContent
    ), 'orbit0')
    await page.evaluate(() => history.go(2))
    await page.waitForSelector('#card-0 img.shown[alt="second0"]')
    assert.equal(await visit(), other)
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
    if (second === 'end') await page.getByText('已经到底了 · 共 60 张').waitFor()
    else await page.waitForSelector('#card-60 img.shown[alt="eclipse0"]')
    assert.deepEqual(requests.map(([after]) => after), [null, null, 't3_last', 't3_last'])
    assert.notEqual(requests[2][1], requests[3][1])
  })
}

test('[A1 A7 A8] search snapshots keep the accepted continuation after cancelling a refresh', async t => {
  const late = Promise.withResolvers()
  const answers = [moonPage('first', 'orbit'), late.promise]
  const { page, requests } = await moonSearch(t, cursor => cursor ? moonPage(cursor) : answers.shift())
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 img.shown[alt="first0"]')
  const entry = await page.evaluate(() => history.state.rmFeed)
  const started = page.waitForRequest('**/search.json*')
  await page.locator('.refresh-seg').click()
  const request = await started
  await page.waitForSelector('.refresh')
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.waitForSelector('.refresh', { state: 'detached' })
  late.resolve(moonPage('late', 'eclipse'))
  await (await request.response()).finished()
  await page.keyboard.press('Escape')
  await page.waitForSelector('#searchbar', { state: 'detached' })
  assert.equal(await page.evaluate(() => history.state.rmFeed), entry)
  await page.waitForSelector('#card-0 img.shown[alt="first0"]')
  // Let the search layer finish restoring its own scroll position first.
  await afterPaint(page)
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight))
  await page.waitForSelector('#card-59 img.shown')
  await afterPaint(page)
  assert.equal(requests.length, 2)
  await page.mouse.move(450, 320)
  await page.mouse.wheel(0, 150)
  await page.waitForSelector('#card-60 img.shown')
  assert.equal(await page.locator('#card-60 img.shown').getAttribute('alt'), 'orbit0')
  assert.deepEqual(requests.map(([after]) => after), [null, null, 't3_last'])
})
