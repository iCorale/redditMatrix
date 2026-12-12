import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { build, preview } from 'vite'

let browser, server, origin, outDir
before(async () => {
  // A deployment previews its exact staging directory. Only delete a directory we created.
  const staging = process.env.MATRIX_TEST_BUILD
  if (!staging) outDir = await mkdtemp(join(tmpdir(), 'rm-browser-'))
  const config = { build: { outDir: staging || outDir }, logLevel: 'error' }
  if (!staging) await build(config)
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

async function fixture(t, listing = () => rows(60), touch = false, directory = []) {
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
    if (url.host === 'theporndude.com' && /^\/best-nsfw-reddit-sites\/?$/.test(url.pathname)) {
      return route.fulfill({ json: { names: directory } })
    }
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

test('community sorts follow Reddit and only Top has a time filter', async t => {
  const { page, calls, open } = await fixture(t, () => [])
  await open()
  const empty = page.getByText('这里没有可以显示的图片')
  await empty.waitFor()
  const labels = selector => page.locator(selector).evaluateAll(items => items.map(el => el.innerText.trim()))
  assert.deepEqual(await labels('.sort'), ['最佳', '热门', '新', '最受欢迎', '热度增加'])
  assert.deepEqual(await labels('.sort.active'), ['最佳'])
  assert.equal(calls[0].pathname, '/r/space/best.json')
  assert.equal(calls[0].searchParams.has('t'), false)
  assert.equal(await page.locator('.ranges').count(), 0)

  await page.getByRole('tab', { name: '最受欢迎' }).click()
  await empty.waitFor()
  assert.deepEqual(await labels('.range'), ['现在', '今天', '本周', '本月', '今年', '所有时间'])
  assert.deepEqual(await labels('.range.active'), ['今天'])
  assert.equal(calls[1].pathname, '/r/space/top.json')
  assert.equal(calls[1].searchParams.get('t'), 'day')
  for (const width of [320, 360, 375, 390, 414]) {
    await page.setViewportSize({ width, height: 720 })
    const overflow = await page.locator('.sorts, .ranges').evaluateAll(rows =>
      rows.map(row => row.scrollWidth - row.clientWidth))
    assert.deepEqual(overflow, [0, 0], 'overflow at ' + width + 'px')
  }

  const ranges = { 现在: 'hour', 本周: 'week', 本月: 'month', 今年: 'year', 所有时间: 'all' }
  for (const [name, range] of Object.entries(ranges)) {
    await page.getByRole('button', { name, exact: true }).click()
    await empty.waitFor()
    assert.equal(calls.at(-1).searchParams.get('t'), range)
  }
  const sorts = { 热度增加: 'rising', 热门: 'hot', 新: 'new', 最佳: 'best' }
  for (const [name, sort] of Object.entries(sorts)) {
    await page.getByRole('tab', { name, exact: true }).click()
    await empty.waitFor()
    assert.equal(calls.at(-1).pathname, '/r/space/' + sort + '.json')
    assert.equal(calls.at(-1).searchParams.has('t'), false)
    assert.equal(await page.locator('.ranges').count(), 0)
  }
})

test('old automatic defaults give way to Best and Today while manual choices survive reload', async t => {
  const { page, calls, open } = await fixture(t, () => [])
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:sort:space', 'hot')
    localStorage.setItem('redditMatrix:sort:moon', 'new')
    localStorage.setItem('redditMatrix:top-range', 'week')
  })
  const empty = page.getByText('这里没有可以显示的图片')
  await open()
  await empty.waitFor()
  assert.equal(calls[0].pathname, '/r/space/best.json')
  await page.getByRole('tab', { name: '最受欢迎' }).click()
  await empty.waitFor()
  assert.equal(calls.at(-1).searchParams.get('t'), 'day')
  await page.getByRole('button', { name: '本周' }).click()
  await empty.waitFor()
  await page.reload()
  await empty.waitFor()
  assert.equal(calls.at(-1).pathname, '/r/space/top.json')
  assert.equal(calls.at(-1).searchParams.get('t'), 'week')
  await page.getByRole('tab', { name: '热门' }).click()
  await empty.waitFor()
  await page.goto(origin + '/redditMatrix/r/moon')
  await empty.waitFor()
  assert.equal(calls.at(-1).pathname, '/r/moon/new.json')
  await open()
  await empty.waitFor()
  assert.equal(calls.at(-1).pathname, '/r/space/hot.json')
  assert.equal(calls.length, 7)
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
    window.fetch = (input, options) => String(input).includes('/best.json')
      ? original(input) : original(input, options)
  })
  const initial = page.waitForRequest(request => request.url().includes('/best.json'))
  const late = page.waitForResponse(response => response.url().includes('/best.json'))
  await open()
  await initial
  try {
    await page.getByRole('tab', { name: '新', exact: true }).click()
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
    rows(60, url.pathname.endsWith('/new.json') ? 'new' : 'best'))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', {
      get() { throw new DOMException('Storage is disabled', 'SecurityError') }
    })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('tab', { name: '新', exact: true }).click()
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
  assert.equal(calls[0].pathname, '/r/space/best.json')
  await page.keyboard.press('/')
  await page.fill('#searchbar', '月球 / moon & sun')
  await page.dispatchEvent('#searchbar', 'keydown', { key: 'Enter', isComposing: true })
  assert.equal(await page.locator('#searchbar').count(), 1)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.query')
  await page.waitForSelector('#card-0 img.shown[alt="result0"]')
  assert.equal(calls.length, 2)
  assert.equal(calls[1].searchParams.get('q'), '月球 / moon & sun')
  assert.equal(calls[1].searchParams.get('sort'), 'best')
  assert.equal(calls[1].searchParams.has('t'), false)
  assert.equal(await page.locator('.ranges').count(), 0)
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
  await page.locator('.overlay').getByText('下一页未能载入', { exact: false }).waitFor()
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

