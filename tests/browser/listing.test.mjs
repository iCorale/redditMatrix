import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, homeInput, homeUrl, origin, recent, rows } from './fixture.mjs'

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

test('[A2 A3] a cancelled touch or long hold leaves the grid idle and the next tap opens the picture', async t => {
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
  assert.equal(await page.locator('.overlay, .check').count(), 0)
  await touch('touchStart')
  await page.waitForTimeout(780)
  await touch('touchEnd')
  await page.waitForTimeout(380)
  assert.equal(await page.locator('.overlay, .check, .masonry [aria-pressed]').count(), 0)
  assert.equal(await page.getByText(/多选|复制链接/).count(), 0)
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await touch('touchStart')
  await page.waitForTimeout(780)
  await touch('touchEnd')
  assert.equal(await page.evaluate(() => window.getSelection().toString()), '')
  assert.equal(await page.locator('.img-wrap.zoomed, .overlay.chrome-off').count(), 0)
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
  await page.locator('.scroll-btn[title="跳到已加载内容底部"]').click()
  await page.waitForFunction(() => scrollY > 0 && scrollY + innerHeight === document.documentElement.scrollHeight)
  assert.equal(calls.length, 1)
})

test('[A1] community sorts follow Reddit and only Top has a time filter', async t => {
  const { page, calls, open } = await fixture(t, () => [])
  await open()
  const empty = page.getByText('这里没有可以显示的图片')
  await empty.waitFor()
  const labels = selector => page.locator(selector).evaluateAll(items => items.map(el => el.innerText.trim()))
  assert.deepEqual(await labels('.sort'), ['最佳', '热门', '最新', '最受欢迎', '上升中'])
  assert.deepEqual(await labels('.sort.active'), ['最佳'])
  assert.equal(calls[0].pathname, '/r/space/best.json')
  assert.equal(calls[0].searchParams.has('t'), false)
  assert.equal(await page.locator('.ranges').count(), 0)

  await page.getByRole('tab', { name: '最受欢迎' }).click()
  await empty.waitFor()
  const range = page.getByRole('radiogroup', { name: '时间范围' })
  assert.deepEqual(await range.getByRole('radio').evaluateAll(items => items.map(el => el.textContent.trim())),
    ['现在', '今天', '本周', '本月', '今年', '全部'])
  assert.equal(await range.getByRole('radio', { name: '今天', checked: true }).count(), 1)
  assert.equal(calls[1].pathname, '/r/space/top.json')
  assert.equal(calls[1].searchParams.get('t'), 'day')
  for (const width of [320, 360, 375, 390, 414]) {
    await page.setViewportSize({ width, height: 720 })
    const overflow = await page.locator('.sorts, .ranges').evaluateAll(rows =>
      rows.map(row => row.scrollWidth - row.clientWidth))
    assert.deepEqual(overflow, [0, 0], 'overflow at ' + width + 'px')
    const heights = await range.getByRole('radio').evaluateAll(items => items.map(el => el.getBoundingClientRect().height))
    assert.ok(heights.every(height => height >= 44), 'range tap at ' + width + 'px')
  }

  const ranges = { 现在: 'hour', 本周: 'week', 本月: 'month', 今年: 'year', 全部: 'all' }
  for (const [name, value] of Object.entries(ranges)) {
    await range.getByRole('radio', { name }).click()
    await empty.waitFor()
    assert.equal(calls.at(-1).searchParams.get('t'), value)
    assert.equal(await range.getByRole('radio', { name, checked: true }).count(), 1)
  }
  const requested = calls.length
  await range.getByRole('radio', { name: '全部' }).click()
  assert.equal(calls.length, requested)
  const sorts = { 上升中: 'rising', 热门: 'hot', 最新: 'new', 最佳: 'best' }
  for (const [name, sort] of Object.entries(sorts)) {
    await page.getByRole('tab', { name, exact: true }).click()
    await empty.waitFor()
    assert.equal(calls.at(-1).pathname, '/r/space/' + sort + '.json')
    assert.equal(calls.at(-1).searchParams.has('t'), false)
    assert.equal(await page.locator('.ranges').count(), 0)
  }
})

test('[A1 A8] old automatic defaults give way to Best and Today while manual choices survive reload', async t => {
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
  await page.getByRole('radio', { name: '本周' }).click()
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
    await page.getByRole('tab', { name: '最新', exact: true }).click()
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
  await page.getByRole('tab', { name: '最新', exact: true }).click()
  await page.waitForSelector('#card-0 img.shown[alt="new0"]')
  assert.equal(calls.at(-1).pathname, '/r/space/new.json')
})

test('[A1] invalid saved preferences recover, IME confirmation does not submit twice', async t => {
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
  const finger = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: finger(520) })
  await layer.dispatchEvent('touchmove', { touches: finger(80) })
  await layer.dispatchEvent('touchend', { changedTouches: finger(80) })
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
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

test('[A1] home opens only complete subreddit links and preserves the filter after a visit', async t => {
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
  assert.equal(await page.locator('.refresh-seg').count(), 1)
  assert.deepEqual(await recent(page), [])
  await page.reload()
  await page.getByText('没有读到列表').waitFor()
  assert.equal(await page.locator('.scroll-btn').count(), 0)
  assert.equal(await page.locator('.refresh-seg').count(), 1)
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
  const cover = page.locator('.cover[title="r/space"] img[src]')
  await cover.waitFor()
  assert.equal(await cover.getAttribute('src'), 'https://images.example/sky0.svg')
  assert.equal(await page.locator('.cover[title="r/cats"] img[src]').getAttribute('src'), 'https://images.example/old.gif')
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

test('[A1 A7] a failed first page can reload from the retry button without treating failure as the end', async t => {
  const { page, open, calls } = await fixture(t, n => n === 1 ? 502 : rows(60))
  await open()
  await page.getByText('没有读到列表').waitFor()
  await page.getByRole('button', { name: '重新加载' }).click()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(calls.length, 2)
  assert.equal(await page.getByText('已经到底了').count(), 0)
})

test('an empty search can clear the query and return to the community feed', async t => {
  const { page, open, calls } = await fixture(t, (_, url) => url.searchParams.has('q') ? [] : rows(60))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  await page.fill('#searchbar', 'missing')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  await page.getByText('没有搜到图片').waitFor()
  await page.getByRole('button', { name: '清除搜索', exact: true }).click()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('.query').count(), 0)
  assert.equal(calls.length, 2)
})
