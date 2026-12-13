import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, rows, searchFor } from './fixture.mjs'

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
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  }
  assert.equal(await page.evaluate(() => window.refused), 1)
  await page.evaluate(() => window.scrollTo(0, 3300))
  await page.waitForSelector('#card-20 img.shown')
  assert.equal(await page.evaluate(() => window.refused), 2)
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