test('history matches are local and clearing the query restores all terms', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['moon', 'stars']))
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  await page.getByText('stars', { exact: true }).waitFor()
  await page.fill('#searchbar', 'Mn')
  await page.waitForFunction(() => document.querySelectorAll('dialog .pick').length === 1)
  assert.equal(await page.locator('dialog .pick').innerText(), 'moon')
  await page.fill('#searchbar', '')
  await page.waitForFunction(() => document.querySelectorAll('dialog .pick').length === 2)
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

const homeUrl = () => origin + '/redditMatrix/'
const homeInput = 'input[aria-label="版块名或链接"]'
const recent = page => page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.subreddits') || '[]'))

test('home opens only complete subreddit links and preserves the filter after a visit', async t => {
  const { page, calls } = await fixture(t)
  await page.goto(homeUrl())
  await page.waitForSelector(homeInput)
  await page.keyboard.press('/')
  await page.waitForSelector(homeInput + ':focus')
  const input = page.locator(homeInput)
  for (const value of ['https://www.reddit.com/r/cats+dogs', 'https://example.org/reddit.com/r/cats',
    'https://reddit.com/r/space-photos', 'r/a', 'x'.repeat(22)]) {
    await input.fill(value)
    assert.equal(await page.locator('.go').count(), 0)
  }
  await input.fill('space')
  await input.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
  await input.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  assert.equal(await input.inputValue(), 'space')
  assert.equal(calls.length, 0)
  const url = 'https://www.reddit.com/r/Space/comments/1234/sky/?share=1'
  await input.fill(url)
  await input.press('Enter')
  await page.waitForSelector('#card-0 .shown')
  await page.goBack()
  await page.waitForSelector('.cover')
  assert.equal(await input.inputValue(), url)
  assert.deepEqual(await recent(page), ['space'])
  await page.locator('.clear').click()
  assert.equal(await input.inputValue(), '')
  assert.equal(await page.locator('.arrow').count(), 0)
})

test('failed or empty visits do not create history and a successful retry records a direct visit', async t => {
  const { page, open } = await fixture(t, n => [[], 502, rows(60)][n - 1])
  await open()
  await page.getByText('这里没有可以显示的图片').waitFor()
  assert.equal(await page.locator('.scroll-btn').count(), 0)
  assert.deepEqual(await recent(page), [])
  await page.reload()
  await page.getByText('没有读到列表').waitFor()
  assert.equal(await page.locator('.scroll-btn').count(), 0)
  assert.deepEqual(await recent(page), [])
  await page.mouse.wheel(0, 120)
  await page.waitForSelector('#card-0 .shown')
  assert.deepEqual(await recent(page), ['space'])
})

