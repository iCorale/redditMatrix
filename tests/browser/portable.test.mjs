import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, origin, rows } from './fixture.mjs'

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

test('a late clipboard response never clears a newer selection of the same size', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText(text) {
        window.copied = text
        return new Promise(resolve => { window.finishCopy = resolve })
      }
    } })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.locator('#card-0 .img').click()
  await page.getByRole('button', { name: '复制链接' }).click()
  await page.waitForFunction(() => !!window.finishCopy)
  await page.locator('#card-1 .img').click()
  await page.locator('#card-0 .img').click()
  await page.evaluate(() => window.finishCopy())
  await page.getByText('已复制 1 个链接').waitFor()
  assert.equal(await page.evaluate(() => window.copied), 'https://images.example/sky0.svg')
  assert.equal(await page.locator('#card-0 .img').getAttribute('aria-pressed'), 'false')
  assert.equal(await page.locator('#card-1 .img').getAttribute('aria-pressed'), 'true')
})

// Sample the composited screenshot. Reading img.src alone misses blank or obscured images.
async function checkPixels(page, samples) {
  const png = await page.screenshot({ scale: 'css', animations: 'disabled' })
  const colors = await page.evaluate(async ({ png, points }) => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + png
    await image.decode()
    const canvas = document.createElement('canvas')
    canvas.width = image.width
    canvas.height = image.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(image, 0, 0)
    return points.map(([x, y]) => Array.from(ctx.getImageData(x, y, 1, 1).data.slice(0, 3)))
  }, { png: png.toString('base64'), points: samples.map(({ x, y }) => [x, y]) })
  for (const [i, { x, y, rgb }] of samples.entries()) {
    assert.ok(colors[i].every((value, c) => Math.abs(value - rgb[c]) <= 3),
      'pixel at ' + [x, y] + ' expected ' + rgb + ', got ' + colors[i])
  }
}

for (const width of [390, 900]) {
  test('gallery paints originals in the grid and viewer at ' + width + 'px', async t => {
    const ids = ['red', 'lime']
    const album = { data: {
      name: 't3_colors', title: 'Colors', url: 'https://www.reddit.com/gallery/colors',
      is_gallery: true, gallery_data: { items: ids.map(media_id => ({ media_id })) },
      media_metadata: Object.fromEntries(ids.map(id => [id, {
        status: 'valid', e: 'Image', m: 'image/png',
        s: { u: 'https://i.redd.it/' + id + '.png', x: 1200, y: 900 },
        p: [{ u: 'https://images.example/blue.svg' }]
      }]))
    } }
    const { page, open } = await fixture(t, () => [album, ...rows(40)], width === 390)
    await page.setViewportSize({ width, height: 844 })
    await page.route('https://i.redd.it/*.png', route => {
      const color = new URL(route.request().url()).pathname.slice(1, -4)
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">' +
          '<rect width="1200" height="900" fill="' + color + '"/></svg>'
      })
    })
    await open()
    const cards = await Promise.all(ids.map(async (_, i) => {
      const img = page.locator('#card-' + i + ' .shown')
      await img.waitFor()
      return img.boundingBox()
    }))
    const [a, b] = cards
    const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1, value + ' vs ' + expected)
    near(a.x, 3)
    near(a.height, a.width * 0.75)
    near(b.width, a.width)
    near(b.height, a.height)
    near(b.x + b.width, await page.evaluate(() => document.documentElement.clientWidth) - 3)
    if (width === 390) {
      near(b.x, a.x)
      near(b.y, a.y + a.height + 3)
    } else {
      near(b.x, a.x + a.width + 3)
      near(b.y, a.y)
    }
    const colors = [[255, 0, 0], [0, 255, 0]]
    await checkPixels(page, cards.map(({ x, y, width, height }, i) => ({
      x: x + width / 2, y: y + height / 2, rgb: colors[i]
    })))
    const second = page.locator('#card-1 .img')
    if (width === 390) await second.tap()
    else await second.click()
    await page.waitForSelector('[data-photo].visible')
    await checkPixels(page, [{ x: width / 2, y: 422, rgb: colors[1] }])
    await page.goBack()
    await page.waitForSelector('.overlay', { state: 'detached' })
    await page.goForward()
    await page.waitForSelector('[data-photo].visible')
    await checkPixels(page, [{ x: width / 2, y: 422, rgb: colors[1] }])
  })
}

