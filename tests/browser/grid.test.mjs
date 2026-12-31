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

test('[A1 A2 A7] choosing two columns keeps the first screen local and respects the next scroll', async t => {
  const { page, open, calls } = await fixture(t, (_, url) => url.searchParams.has('after') ? [] : rows(50), true, [], 3)
  await page.setViewportSize({ width: 390, height: 844 })
  const requested = new Set()
  page.on('request', request => {
    if (request.url().startsWith('https://images.example/')) requested.add(request.url())
  })
  await open()
  const columns = page.getByRole('combobox', { name: '瀑布流列数' })
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await columns.inputValue(), 'auto')
  await columns.selectOption('double')
  await page.waitForFunction(() => document.querySelector('#card-1').offsetLeft > 0)
  await page.reload()
  await page.waitForSelector('#card-11 .shown')
  await page.waitForLoadState('networkidle')
  assert.equal(await columns.inputValue(), 'double')
  assert.ok(requested.size < 50)
  assert.equal(calls.length, 2)
  await page.evaluate(() => window.scrollTo(0, innerHeight))
  await page.waitForSelector('#card-18 .shown')
  await page.locator('#card-18 .img').tap()
  await page.waitForSelector('[data-photo].visible[alt="sky18"]')
  await page.goBack()
  await page.waitForSelector('#card-18 .img:focus')
  const y = () => page.locator('#card-18').evaluate(el => {
    const box = el.getBoundingClientRect()
    return box.y + box.height / 2
  })
  const before = await y()
  await columns.selectOption('single')
  await page.waitForSelector('#card-18 .shown')
  await afterPaint(page)
  assert.ok(Math.abs(await y() - before) < 1)
  await columns.selectOption('double')
  await afterPaint(page)
  assert.ok(Math.abs(await y() - before) < 1)
  const scrolled = await page.evaluate(() => {
    window.dispatchEvent(new WheelEvent('wheel', { deltaY: -200 }))
    window.scrollBy(0, -200)
    window.dispatchEvent(new Event('resize'))
    return scrollY
  })
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), scrolled)
  assert.equal(calls.length, 2)
})

test('[A1 A2 A4] expanded galleries and columns are independent and reset together', async t => {
  const ids = ['blue', 'red']
  const album = { data: {
    name: 't3_colors', title: 'Colors', url: 'https://www.reddit.com/gallery/colors',
    is_gallery: true, gallery_data: { items: ids.map(media_id => ({ media_id })) },
    media_metadata: Object.fromEntries(ids.map(id => [id, {
      status: 'valid', e: 'Image', m: 'image/jpeg', s: { u: 'https://i.redd.it/' + id + '.jpg', x: 1200, y: 900 }
    }]))
  } }
  const { page, open } = await fixture(t, () => [album, ...rows(60)], true)
  await page.route('https://i.redd.it/**', route => mockPicture(route, 1200, 900))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  const layout = page.getByRole('combobox', { name: '瀑布流列数' })
  const settings = async () => {
    await page.getByRole('button', { name: '回到首页' }).tap()
    await page.getByRole('button', { name: '外观与浏览设置' }).tap()
  }
  await page.waitForSelector('#card-0 .shown')
  await layout.selectOption('double')
  await page.locator('#card-0 .img').tap()
  await page.getByText('图集 1/2').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/2').waitFor()
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  assert.equal(await page.locator('.gallery-badge').innerText(), '续看 2/2')
  await layout.selectOption('single')
  await page.locator('#card-0 .img').tap()
  await page.getByText('图集 2/2').waitFor()
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await settings()
  await page.getByRole('radio', { name: '展开图集' }).tap()
  await page.getByRole('radio', { name: '双列' }).tap()
  await open()
  await page.waitForSelector('#card-1 .shown[alt="Colors"]')
  assert.equal(await layout.inputValue(), 'double')
  assert.equal(await page.locator('.gallery-badge').count(), 0)
  await page.locator('#card-1 .img').tap()
  await page.getByText('图集 2/2').waitFor()
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await settings()
  await page.getByRole('button', { name: '恢复默认' }).tap()
  await open()
  await page.waitForSelector('#card-0 .gallery-badge')
  assert.equal(await layout.inputValue(), 'auto')
  await page.waitForSelector('#card-1 .shown[alt="sky0"]')
})