test('recent covers use the first post picture and stay when history is removed', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    if (sessionStorage.getItem('seeded')) return
    sessionStorage.setItem('seeded', '1')
    localStorage.setItem('CapacitorStorage.covers', JSON.stringify({ cats: 'https://images.example/old.gif' }))
    localStorage.setItem('CapacitorStorage.subreddits', JSON.stringify(['Cats', ' cats ', 'cats']))
    localStorage.setItem('CapacitorStorage.avatars', JSON.stringify({ cats: { image: '', updated: 1 } }))
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('[aria-label="回到首页"]').click()
  const cover = page.locator('.cover[title="r/space"] img')
  await cover.waitFor()
  assert.equal(await cover.getAttribute('src'), 'https://images.example/sky0.svg')
  assert.equal(await page.locator('.cover[title="r/cats"] img').getAttribute('src'), 'https://images.example/old.gif')
  assert.equal(await page.evaluate(() => localStorage.getItem('CapacitorStorage.avatars')), null)
  assert.deepEqual(await recent(page), ['space', 'cats'])
  await page.reload()
  await cover.waitFor()
  await page.locator('.edit').click()
  await page.locator('[aria-label="移除 r/space"]').click()
  assert.deepEqual(await recent(page), ['cats'])
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.covers')))
  assert.equal(stored.space, 'https://images.example/sky0.svg')
  await page.getByText('撤销').click()
  await cover.waitFor()
  assert.deepEqual(await recent(page), ['space', 'cats'])
})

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

async function searchFor(page, text) {
  await page.keyboard.press('/')
  const input = page.locator('#searchbar')
  await input.fill(text)
  await input.press('Enter')
  await page.waitForSelector('.query')
}

test('UX search locks the background, selects the query and restores each history entry', async t => {
  const { page, calls, open } = await fixture(t, (_, url) => rows(60, url.searchParams.get('q') || 'sky'))
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 2400))
  await page.waitForSelector('#card-16 .shown')
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.mouse.move(220, 30)
  await page.mouse.wheel(0, 600)
  await page.waitForTimeout(120)
  assert.equal(await page.evaluate(() => scrollY), 2400)
  await page.keyboard.press('Escape')
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  assert.equal(await page.evaluate(() => scrollY), 0)
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  assert.deepEqual(await page.locator('#searchbar').evaluate(el =>
    [el.value, el.selectionStart, el.selectionEnd]), ['moon', 0, 4])
  await page.keyboard.press('Escape')
  await page.evaluate(() => window.scrollTo(0, 900))
  await page.goBack()
  await page.waitForSelector('#card-16 [aria-label="sky16"] .shown')
  await page.waitForFunction(() => scrollY === 2400)
  await page.goForward()
  await page.waitForFunction(() => scrollY === 900)
  await page.waitForSelector('header.hidden')
  await page.mouse.wheel(0, -80)
  await page.waitForSelector('header:not(.hidden)')
  await page.locator('.query').click()
  await page.waitForFunction(() => scrollY === 2400)
  assert.equal(calls.length, 2)
})

test('UX a short query fits the title on small and wide screens', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 .shown')
  for (const width of [320, 375, 900, 1440]) {
    await page.setViewportSize({ width, height: 720 })
    assert.ok(await page.locator('.query span').evaluate(el => el.scrollWidth <= el.clientWidth), String(width))
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
  }
})

test('UX returning from a related community restores the visible card and loaded pages', async t => {
  const { page, calls, open } = await fixture(t, (n, url) =>
    url.pathname.includes('/moon') ? rows(60, 'moon') : n === 1 ? rows(24) : rows(60, 'sun'))
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['moon'] } }))
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 2400))
  await page.waitForSelector('#card-24')
  await page.evaluate(() => window.scrollTo(0, 4250))
  await page.waitForSelector('#card-24 .shown')
  const top = await page.locator('#card-24').evaluate(el => el.getBoundingClientRect().top)
  await page.locator('.related-seg').click()
  await page.locator('.related-row button').click()
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  await page.goBack()
  await page.waitForSelector('#card-24 .shown')
  await page.waitForFunction(() => scrollY === 4250)
  assert.equal(await page.locator('#card-24').evaluate(el => el.getBoundingClientRect().top), top)
  assert.equal(calls.length, 3)
})