test('repeated long scrolls keep the grid and live image URLs bounded', async t => {
  const { page, open, calls } = await fixture(t, n => n === 1 ? rows(2000) : [])
  const context = page.context()
  const cdp = context.browser().browserType().name() === 'chromium' ? await context.newCDPSession(page) : null
  await page.addInitScript(() => {
    const stats = window.imageStats = { created: 0, live: 0, peak: 0 }
    const create = URL.createObjectURL, revoke = URL.revokeObjectURL
    const live = new Set()
    URL.createObjectURL = file => {
      const url = create.call(URL, file)
      if (file.type?.startsWith('image/')) {
        live.add(url)
        stats.created++
        stats.live = live.size
        stats.peak = Math.max(stats.peak, live.size)
      }
      return url
    }
    URL.revokeObjectURL = url => {
      if (live.delete(url)) stats.live = live.size
      revoke.call(URL, url)
    }
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const rowHeight = await page.locator('.masonry').evaluate(grid => grid.getBoundingClientRect().height / 1000)
  let peakCards = 0
  const laps = process.env.MATRIX_SOAK === '1' ? 10 : 1
  for (let step = 1; step <= 24 * laps; step++) {
    const row = (12 - Math.abs(step % 24 - 12)) * 80
    await page.evaluate(y => window.scrollTo(0, y), row * rowHeight)
    const target = page.locator('#card-' + (row * 2) + ' .shown')
    await target.waitFor()
    const box = await target.boundingBox()
    assert.ok(box.y < 650 && box.y + box.height > 0, 'missed row ' + row)
    peakCards = Math.max(peakCards, await page.locator('.masonry > div').count())
    if (cdp && step <= 12) {
      // A bounded mounted window can still leak every detached image and
      // the parent card it references. Sample one outward pass only.
      await page.locator('.masonry img.shown').evaluateAll(images => {
        window.samples ??= []
        for (const image of images) window.samples.push(new WeakRef(image))
      })
    }
  }
  if (cdp) {
    await cdp.send('HeapProfiler.collectGarbage')
    const [sampled, retained] = await page.evaluate(() =>
      [window.samples.length, window.samples.filter(ref => ref.deref()).length])
    t.diagnostic(JSON.stringify({ sampled, retained }))
    assert.ok(sampled > 40)
    assert.ok(retained <= 40, 'old images should not retain more than one grid window')
  }
  const stats = await page.evaluate(() => window.imageStats)
  t.diagnostic(JSON.stringify({ laps, peakCards, ...stats }))
  assert.equal(calls.length, 1)
  assert.ok(peakCards <= 40)
  assert.ok(stats.created > 100, 'the exercise must exceed the idle cache several times')
  // 48 idle entries plus mounted cards and a few in-flight decodes.
  assert.ok(stats.peak <= 96)
  assert.equal(await page.locator('#card-1920').count(), 0)
})

test('switching sort while preparing a jump leaves the new grid in control', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    rows(80, url.pathname.endsWith('/new.json') ? 'new' : 'sky'))
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  const jump = page.locator('.scroll-btn')
  await jump.waitFor()
  // Switch within the same task, before the landing frame of the old grid.
  await page.getByRole('tab', { name: '新', exact: true }).evaluate(tab => {
    document.querySelector('.scroll-btn').click()
    tab.click()
  })
  await page.waitForSelector('#card-0 img.shown[alt="new0"]')
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.notEqual(await page.evaluate(() => document.documentElement.style.overflowAnchor), 'none')
  await jump.click()
  await page.waitForFunction(() => scrollY === innerHeight * 6)
  assert.deepEqual(calls.map(url => url.pathname), ['/r/space/best.json', '/r/space/new.json'])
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
  await page.getByRole('button', { name: '外观设置' }).click()
  await page.getByRole('heading', { name: '配色模式' }).waitFor()
  assert.equal(page.url(), base + 'settings')
  await page.goBack()
  await page.getByRole('button', { name: '外观设置' }).waitFor()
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

test('virtual grid measures once per frame for bursts of scrolling and image loads', async t => {
  const { page, open, calls } = await fixture(t)
  await open()
  await page.waitForSelector('#card-8 .shown')
  const counts = await page.locator('.masonry').evaluate(async grid => {
    const frame = () => new Promise(resolve => requestAnimationFrame(resolve))
    await frame()
    const rect = grid.getBoundingClientRect.bind(grid)
    let reads = 0
    grid.getBoundingClientRect = () => { reads++; return rect() }
    try {
      for (let i = 0; i < 20; i++) window.dispatchEvent(new Event('scroll'))
      await frame()
      const scrolling = reads
      reads = 0
      const images = [...grid.querySelectorAll('img.shown')].slice(0, 8)
      for (const image of images) image.dispatchEvent(new Event('load'))
      await frame()
      return { scrolling, images: images.length, loading: reads }
    } finally {
      delete grid.getBoundingClientRect
    }
  })
  assert.ok(counts.images > 1)
  assert.equal(counts.scrolling, 1)
  assert.equal(counts.loading, 1)
  assert.equal(calls.length, 1)
})

const viewerChunk = /\/assets\/Lightbox-[^/]+\.js$/
const feedChunk = /\/assets\/_subreddit_-[^/]+\.js$/

async function delayChunk(t, page, chunk = viewerChunk) {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  t.after(() => finish())
  let requests = 0
  await page.route(chunk, async route => {
    requests++
    await pending
    await route.continue()
  })
  return { finish, get requests() { return requests } }
}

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
  await page.getByRole('tab', { name: '新', exact: true }).click()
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

test('navigation keeps one pending related request across selection and a search', async t => {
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
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.locator('#card-1 .img').click()
  await page.getByRole('button', { name: '取消选择' }).click()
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

test('virtual selection changes one card and ignores an earlier copy after reselecting the same ID', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: {
      writeText() { return new Promise(resolve => { window.finishCopy = resolve }) }
    } })
  })
  await open()
  await page.waitForSelector('#card-2 .shown')
  const select = page.getByRole('button', { name: '多选', exact: true })
  await select.click()
  await page.evaluate(() => {
    window.changedCards = []
    const observer = new MutationObserver(changes => {
      for (const change of changes) window.changedCards.push(change.target.closest('[id^="card-"]').id)
    })
    observer.observe(document.querySelector('.masonry'), { subtree: true, attributeFilter: ['aria-pressed'] })
  })
  await page.locator('#card-2 .img').click()
  assert.deepEqual(await page.evaluate(() => window.changedCards), ['card-2'])
  await page.getByRole('button', { name: '复制链接' }).click()
  await page.getByRole('button', { name: '取消选择' }).click()
  await select.click()
  await page.locator('#card-2 .img').click()
  await page.evaluate(() => window.finishCopy())
  await page.getByText('已复制 1 个链接').waitFor()
  assert.equal(await page.locator('#card-2 .img').getAttribute('aria-pressed'), 'true')
})

