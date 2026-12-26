import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, delayChunk, fixture, rows, searchFor, viewerChunk } from './fixture.mjs'

test('[A2] virtual cards unmount and reopen the correct originals across a long scroll', async t => {
  const { page, open } = await fixture(t, n => n === 1 ? rows(400) : [])
  await open()
  await page.waitForSelector('#card-0 .shown')
  const cards = page.locator('.masonry > div')
  assert.ok(await cards.count() < 60)
  const view = async id => {
    await page.locator('#card-' + id + ' .img').press('Space')
    await page.waitForSelector('[data-photo][alt="sky' + id + '"].visible')
    assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky' + id)
    await page.keyboard.press('Escape')
    await page.waitForSelector('#card-' + id + ' .img:focus')
  }
  await view(0)
  const move = y => page.evaluate(offset => {
    document.activeElement.blur()
    window.scrollTo(0, offset)
  }, y)
  await move(100000)
  await page.waitForSelector('#card-399 .shown')
  assert.equal(await page.locator('#card-0').count(), 0)
  assert.ok(await cards.count() < 60)
  await view(399)
  await move(0)
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('#card-399').count(), 0)
  await view(0)
})

test('virtual grid mounts the destination before returning from a distant picture', async t => {
  const { page, open } = await fixture(t, () => rows(400))
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowDown')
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

test('[A2 A7] virtual jump stays local when learned sizes shrink the page and clamp scrollY', async t => {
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

test('[A3] virtual viewer return keeps an unsized target in view after surrounding images load', async t => {
  const { page, open } = await fixture(t, n => n === 1 ? unsizedRows(120) : [])
  await page.route('https://images.example/**', route => mockPicture(route, 1200, 600))
  await open()
  await page.waitForSelector('#card-23 .shown')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky45"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForSelector('#card-47 .shown')
  await page.waitForTimeout(400)
  const rect = await page.locator('#card-45').boundingBox()
  assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 650, JSON.stringify(rect))
  assert.equal(await page.locator('#card-45 .img:focus').count(), 1)
})

test('virtual panoramas keep the tap target inside their own row', async t => {
  const panoramas = rows(32).map(({ data }) => ({ data: { ...data, width: 3000, height: 300 } }))
  const { page, open } = await fixture(t, n => n === 1 ? panoramas : [])
  await page.setViewportSize({ width: 320, height: 720 })
  await page.route('https://images.example/**', route => mockPicture(route, 3000, 300))
  await open()
  await page.waitForSelector('#card-0 .shown')
  const target = await page.locator('#card-0 .img').boundingBox()
  const next = await page.locator('#card-1').boundingBox()
  assert.ok(target.height >= 44 && target.y + target.height <= next.y, JSON.stringify({ target, next }))
  await page.mouse.click(target.x + 12, target.y + target.height - 1)
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky0')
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
  test('[A2] virtual late portrait measurements ' + (userScroll ? 'respect a new wheel gesture' : 'keep the return target centred'), async t => {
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
    for (let i = 0; i < 45; i++) await page.keyboard.press('ArrowDown')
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
    await afterPaint(page)
    if (userScroll) {
      assert.equal(await page.evaluate(() => scrollY), y)
    } else {
      const target = await page.locator('#card-45 .img:focus').boundingBox()
      assert.ok(Math.abs(target.y + target.height / 2 - 325) < 1, JSON.stringify(target))
    }
  })
}

for (const direction of ['vertical', 'diagonal']) {
  test('[A2 A3] touch scroll abandons the pending card before another tap: ' + direction, async t => {
    const { page, open, calls } = await fixture(t, () => rows(180), true)
    await page.setViewportSize({ width: 390, height: 844 })
    const { finish } = await delayChunk(t, page)
    await open()
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('.opening')
    const cdp = await page.context().newCDPSession(page)
    const send = (type, y, x = 120) => cdp.send('Input.dispatchTouchEvent', {
      type, touchPoints: y ? [{ x, y, id: 3 }] : []
    })
    if (direction === 'diagonal') {
      // Horizontal displacement dominates, but the browser still scrolls.
      await send('touchStart', 685, 28)
      for (let i = 1; i <= 5; i++) await send('touchMove', 685 - 60 * i, 28 + 68 * i)
    } else {
      await send('touchStart', 690)
      for (const y of [540, 380, 220, 90]) {
        await send('touchMove', y)
        await afterPaint(page)
      }
      await page.waitForTimeout(130)
    }
    await send('touchEnd')
    await page.waitForFunction(() => scrollY > 450)
    await afterPaint(page)
    assert.equal(await page.locator('.opening').count(), 0)
    assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
    // Stop any remaining fling before choosing another card.
    await page.touchscreen.tap(1, 400)
    await page.locator('#card-7 .img').tap()
    await page.waitForSelector('.opening')
    finish()
    await page.waitForSelector('[data-photo].visible[alt="sky7"]')
    assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky7')
    assert.equal(calls.length, 1)
  })
}

test('[A2 A3] touch scrolling owns the grid when the viewer becomes ready mid-drag', async t => {
  const { page, open, calls } = await fixture(t, () => rows(180), true)
  await page.setViewportSize({ width: 390, height: 844 })
  const { finish } = await delayChunk(t, page)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('.opening')
  const cdp = await page.context().newCDPSession(page)
  const send = (type, y) => cdp.send('Input.dispatchTouchEvent', {
    type, touchPoints: y ? [{ x: 150, y, id: 3 }] : []
  })
  await send('touchStart', 620)
  await page.evaluate(() => {
    addEventListener('pointercancel', () => { window.panStarted = true }, { once: true })
  })
  await send('touchMove', 545)
  await page.waitForFunction(() => window.panStarted)
  const loaded = page.waitForResponse(viewerChunk)
  finish()
  await (await loaded).finished()
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  for (const y of [430, 320, 200, 80]) {
    await send('touchMove', y)
    await afterPaint(page)
  }
  await send('touchEnd')
  await page.waitForFunction(() => scrollY > 450)
  await page.locator('.opening').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => !!history.state.rmLightbox), false)
  assert.equal(calls.length, 1)
})