test('UX refresh keeps the old feed until a successful response', async t => {
  let resolve
  const pending = new Promise(done => { resolve = done })
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(60) : n === 2 ? pending : rows(60, 'new'))
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 1500))
  await page.waitForSelector('header.hidden')
  const active = page.locator('.sort.active')
  await active.press('Enter')
  await page.waitForSelector('.refresh')
  await active.press('Enter')
  assert.equal(await page.locator('#card-8 [aria-label="sky8"] .shown').count(), 1)
  resolve(502)
  await page.getByText('刷新失败，已保留原列表').waitFor()
  assert.equal(await page.evaluate(() => scrollY), 1500)
  assert.equal(await page.locator('#card-8 [aria-label="sky8"] .shown').count(), 1)
  assert.equal(calls.length, 2)
  await active.press('Enter')
  await page.getByText('已刷新', { exact: true }).waitFor()
  await page.waitForSelector('#card-0 [aria-label="new0"] .shown')
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.equal(calls.length, 3)
})

test('UX keyboard reveals the bar and closing the viewer focuses the last viewed card', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 800))
  await page.waitForSelector('header.hidden')
  await page.keyboard.press('Tab')
  assert.ok(await page.evaluate(() => document.activeElement.closest('header') &&
    document.activeElement.getBoundingClientRect().top >= 0))
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('[data-photo].visible')
  for (let i = 0; i < 18; i++) await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo][alt="sky18"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-18 .img:focus')
  await page.waitForFunction(() => scrollY > 2500)
  const y = await page.evaluate(() => scrollY)
  await page.keyboard.press('Tab')
  // Keyboard order follows the masonry column. The next card may scroll
  // slightly into view, but must not send the reader back to the first row.
  assert.ok(await page.evaluate(() => scrollY) >= y)
  assert.equal(await page.evaluate(() => document.activeElement.closest('[id^="card-"]')?.id), 'card-20')
  assert.equal(await page.evaluate(() => document.getAnimations().length), 0)
})

test('UX a missing photo after reload does not leave an extra Back step', async t => {
  const { page, calls } = await fixture(t, n => rows(60, n === 1 ? 'sky' : 'moon'))
  await page.goto(homeUrl())
  await page.fill(homeInput, 'space')
  await page.press(homeInput, 'Enter')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.reload()
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  await page.waitForFunction(() => !history.state?.rmLightbox)
  await page.goBack()
  await page.waitForSelector(homeInput)
  assert.equal(calls.length, 2)
})

const clip = (name, thumbnail) => ({ data: { name: 't3_' + name, title: name,
  url: 'https://images.example/' + name + '.mp4', width: 360, height: 640, thumbnail } })

test('UX multiple selection copies every original, preserving selection when permission fails', async t => {
  const { page, open } = await fixture(t, () =>
    [clip('sample'), clip('second', 'https://images.example/poster.svg'), ...rows(60)])
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) {
      if (!window.allowCopy) throw new Error('denied')
      window.copied = text
    } } })
  })
  await open()
  await page.locator('#card-0 .poster').getByText(/无封面/).waitFor()
  assert.equal(await page.locator('#card-0 .pending').count(), 0)
  await page.getByRole('button', { name: '多选', exact: true }).press('Enter')
  const copy = page.getByRole('button', { name: '复制链接' })
  assert.ok(await copy.isDisabled())
  await page.locator('#card-0 .img').press('Space')
  await page.locator('#card-1 .img').click()
  await page.locator('#card-2 .img').press('Enter')
  await copy.click()
  await page.getByText(/复制失败/).waitFor()
  assert.equal(await page.locator('.check').count(), 3)
  await page.evaluate(() => window.allowCopy = true)
  await copy.press('Enter')
  await page.waitForSelector('.check', { state: 'detached' })
  assert.equal(await page.evaluate(() => window.copied), [
    'https://images.example/sample.mp4', 'https://images.example/second.mp4',
    'https://images.example/sky0.svg'
  ].join('\n'))
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.locator('#card-0 .img').press('Enter')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '多选', exact: true }).waitFor()
  await page.waitForSelector('.check', { state: 'detached' })
})