test('navigation cancels a pending viewer with Escape without leaving a history entry', async t => {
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
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => history.length), before)
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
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
  await page.getByRole('tab', { name: '新', exact: true }).press('Enter')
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
  assert.equal((await page.innerText('.sort.active')).trim(), '新')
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
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await page.keyboard.press('Escape')
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '多选', exact: true }).click()
  await page.locator('#card-1 .img').click()
  await page.goForward()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(await page.locator('[aria-label="取消选择"]').count(), 0)
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.img[aria-pressed]').count(), 0)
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
  await page.waitForFunction(() => scrollY === innerHeight * 6)
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await page.locator('.masonry[aria-busy="false"]').waitFor()
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => history.state?.rmLightbox), undefined)
  assert.equal(await page.evaluate(() => scrollY), 3900)
  assert.equal(calls.length, 1)
})

test('navigation selection cancels a cold viewer restore and consumes only its history entry', async t => {
  const { page, open, calls } = await fixture(t)
  const viewer = await delayChunk(t, page)
  await open()
  await page.waitForSelector('#card-0 .shown')
  // Seed the actual session state without warming the module cache on WebKit.
  const visit = await page.evaluate(() => {
    history.pushState({ ...history.state, rmLightbox: 't3_sky0' }, '')
    return history.state.rmFeed
  })
  const requested = page.waitForRequest(viewerChunk)
  await page.reload({ waitUntil: 'domcontentloaded' })
  await requested
  await page.getByRole('button', { name: '多选', exact: true }).click()
  const loaded = page.waitForResponse(viewerChunk)
  viewer.finish()
  await loaded
  await page.waitForFunction(() => !history.state?.rmLightbox)
  await page.getByRole('button', { name: '取消选择' }).click()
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
  await page.locator('.query').waitFor({ state: 'detached' })
  feed.finish()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.deepEqual(calls.map(url => url.searchParams.get('q')), [null])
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
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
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
