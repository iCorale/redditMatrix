import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, rows } from './fixture.mjs'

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