test('UX a swipe to a full-screen clip restores controls and the timeline owns the arrow keys', async t => {
  const { page, open } = await fixture(t, () => [...rows(1), clip('sample'), ...rows(60, 'moon')], true)
  await page.setViewportSize({ width: 360, height: 640 })
  // Keep the media request pending and supply deterministic metadata without a codec dependency.
  await page.route('**/sample.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.touchscreen.tap(180, 320)
  await page.waitForSelector('.overlay.chrome-off')
  const layer = page.locator('.overlay')
  const touch = clientX => [{ clientX, clientY: 320, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: touch(300) })
  await layer.dispatchEvent('touchmove', { touches: touch(80) })
  await layer.dispatchEvent('touchend', { changedTouches: touch(80) })
  const video = page.locator('.overlay video')
  await video.evaluate(el => {
    Object.defineProperty(el, 'duration', { value: 8 })
    el.dispatchEvent(new Event('loadedmetadata'))
  })
  await page.waitForSelector('.overlay:not(.chrome-off) .close-btn')
  const slider = page.getByRole('slider')
  await slider.click()
  assert.ok(await slider.evaluate(el => el === document.activeElement))
  await page.keyboard.press('ArrowRight')
  assert.ok(Math.abs(Number(await slider.getAttribute('aria-valuenow')) - 5) < 0.1)
  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
})

test('UX rotation preserves the centre and replaces old zoom margins in both directions', async t => {
  const { page, open } = await fixture(t)
  const session = await page.context().newCDPSession(page)
  const resize = (width, height) => session.send('Emulation.setDeviceMetricsOverride',
    { width, height, deviceScaleFactor: 2, mobile: false })
  await resize(360, 740)
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.locator('[aria-label="1:1 原始大小"]').click()
  const centred = () => page.waitForFunction(() => {
    const { left, top, width, height } = document.querySelector('[data-photo]').getBoundingClientRect()
    return width === 600 && height === 450 && Math.abs(left + width / 2 - innerWidth / 2) < 1 &&
      Math.abs(top + height / 2 - innerHeight / 2) < 1
  })
  await centred()
  await resize(740, 360)
  await centred()
  await resize(360, 740)
  await centred()
})

test('UX recent covers load near the rail and skip an unreadable first image', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 360, height: 700 })
  await page.route('**/sky0.svg', route => route.fulfill({ status: 404 }))
  await page.addInitScript(() => {
    const names = Array.from({ length: 60 }, (_, i) => 'item' + i)
    localStorage.setItem('CapacitorStorage.subreddits', JSON.stringify(names))
    localStorage.setItem('CapacitorStorage.covers', JSON.stringify(Object.fromEntries(
      names.map(name => [name, 'https://images.example/' + name + '.svg']))))
  })
  await open()
  await page.waitForSelector('#card-0 .image-error')
  await page.waitForSelector('#card-1 .shown')
  await page.locator('[aria-label="回到首页"]').click()
  await page.waitForSelector('.cover[title="r/space"] img[src$="sky1.svg"]')
  const count = await page.locator('.cover img[src]').count()
  assert.ok(count > 1 && count < 10, String(count))
  await page.locator('.rail').evaluate(el => { el.scrollLeft = el.scrollWidth })
  await page.waitForSelector('.cover[title="r/item59"] img[src]')
})

test('UX low-contrast custom colours adapt to the theme and preserve the picker value', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  for (const scheme of ['深色', '浅色']) {
    await page.getByRole('radio', { name: scheme }).click()
    for (const hex of ['#000000', '#ffffff', '#f4f4f6', '#111114']) {
      const input = page.locator('input[type="color"]')
      await input.fill(hex)
      const ratios = await page.evaluate(() => {
        const css = getComputedStyle(document.documentElement)
        function l(property) {
          const [r, g, b] = css.getPropertyValue(property).trim().slice(1).match(/../g).map(channel => {
            const value = parseInt(channel, 16) / 255
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
        }
        const accent = l('--accent-color')
        return ['--background-color', '--on-accent', '--on-solid-accent'].map(name =>
          Math.max(l(name) / accent, accent / l(name)))
      })
      assert.ok(ratios.every(ratio => ratio >= 4.5), scheme + hex + ' ' + ratios)
      assert.equal(await input.inputValue(), hex)
    }
  }
})

test('UX a local jump explains insufficient space and never fetches another page', async t => {
  const { page, calls, open } = await fixture(t, () => rows(36))
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.locator('.scroll-btn').click()
  await page.waitForFunction(() => scrollY === innerHeight * 6)
  await page.locator('.scroll-btn').click()
  await page.getByText('可跳过的图片不足，继续滑动浏览').waitFor()
  assert.equal(calls.length, 1)
  assert.equal(await page.evaluate(() => scrollY), 3900)
})

test('UX history restores sort and range even after changing the search sort', async t => {
  const { page, calls, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('tab', { name: '最受欢迎' }).click()
  await page.getByRole('button', { name: '本周' }).click()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 1200))
  await searchFor(page, 'moon')
  await page.getByRole('tab', { name: '新', exact: true }).click()
  await page.waitForSelector('#card-0 .shown')
  const requested = calls.length
  await page.goBack()
  await page.waitForFunction(() => scrollY === 1200)
  assert.equal((await page.innerText('.sort.active')).trim(), '最受欢迎')
  assert.equal((await page.innerText('.range.active')).trim(), '本周')
  await page.goForward()
  await page.waitForSelector('.query')
  assert.equal((await page.innerText('.sort.active')).trim(), '新')
  assert.equal(calls.length, requested)
})