test('[A2 A7] only a completed local edge jump offers a return to its starting card', async t => {
  const { page, open, calls } = await fixture(t, () => rows(180), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 3600))
  await page.waitForSelector('#card-12 .shown')
  const jump = page.locator('.scroll-btn')
  const back = page.getByRole('button', { name: '返回原位' })
  await jump.tap()
  await page.waitForSelector('#card-179 .shown')
  await back.tap()
  await page.waitForSelector('#card-12 .shown')
  assert.equal(await page.evaluate(() => scrollY), 3600)
  assert.equal(await back.count(), 0)
  await page.evaluate(() => window.scrollBy(0, -350))
  await page.waitForSelector('.scroll-btn[title="回到顶部"]')
  await jump.tap()
  await back.waitFor()
  assert.equal(await page.evaluate(() => scrollY), 0)
  await page.mouse.wheel(0, 240)
  await back.waitFor({ state: 'detached' })
  await page.waitForFunction(() => scrollY > 0)
  assert.equal(calls.length, 1)
})

test('[A2 A7] column changes never retry a failed listing or swallow the next vertical gesture', async t => {
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(6) : n === 2 ? 502 : [], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.getByText('加载失败', { exact: false }).waitFor()
  const columns = page.getByRole('combobox', { name: '瀑布流列数' })
  await columns.selectOption('double')
  await page.waitForFunction(() => document.querySelector('#card-1').offsetLeft > 0)
  await columns.selectOption('single')
  await page.waitForFunction(() => document.querySelector('#card-1').offsetLeft === 0)
  await afterPaint(page)
  assert.equal(calls.length, 2)
  await page.mouse.wheel(0, 120)
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_sky5')
})

test('[A2] changing column count twice keeps an unopened right-column photo centred', async t => {
  const { page, open, calls } = await fixture(t, () => rows(200), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => {
    const first = document.querySelector('#card-0').getBoundingClientRect()
    const second = document.querySelector('#card-1').getBoundingClientRect()
    scrollTo(0, first.top + 21 * (second.top - first.top) + (first.height - innerHeight) / 2)
  })
  await page.waitForSelector('#card-21 .shown')
  const columns = page.getByRole('combobox', { name: '瀑布流列数' })
  for (const value of ['double', 'single']) {
    await columns.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, button: 0 })
    await columns.dispatchEvent('touchstart', { touches: [{ clientX: 270, clientY: 28, identifier: 1 }] })
    await columns.selectOption(value)
    await afterPaint(page)
    const rect = await page.locator('#card-21').boundingBox()
    assert.equal(rect.x > 100, value === 'double')
    assert.ok(Math.abs(rect.y + rect.height / 2 - 422) <= 1, JSON.stringify(rect))
  }
  assert.equal(calls.length, 1)
})

test('[A1 A2 A7] opening search during a delayed jump cancels its landing', async t => {
  const { page, open, calls } = await fixture(t, () => rows(200), true)
  await page.setViewportSize({ width: 390, height: 844 })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('https://images.example/sky19*.svg', async route => {
    await gate.promise
    await mockPicture(route, 1200, 900)
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 5893))
  await page.waitForSelector('#card-21 .shown')
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      if (!document.querySelector('#card-199')) return
      observer.disconnect()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: '/' }))
    })
    observer.observe(document.querySelector('.masonry'), { childList: true })
    document.querySelector('.scroll-btn').click()
  })
  await page.waitForSelector('#searchbar:focus')
  gate.resolve()
  await page.waitForFunction(() => !document.querySelector('#card-199') || scrollY !== 5893)
  assert.equal(await page.evaluate(() => scrollY), 5893)
  await page.keyboard.press('Escape')
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 5893)
  assert.equal(await page.getByRole('button', { name: '返回原位' }).count(), 0)
  assert.equal(calls.length, 1)
})
