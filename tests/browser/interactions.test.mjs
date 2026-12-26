import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, homeInput, homeUrl, recent, rows, searchFor } from './fixture.mjs'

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

test('[A1] UX refresh keeps the old feed until a successful response', async t => {
  let resolve
  const pending = new Promise(done => { resolve = done })
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(60) : n === 2 ? pending : rows(60, 'new'))
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 1500))
  await page.waitForSelector('header.hidden')
  const refresh = page.locator('.refresh-seg')
  await page.locator('.sort.active').press('Enter')
  assert.equal(calls.length, 1)
  await refresh.press('Enter')
  await page.waitForSelector('.refresh')
  await refresh.press('Enter')
  assert.equal(await page.locator('#card-8 [aria-label="sky8"] .shown').count(), 1)
  resolve(502)
  await page.getByText('刷新失败，已保留原列表').waitFor()
  assert.equal(await page.evaluate(() => scrollY), 1500)
  assert.equal(await page.locator('#card-8 [aria-label="sky8"] .shown').count(), 1)
  assert.equal(calls.length, 2)
  await refresh.press('Enter')
  await page.getByText('已刷新', { exact: true }).waitFor()
  await page.waitForSelector('#card-0 [aria-label="new0"] .shown')
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.equal(calls.length, 3)
})

test('UX the feed dock keeps refresh between related communities and jump', async t => {
  const { page, open } = await fixture(t)
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['pics', 'EarthPorn'] } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.waitForSelector('.related-seg')
  const order = await page.locator('.dock .seg').evaluateAll(nodes => nodes.map(node => node.className))
  assert.deepEqual(order.map(name => name.split(' ').find(part => part.endsWith('-seg') || part === 'scroll-btn')),
    ['related-seg', 'refresh-seg', 'scroll-btn'])
  const boxes = await page.locator('.dock .seg').evaluateAll(nodes => nodes.map(node => {
    const box = node.getBoundingClientRect()
    return { width: box.width, height: box.height, top: box.top, right: innerWidth - box.right }
  }))
  assert.ok(boxes.every(box => box.width >= 44 && box.height >= 44))
  const glass = await page.locator('.dock').evaluate(node => {
    const box = node.getBoundingClientRect()
    const style = getComputedStyle(node, '::before')
    return { width: parseFloat(style.width) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth), tap: box.width }
  })
  assert.ok(glass.width >= 40 && glass.width <= 42)
  assert.ok(glass.tap >= 44)
  assert.ok(boxes[0].top < boxes[1].top && boxes[1].top < boxes[2].top)
  assert.ok(boxes.every(box => Math.abs(box.right - boxes[0].right) < 1))
  await page.locator('.related-seg').click()
  const row = await page.locator('.related-row').boundingBox()
  const dock = await page.locator('.dock').boundingBox()
  assert.ok(row && dock && row.y + row.height <= dock.y)
  await page.locator('.refresh-seg').waitFor()
  assert.equal(await page.locator('.sort .refresh-mark').count(), 0)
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
  for (let i = 0; i < 18; i++) await page.keyboard.press('ArrowDown')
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

test('[A6] UX a swipe to a full-screen clip restores controls and the timeline owns the arrow keys', async t => {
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
  const touch = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: touch(520) })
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

test('[A5] UX rotation preserves the centre and replaces old zoom margins in both directions', async t => {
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
        // Let the browser resolve CSS colours, including minified #rgb values.
        const probe = document.createElement('span')
        document.body.append(probe)
        function l(property) {
          probe.style.color = 'var(' + property + ')'
          const rgb = getComputedStyle(probe).color
          const [r, g, b] = rgb.match(/\d+/g).map(channel => {
            const value = Number(channel) / 255
            return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
        }
        const accent = l('--accent-color')
        const ratios = ['--background-color', '--on-accent', '--on-solid-accent'].map(name => {
          const other = l(name)
          return Math.max(other / accent, accent / other)
        })
        probe.remove()
        return ratios
      })
      assert.ok(ratios.every(ratio => ratio >= 4.5), scheme + hex + ' ' + ratios)
      assert.equal(await input.inputValue(), hex)
    }
  }
})

test('UX short local jumps reach either edge without fetching another page', async t => {
  const { page, calls, open } = await fixture(t, () => rows(36))
  await open()
  await page.waitForSelector('#card-8 .shown')
  await page.locator('.scroll-btn').click()
  await page.waitForFunction(() => scrollY > 0 && scrollY + innerHeight === document.documentElement.scrollHeight)
  await page.locator('.scroll-btn').click()
  await page.waitForFunction(() => scrollY === 0)
  assert.equal(calls.length, 1)
  await page.locator('.scroll-btn[title="跳到已加载内容底部"]').waitFor()
})