test('UX with motion enabled, the viewer restores focus before the closing animation finishes', async t => {
  const { page, open } = await fixture(t)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('[data-photo].visible')
  await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  assert.ok(await page.locator('#card-1 .img').evaluate(el => document.activeElement === el))
  await page.keyboard.press('Tab')
  await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
  assert.ok(await page.locator('#card-3 .img').evaluate(el => document.activeElement === el))
})

test('UX reload restores a matching ID even if the photo moved', async t => {
  const { page, calls, open } = await fixture(t, n => {
    const data = rows(60)
    if (n > 1) data.unshift(...rows(18, 'new'))
    return data
  })
  await open()
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  await page.reload()
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  await page.goBack()
  await page.waitForSelector('#card-19 .img:focus')
  await page.waitForFunction(() => {
    const rect = document.activeElement.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= innerHeight
  })
  await page.goForward()
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  assert.equal(calls.length, 2)
})

test('UX returning to a failed page preserves retry gating and the listing cursor', async t => {
  const { page, calls, open } = await fixture(t, n => [rows(2), 502, rows(60, 'moon'), []][n - 1])
  await open()
  await page.locator('.foot').getByText(/加载失败/).waitFor()
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  await page.goBack()
  await page.waitForSelector('#card-1 [aria-label="sky1"] .shown')
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await page.locator('#card-1 .img').click()
  await page.locator('.overlay').getByText(/下一页未能载入/).waitFor()
  assert.equal(calls.length, 3)
  await page.keyboard.press('ArrowRight')
  await page.locator('.overlay').getByText('已经是最后一张').waitFor()
  assert.equal(calls.length, 4)
  assert.equal(calls[3].searchParams.get('after'), 't3_sky1')
})

test('a transient storage read failure does not overwrite older visits', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    const key = 'CapacitorStorage.subreddits'
    localStorage.setItem(key, JSON.stringify(['moon', 'stars']))
    const read = Storage.prototype.getItem
    Storage.prototype.getItem = function (name) {
      if (name === key) {
        Storage.prototype.getItem = read
        throw Error('temporarily unavailable')
      }
      return read.call(this, name)
    }
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  assert.deepEqual(await recent(page), ['space', 'moon', 'stars'])
})

test('the viewer can request the next page at the edge after a failed refresh', async t => {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  const { page, open, calls } = await fixture(t, n => n === 1 ? rows(40) : n === 2 ? pending : [])
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('.sort.active').click()
  await page.waitForSelector('.refresh')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  for (let i = 1; i < 40; i++) await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo][alt="sky39"].visible')
  finish(502)
  await page.waitForSelector('.refresh', { state: 'detached' })
  assert.equal(calls.length, 2)
  await page.keyboard.press('ArrowRight')
  await page.locator('.overlay').getByText('已经是最后一张').waitFor()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_sky39')
})

test('virtual cards unmount and keep the selected originals across a long scroll', async t => {
  const { page, open } = await fixture(t, n => n === 1 ? rows(400) : [])
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { async writeText(text) { window.copied = text } } })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const cards = page.locator('.masonry > div')
  assert.ok(await cards.count() < 60)
  await page.getByRole('button', { name: '多选', exact: true }).press('Enter')
  await page.locator('#card-0 .img').press('Space')
  const move = y => page.evaluate(offset => {
    document.activeElement.blur()
    window.scrollTo(0, offset)
  }, y)
  await move(100000)
  await page.waitForSelector('#card-399 .shown')
  assert.equal(await page.locator('#card-0').count(), 0)
  assert.ok(await cards.count() < 60)
  await page.locator('#card-399 .img').press('Space')
  await move(0)
  await page.waitForSelector('#card-0 .check')
  assert.equal(await page.locator('#card-399').count(), 0)
  await page.getByRole('button', { name: '复制链接' }).press('Enter')
  assert.equal(await page.evaluate(() => window.copied), 'https://images.example/sky0.svg\nhttps://images.example/sky399.svg')
})

test('virtual grid mounts the destination before returning from a distant picture', async t => {
  const { page, open } = await fixture(t, () => rows(400))
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo][alt="sky45"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-45 .img:focus')
  await page.waitForFunction(() => {
    const rect = document.activeElement.getBoundingClientRect()
    return rect.top >= 0 && rect.bottom <= innerHeight
  })
  assert.equal(await page.locator('#card-0').count(), 0)
})

test('virtual grid restores the same anchor after a column-count change', async t => {
  const { page, calls, open } = await fixture(t, (_, url) => rows(400, url.searchParams.get('q') || 'sky'))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 17200))
  await page.waitForSelector('#card-102 .shown')
  const anchor = await page.evaluate(() => {
    const cards = [...document.querySelectorAll('.masonry > div')]
      .map(el => ({ id: el.id, top: el.getBoundingClientRect().top, bottom: el.getBoundingClientRect().bottom }))
      .filter(rect => rect.top < innerHeight && rect.bottom > 0)
    return cards.sort((a, b) => Math.abs(a.top) - Math.abs(b.top))[0]
  })
  await searchFor(page, 'moon')
  await page.waitForSelector('#card-0 [aria-label="moon0"] .shown')
  await page.setViewportSize({ width: 400, height: 720 })
  await page.goBack()
  await page.waitForSelector('#' + anchor.id + ' .shown')
  await page.waitForFunction(({ id, top }) => {
    const el = document.getElementById(id)
    return el && Math.abs(el.getBoundingClientRect().top - top) <= 1
  }, anchor)
  assert.equal(calls.length, 2)
})

// Supply real dimensions only after an image has loaded.
function unsizedRows(count) {
  return rows(count).map(({ data: { name, title, url } }) => ({ data: { name, title, url } }))
}

function mockPicture(route, width, height) {
  return route.fulfill({
    contentType: 'image/svg+xml',
    body: `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="blue"/></svg>`
  })
}

test('virtual jump stays local when learned sizes shrink the page and clamp scrollY', async t => {
  const { page, calls, open } = await fixture(t, n => n === 1 ? unsizedRows(36) : [])
  await page.route('https://images.example/**', route => mockPicture(route, 1200, 600))
  await open()
  await page.waitForSelector('#card-23 .shown')
  await page.waitForFunction(() => document.querySelector('.masonry').clientHeight === 5400)
  assert.equal(calls.length, 1)
  await page.locator('.scroll-btn').click()
  await page.waitForFunction(() => scrollY > 3000 && document.querySelector('.masonry').clientHeight < 4100)
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await page.waitForTimeout(250)
  assert.equal(calls.length, 1)
  await page.mouse.wheel(0, 150)
  await page.getByText(/已经到底了/).waitFor()
  assert.equal(calls.length, 2)
  assert.equal(calls[1].searchParams.get('after'), 't3_sky35')
})

test('virtual Tab and Shift+Tab visit both complete columns, including unmounted neighbours', async t => {
  const { page, open } = await fixture(t, n => n === 1 ? rows(80) : [])
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').focus()
  const column = Array.from({ length: 40 }, (_, i) => i * 2)
  const order = [...column, ...column.map(i => i + 1)]
  for (const key of ['Tab', 'Shift+Tab']) {
    for (const i of order.slice(1)) {
      await page.keyboard.press(key)
      const current = await page.evaluate(() => document.activeElement.closest('[id^="card-"]')?.id)
      assert.equal(current, 'card-' + i, key + ' should reach ' + i)
    }
    assert.ok(await page.locator('.masonry > div').count() < 60)
    order.reverse()
  }
})