test('UX history restores sort and range even after changing the search sort', async t => {
  const { page, calls, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('tab', { name: '最受欢迎' }).click()
  await page.getByRole('radio', { name: '本周' }).click()
  await page.waitForSelector('#card-8 .shown')
  await page.evaluate(() => window.scrollTo(0, 1200))
  await searchFor(page, 'moon')
  await page.getByRole('tab', { name: '最新', exact: true }).click()
  await page.waitForSelector('#card-0 .shown')
  const requested = calls.length
  await page.goBack()
  await page.waitForFunction(() => scrollY === 1200)
  assert.equal((await page.innerText('.sort.active')).trim(), '最受欢迎')
  assert.equal(await page.getByRole('radio', { name: '本周', checked: true }).count(), 1)
  await page.goForward()
  await page.waitForSelector('.query')
  assert.equal((await page.innerText('.sort.active')).trim(), '最新')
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
  await page.keyboard.press('ArrowDown')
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

test('[A7 A8] UX returning to a failed page preserves retry gating and the listing cursor', async t => {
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
  await page.keyboard.press('ArrowDown')
  await page.locator('.overlay').getByText('已经是最后一个帖子').waitFor()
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

for (const interrupted of [false, true]) {
  test('[A1 A7] the viewer can request the next page at the edge after ' + (interrupted ? 'interrupting a refresh' : 'a failed refresh'), async t => {
    let finish
    const pending = new Promise(resolve => { finish = resolve })
    const { page, open, calls } = await fixture(t, n => n === 1 ? rows(40) : n === 2 ? pending : [])
    await open()
    await page.waitForSelector('#card-0 .shown')
    await page.locator('.refresh-seg').click()
    await page.waitForSelector('.refresh')
    if (!interrupted) {
      finish(502)
      await page.getByText('刷新失败，已保留原列表').waitFor()
    }
    await page.locator('#card-0 .img').click()
    await page.waitForSelector('[data-photo].visible')
    for (let i = 1; i < 40; i++) await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo][alt="sky39"].visible')
    if (interrupted) finish(502)
    await page.waitForSelector('.refresh', { state: 'detached' })
    assert.equal(calls.length, 2)
    await page.keyboard.press('ArrowDown')
    await page.locator('.overlay').getByText('已经是最后一个帖子').waitFor()
    assert.equal(calls.length, 3)
    assert.equal(calls[2].searchParams.get('after'), 't3_sky39')
  })
}

async function swipeUp(page) {
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(520) })
  await layer.dispatchEvent('touchmove', { touches: point(80) })
  await layer.dispatchEvent('touchend', { changedTouches: point(80) })
}

test('keyboard navigation takes over an animated swipe without blanking or reverting the photo', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.clock.install()
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
  for (const [key, index] of [['ArrowDown', 2], ['ArrowUp', 2]]) {
    await swipeUp(page)
    await page.keyboard.press(key)
    const image = page.locator('[data-photo][alt="sky' + index + '"].visible')
    await image.waitFor()
    await page.clock.runFor(600)
    assert.equal(await image.count(), 1)
    assert.equal(await page.locator('.overlay .spinner, .img-wrap.settling').count(), 0)
    assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky' + index)
  }
})

test('a skipped browser transition still opens the photo and releases the animation styles', async t => {
  const { page, open } = await fixture(t)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.addInitScript(() => {
    const start = document.startViewTransition.bind(document)
    document.startViewTransition = swap => {
      const transition = start(swap)
      transition.skipTransition()
      window.skipped = true
      return transition
    }
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  assert.ok(await page.evaluate(() => window.skipped))
  await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
  assert.equal(await page.locator('[style*="view-transition-name"]').count(), 0)
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
})

test('an animated photo swipe settles on the new picture and restores its own history ID', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await swipeUp(page)
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  await page.waitForFunction(() => {
    const stage = document.querySelector('.img-wrap')
    return stage && !stage.style.transform && !stage.classList.contains('settling')
  })
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky1')
  await page.goBack()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.goForward()
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  assert.equal(calls.length, 1)
})

test('UX long unbroken captions wrap within the viewport after rotation', async t => {
  const items = rows(40)
  items[0].data.title = 'NorthernLightsFromTheArcticCircle'.repeat(5)
  const { page, open } = await fixture(t, () => items, true)
  await page.setViewportSize({ width: 320, height: 568 })
  await open()
  await page.locator('#card-0 .img').tap()
  const title = page.locator('.caption .title')
  await title.waitFor()
  for (const [width, height] of [[320, 568], [667, 320], [390, 844]]) {
    await page.setViewportSize({ width, height })
    const { left, right, lines } = await title.evaluate(node => {
      const rect = node.getBoundingClientRect()
      return { left: rect.left, right: rect.right, lines: rect.height / parseFloat(getComputedStyle(node).lineHeight) }
    })
    assert.ok(left >= 0 && right <= width, JSON.stringify({ left, right, width }))
    assert.equal(Math.round(lines), 2)
  }
})

test('UX narrow headers keep the page name and query legible without clipping', async t => {
  const { page } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(homeUrl() + 'r/EarthPhotography?q=northern%20lights')
  await page.waitForSelector('#card-0 .shown')
  for (const width of [320, 390, 900, 320]) {
    await page.setViewportSize({ width, height: 568 })
    const buttons = page.locator('header .bar-btn')
    assert.equal(await buttons.count(), 4)
    assert.ok(await buttons.evaluateAll(nodes => nodes.every(el => el.offsetWidth >= 44 && el.offsetHeight >= 44)))
    for (const selector of ['header .name', 'header .query span']) {
      const label = page.locator(selector)
      await label.waitFor()
      assert.equal(await label.evaluate(el => el.scrollWidth <= el.clientWidth), true, selector)
    }
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
})

test('UX first page errors expose an accessible status on a narrow screen', async t => {
  const { page, open } = await fixture(t, () => 502)
  await page.setViewportSize({ width: 320, height: 568 })
  await open()
  await page.getByText('没有读到列表').waitFor()
  assert.equal(await page.locator('.state[role="status"]').count(), 1)
  const tabs = page.getByRole('tab')
  assert.equal(await tabs.count(), 5)
  assert.ok(await tabs.evaluateAll(nodes => nodes.every(node => node.getBoundingClientRect().height >= 44)))
  await page.getByRole('button', { name: '重新加载' }).waitFor()
})

test('UX a cancelled touch on a sort button does not commit or block the next tap', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const target = page.getByRole('tab').nth(1)
  const box = await target.boundingBox()
  const session = await page.context().newCDPSession(page)
  await target.evaluate(node => {
    for (const type of ['pointerdown', 'pointercancel']) {
      node.addEventListener(type, () => { node.dataset.lastPointer = type }, { once: true })
    }
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart', touchPoints: [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }]
  })
  await page.waitForSelector('[data-last-pointer=pointerdown]')
  assert.deepEqual(await target.boundingBox(), box)
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  await page.waitForSelector('[data-last-pointer=pointercancel]')
  assert.equal(await target.getAttribute('aria-selected'), 'false')
  assert.equal(calls.length, 1)
  await target.tap()
  await page.waitForSelector('[role="tab"]:nth-child(2)[aria-selected=true]')
})

test('[A1] UX landscape keeps every page control clear of the notch and the home indicator', async t => {
  const { page } = await fixture(t, () => rows(40), true)
  const width = 852, height = 393, notch = 59, home = 21
  await page.setViewportSize({ width, height })
  // Only Chromium can simulate insets. WebKit always reports them as zero.
  const session = await page.context().newCDPSession(page)
  await session.send('Emulation.setSafeAreaInsetsOverride', { insets: { top: 0, bottom: home, left: notch, right: notch } })
  const check = async (name, scope = 'body') => {
    const hidden = await page.locator(scope).evaluate((root, [left, right, bottom]) =>
      [...root.querySelectorAll('button, a, input, h1, h2, p')].filter(node => {
        const box = node.getBoundingClientRect()
        if (!box.width || !box.height || box.bottom < 0 || box.top > innerHeight) return false
        if (!node.checkVisibility({ visibilityProperty: true }) || node.closest('[aria-hidden=true]')) return false
        let fixed = false
        for (let parent = node; parent; parent = parent.parentElement) fixed ||= getComputedStyle(parent).position === 'fixed'
        return box.left < left - 0.5 || box.right > right + 0.5 || fixed && box.bottom > bottom + 0.5
      }).map(node => node.getAttribute('aria-label') || node.textContent.trim().slice(0, 20)), [notch, width - notch, height - home])
    assert.deepEqual(hidden, [], name)
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name + ' scrolls sideways')
  }
  await page.goto(homeUrl())
  await page.waitForSelector(homeInput)
  await check('home')
  await page.goto(homeUrl() + 'settings')
  await page.waitForSelector('.swatch')
  await check('settings')
  await page.goto(homeUrl() + 'nope/x/y')
  await page.waitForSelector('.code')
  await check('missing page')
  await page.goto(homeUrl() + 'r/space')
  await page.waitForSelector('#card-0 .shown')
  await check('grid')
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await check('search', 'dialog:modal')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#searchbar', { state: 'detached' })
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await check('viewer', '.overlay')
})