test('virtual resize keeps the same focused card through changes in column count', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.locator('#card-1 .img').focus()
  for (const width of [400, 900]) {
    await page.setViewportSize({ width, height: 650 })
    await page.waitForFunction(single => {
      const card = document.getElementById('card-1')
      return card && (card.offsetLeft === 0) === single
    }, width === 400)
    assert.equal(await page.evaluate(() => document.activeElement.closest('[id^="card-"]')?.id), 'card-1')
  }
})

test('virtual viewer return keeps an unsized target in view after surrounding images load', async t => {
  const { page, open } = await fixture(t, n => n === 1 ? unsizedRows(120) : [])
  await page.route('https://images.example/**', route => mockPicture(route, 1200, 600))
  await open()
  await page.waitForSelector('#card-23 .shown')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo][alt="sky45"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForSelector('#card-47 .shown')
  await page.waitForTimeout(400)
  const rect = await page.locator('#card-45').boundingBox()
  assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 650, JSON.stringify(rect))
  assert.equal(await page.locator('#card-45 .img:focus').count(), 1)
})

test('virtual panoramas keep the selection badge inside their own row', async t => {
  const panoramas = rows(32).map(({ data }) => ({ data: { ...data, width: 3000, height: 300 } }))
  const { page, open } = await fixture(t, n => n === 1 ? panoramas : [])
  await page.setViewportSize({ width: 320, height: 720 })
  await page.route('https://images.example/**', route => mockPicture(route, 3000, 300))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('button', { name: '多选', exact: true }).press('Enter')
  await page.locator('#card-0 .img').press('Space')
  const badge = await page.locator('#card-0 .check-dot').boundingBox()
  const next = await page.locator('#card-1').boundingBox()
  assert.ok(badge.y + badge.height <= next.y, JSON.stringify({ badge, next }))
})

test('virtual resize keeps a focused card in view midway through a long feed', async t => {
  const { page, open } = await fixture(t, () => rows(120))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 4100))
  await page.waitForSelector('#card-25 .shown')
  await page.locator('#card-25 .img').focus()
  for (const width of [400, 900]) {
    await page.setViewportSize({ width, height: 650 })
    await page.waitForFunction(single => (document.getElementById('card-25')?.offsetLeft === 0) === single, width === 400)
    const card = await page.locator('#card-25 .img:focus').boundingBox()
    assert.ok(card.y < 650 && card.y + card.height > 0, JSON.stringify(card))
  }
})

for (const userScroll of [false, true]) {
  test('virtual late portrait measurements ' + (userScroll ? 'respect a new wheel gesture' : 'keep the return target centred'), async t => {
    const list = rows(120)
    for (const i of [42, 43]) {
      delete list[i].data.width
      delete list[i].data.height
    }
    const { page, open } = await fixture(t, () => list)
    let release
    const pending = new Promise(resolve => { release = resolve })
    t.after(() => release())
    await page.route(/images\.example\/sky4[23]\.svg$/, async route => {
      await pending
      await mockPicture(route, 600, 1800)
    })
    if (!userScroll) await page.emulateMedia({ reducedMotion: 'no-preference' })
    await open()
    await page.locator('#card-0 .img').click()
    await page.waitForSelector('[data-photo].visible')
    await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowRight')
    await page.waitForSelector('[data-photo][alt="sky45"].visible')
    await page.keyboard.press('Escape')
    await page.waitForSelector('#card-45 .img:focus')
    await page.waitForFunction(() => scrollY > 7000 && !document.documentElement.classList.contains('rm-morph'))
    if (userScroll) {
      const initial = await page.evaluate(() => scrollY)
      await page.mouse.wheel(0, -100)
      await page.waitForFunction(y => scrollY < y, initial)
    }
    const y = await page.evaluate(() => scrollY)
    release()
    await page.waitForFunction(() => [42, 43].every(i => document.getElementById('card-' + i)?.offsetHeight > 1300))
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    if (userScroll) {
      assert.equal(await page.evaluate(() => scrollY), y)
    } else {
      const target = await page.locator('#card-45 .img:focus').boundingBox()
      assert.ok(Math.abs(target.y + target.height / 2 - 325) < 1, JSON.stringify(target))
    }
  })
}
