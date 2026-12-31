import { png } from '../support/png.mjs'
import { greyJpeg } from '../support/jpeg.mjs'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, assertSeparated, fixture, homeUrl, rows } from './fixture.mjs'

async function setHidden(page, hidden) {
  // Drive the same event path in WebKit and Chromium without OS window focus.
  await page.evaluate(value => {
    Object.defineProperty(document, 'hidden', { value, configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  }, hidden)
  await afterPaint(page)
}

test('[A7] offline feed waits for a new gesture and a slow retry owns the only request', async t => {
  const { page, open } = await fixture(t)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let requests = 0
  await page.route('**/best.json*', async route => {
    if (++requests === 1) return route.abort('internetdisconnected')
    await gate.promise
    await route.fulfill({ json: { data: { children: rows(60) } } })
  })
  await open()
  await page.getByText('没有读到列表').waitFor()
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
  })
  await afterPaint(page)
  await setHidden(page, true)
  const feed = page.getByText('没有读到列表')
  await feed.dispatchEvent('touchstart', { touches: [{ identifier: 0, clientX: 100, clientY: 400 }] })
  await feed.dispatchEvent('touchmove', { touches: [{ identifier: 0, clientX: 100, clientY: 220 }] })
  await feed.dispatchEvent('touchend', { touches: [] })
  await setHidden(page, false)
  assert.equal(requests, 1)
  const retried = page.waitForRequest('**/best.json*')
  await page.mouse.wheel(0, 100)
  await retried
  await page.mouse.wheel(0, 120)
  await page.mouse.wheel(0, 200)
  await afterPaint(page)
  assert.equal(requests, 2)
  gate.resolve()
  await page.waitForSelector('#card-0 .shown')
  await afterPaint(page)
  assert.equal(requests, 2)
})

for (const surface of ['related communities', 'feed']) {
  test('[A2 A7] horizontal gestures on the ' + surface + ' leave the next vertical retry available', async t => {
    const { page, open, calls } = await fixture(t, n => n === 1 ? 502 : rows(60), true)
    await page.setViewportSize({ width: 360, height: 720 })
    await page.route('**/related.json*', route => route.fulfill({ json: {
      names: ['Moon', 'Sky', 'Astronauts', 'Planets', 'Clouds', 'Stars', 'Rovers']
    } }))
    await open()
    await page.getByText('没有读到列表').waitFor()
    const hub = page.getByRole('button', { name: '相关版块' })
    const related = surface === 'related communities'
    if (related) await hub.tap()
    const target = related ? page.locator('.related-list') : page.getByText('没有读到列表')
    await target.hover()
    await page.mouse.wheel(140, 0)
    if (related) await page.waitForFunction(() => document.querySelector('.related-list').scrollLeft > 0)
    await afterPaint(page)
    assert.equal(calls.length, 1, 'wheel')
    const finger = x => [{ identifier: 0, clientX: x, clientY: 300 }]
    await target.dispatchEvent('touchstart', { touches: finger(260) })
    await target.dispatchEvent('touchmove', { touches: finger(100) })
    await target.dispatchEvent('touchend', { touches: [] })
    await afterPaint(page)
    assert.equal(calls.length, 1, 'touch')
    if (related) {
      await hub.tap()
      await page.mouse.move(150, 280)
      await page.mouse.wheel(0, 120)
    } else {
      await target.dispatchEvent('touchstart', { touches: finger(180) })
      await target.dispatchEvent('touchmove', { touches: [{ identifier: 0, clientX: 180, clientY: 120 }] })
      await target.dispatchEvent('touchend', { touches: [] })
    }
    await page.waitForSelector('#card-0 .shown')
    assert.equal(calls.length, 2)
  })
}

test('hiding releases grid images and restoring keeps the same scroll position', async t => {
  const { page, open, calls } = await fixture(t, () => rows(150), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 6000))
  await page.waitForSelector('#card-21 .shown')
  const y = await page.evaluate(() => scrollY)
  await setHidden(page, true)
  assert.equal(await page.locator('.masonry img, .masonry canvas').count(), 0)
  await page.setViewportSize({ width: 390, height: 700 })
  await afterPaint(page)
  assert.equal(await page.locator('.masonry .onscreen').count(), 0)
  await setHidden(page, false)
  await page.waitForSelector('#card-21 .shown')
  assert.equal(await page.evaluate(() => scrollY), y)
  assert.equal(calls.length, 1)
})

for (const motion of ['reduce', 'no-preference']) {
  test('[A3 A5] closing mid-feed after a column change returns to the same card, motion ' + motion, async t => {
    const { page, open, calls } = await fixture(t, () => rows(120), true)
    await page.emulateMedia({ reducedMotion: motion })
    const portrait = { width: 390, height: 844 }
    await page.setViewportSize(portrait)
    await open()
    await page.waitForSelector('#card-0 .shown')
    await page.evaluate(() => window.scrollTo(0, 6000))
    await page.waitForSelector('#card-21 .shown')
    await page.waitForSelector('header.hidden')
    const enter = async () => {
      await page.locator('#card-21 .img').tap()
      await page.waitForSelector('[data-photo].visible[alt="sky21"]')
      await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
    }
    await enter()
    await page.setViewportSize({ width: 844, height: 390 })
    await afterPaint(page)
    await page.getByRole('button', { name: '返回', exact: true }).tap()
    await page.waitForSelector('#card-21[data-returned] .img:focus')
    const top = await page.locator('#card-21').evaluate(el => {
      const box = el.getBoundingClientRect()
      return box.top >= 0 && box.bottom <= innerHeight ? box.top : null
    })
    assert.notEqual(top, null)
    await afterPaint(page)
    assert.ok(await page.locator('header').evaluate(el => el.classList.contains('hidden')))
    assert.ok(await page.locator('#card-21').evaluate(el => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + 12))
    }))
    // Another trip with the same geometry must preserve the exact offset.
    await enter()
    await page.goBack()
    await page.waitForSelector('#card-21[data-returned] .img:focus')
    assert.equal(await page.locator('#card-21').evaluate(el => el.getBoundingClientRect().top), top)
    // A real upward scroll must still reveal the bar on the very next input.
    await page.evaluate(() => {
      dispatchEvent(new WheelEvent('wheel', { deltaY: -60 }))
      scrollBy(0, -60)
    })
    await page.waitForSelector('header:not(.hidden)')
    assert.equal(calls.length, 1)
  })
}

test('[A2 A3] desktop scroll locking preserves a visible bar and the upward jump direction', async t => {
  const { page, open, calls } = await fixture(t, () => rows(120))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 6250))
  await page.waitForSelector('header.hidden')
  await page.evaluate(() => {
    dispatchEvent(new WheelEvent('wheel', { deltaY: -250 }))
    scrollBy(0, -250)
  })
  await page.waitForSelector('header:not(.hidden)')
  const up = page.getByRole('button', { name: '回到顶部' })
  await up.waitFor()
  await page.locator('#card-36 .img').click()
  await page.waitForSelector('[data-photo].visible[alt="sky36"]')
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-36[data-returned] .img:focus')
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 6000)
  assert.equal(await page.locator('header.hidden').count(), 0)
  assert.equal(await up.count(), 1)
  assert.equal(calls.length, 1)
})

async function shortReturn(t, motion, touch = true, { morph = false, listing = () => rows(120) } = {}) {
  const { page, open, calls } = await fixture(t, listing, touch)
  await page.emulateMedia({ reducedMotion: motion })
  // Exercise the same fallback as a large photo without a view transition.
  if (!morph) await page.addInitScript(() => Object.defineProperty(document, 'startViewTransition', { value: undefined }))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const previous = async () => {
    await page.evaluate(() => scrollTo(0, 6000))
    await page.waitForSelector('#card-21 .shown')
    await page.waitForSelector('header.hidden')
    const card = page.locator('#card-21 .img')
    if (touch) await card.tap()
    else await card.click()
    await page.waitForSelector('[data-photo].visible[alt="sky21"]')
    if (morph) await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
    await page.keyboard.press('ArrowUp')
    await page.waitForSelector('[data-photo].visible[alt="sky20"]')
  }
  return { page, calls, previous }
}

for (const [morph, dx] of [[true, 0], [true, 160], [false, 160], [false, 100]]) {
  test('[A2 A3 A7] a new wheel owns the return without lending diagonal motion to paging ' +
    (morph ? 'transition ' : 'smooth ') + dx, async t => {
    const retry = Promise.withResolvers()
    t.after(() => retry.resolve(502))
    const { page, calls, previous } = await shortReturn(t, 'no-preference', false, {
      morph, listing: n => n === 1 ? rows(30) : n === 2 ? 502 : retry.promise
    })
    await previous()
    await page.waitForSelector('.foot.note')
    assert.equal(calls.length, 2)
    await page.evaluate(({ morph, dx }) => {
      const card = document.querySelector('#card-20')
      window.flashed = false
      new MutationObserver(() => { window.flashed = true }).observe(card, {
        attributes: true, attributeFilter: ['data-returned']
      })
      // Let the browser choose the focus and the initial landing. Inject the
      // input while the real transition or scroll animation still owns it.
      function takeOver() {
        if (!card.contains(document.activeElement)) throw Error('grid did not regain focus')
        const from = scrollY
        dispatchEvent(new WheelEvent('wheel', { deltaX: dx, deltaY: 100 }))
        scrollBy(0, 100)
        window.taken = { from, to: scrollY, at: performance.now() }
      }
      if (morph) {
        const start = document.startViewTransition.bind(document)
        document.startViewTransition = callback => {
          const transition = start(callback)
          transition.ready.then(takeOver)
          transition.finished.then(() => { window.settled = true })
          return transition
        }
      } else {
        card.addEventListener('focusin', () => {
          const start = scrollY
          window.addEventListener('scroll', function moving() {
            if (scrollY >= start) return
            window.removeEventListener('scroll', moving)
            takeOver()
          })
        }, { once: true })
      }
    }, { morph, dx })
    await page.keyboard.press('Escape')
    // Observe the fallback past its 450 ms scroll, even if the first frame stopped it.
    await page.waitForFunction(morph => window.taken &&
      (morph ? window.settled : performance.now() - window.taken.at > 500), morph)
    await afterPaint(page)
    const state = await page.evaluate(() => ({ ...window.taken, y: scrollY, flashed: window.flashed }))
    assert.equal(state.to - state.from, 100)
    if (dx) {
      assert.equal(calls.length, 2)
      await page.mouse.wheel(0, 100)
    }
    await page.waitForSelector('.foot .rm-spinner')
    retry.resolve(502)
    await page.waitForSelector('.foot.note')
    assert.equal(calls.length, 3)
    assert.equal(calls[2].searchParams.get('after'), calls[1].searchParams.get('after'))
    assert.equal(state.y, state.to)
    assert.equal(state.flashed, false)
  })
}

for (const motion of ['reduce', 'no-preference']) {
  test('[A2 A3] new input before the first return frame wins, motion ' + motion, async t => {
    const { page, calls, previous } = await shortReturn(t, motion)
    await previous()
    await page.evaluate(() => {
      document.addEventListener('focusin', function interrupt(event) {
        if (!event.target.closest('#card-20')) return
        document.removeEventListener('focusin', interrupt)
        queueMicrotask(() => {
          dispatchEvent(new WheelEvent('wheel', { deltaY: 240 }))
          scrollTo(0, 6240)
          window.interruptedAt = performance.now()
        })
      })
    })
    await page.goBack()
    await page.waitForFunction(() => performance.now() - window.interruptedAt > 500)
    assert.equal(await page.evaluate(() => scrollY), 6240)
    assert.equal(await page.locator('[data-returned]').count(), 0)
    assert.equal(calls.length, 1)
  })
}

test('[A2 A3] swallowed trackpad momentum cannot interrupt its own animated return', async t => {
  const { page, calls, previous } = await shortReturn(t, 'no-preference', false)
  await previous()
  await page.evaluate(() => {
    const swipe = selector => {
      const wheel = new WheelEvent('wheel', { deltaX: -100, bubbles: true, cancelable: true })
      Object.defineProperty(wheel, 'webkitDirectionInvertedFromDevice', { value: true })
      return document.querySelector(selector).dispatchEvent(wheel)
    }
    // Momentum is a stream. Waiting for 50 px of movement before sending
    // the first event can exceed the quiet period on a slow device.
    document.addEventListener('focusin', function start(event) {
      if (!event.target.closest('#card-20')) return
      document.removeEventListener('focusin', start)
      window.swallowed = !swipe('.masonry')
      requestAnimationFrame(function momentum() {
        const blocked = !swipe('.masonry')
        window.swallowed &&= blocked
        if (scrollY >= 5950) requestAnimationFrame(momentum)
        else window.lastMomentum = performance.now()
      })
    })
    swipe('.photo-box')
  })
  await page.waitForFunction(() => window.lastMomentum != null)
  assert.ok(await page.evaluate(() => window.swallowed))
  await page.waitForSelector('#card-20[data-returned] .img:focus')
  const box = await page.locator('#card-20').boundingBox()
  assert.ok(Math.abs(box.y + box.height / 2 - 422) <= 1)
  await page.waitForFunction(() => performance.now() - window.lastMomentum > 300)
  assert.ok(await page.evaluate(() => document.querySelector('.masonry').dispatchEvent(
    new WheelEvent('wheel', { deltaY: 160, cancelable: true, bubbles: true })
  )))
  assert.equal(calls.length, 1)
})

test('[A2 A3] a short animated return keeps the bar hidden until the reader takes over', async t => {
  const { page, calls, previous } = await shortReturn(t, 'no-preference')
  await previous()
  await page.goBack()
  await page.waitForSelector('#card-20[data-returned] .img:focus')
  await afterPaint(page)
  assert.ok(await page.evaluate(() => scrollY < 5800))
  assert.equal(await page.locator('header.hidden').count(), 1)
  assert.equal(await page.getByRole('button', { name: '跳到已加载内容底部' }).count(), 1)
  await page.evaluate(() => {
    dispatchEvent(new WheelEvent('wheel', { deltaY: -200 }))
    scrollBy(0, -200)
  })
  await page.waitForSelector('header:not(.hidden)')
  await page.getByRole('button', { name: '回到顶部' }).waitFor()
  // Reverse direction during the next animation. The old destination
  // should neither take back the scroll nor receive the return highlight.
  await previous()
  await page.evaluate(() => {
    window.addEventListener('scroll', function interrupt() {
      if (document.querySelector('.overlay') || scrollY >= 5950) return
      window.removeEventListener('scroll', interrupt)
      dispatchEvent(new WheelEvent('wheel', { deltaY: 200 }))
      scrollTo(0, 6150)
      window.reversedAt = performance.now()
    })
  })
  await page.goBack()
  await page.waitForFunction(() => performance.now() - window.reversedAt > 450)
  assert.equal(await page.evaluate(() => scrollY), 6150)
  assert.equal(await page.locator('[data-returned]').count(), 0)
  assert.equal(calls.length, 1)
})

test('[A3 A5] a touch viewer keeps the original photo centred through rotation and returns to the grid', async t => {
  const { page, open } = await fixture(t, () => rows(60), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('button.nav-btn, button.nav-zone').count(), 0)
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.waitForSelector('.img-wrap.zoomed')
  for (const [width, height] of [[390, 844], [844, 390], [390, 844]]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(([w, h]) => {
      const rect = document.querySelector('[data-photo]').getBoundingClientRect()
      return innerWidth === w && innerHeight === h && rect.width === 1200 &&
        Math.abs(rect.left + rect.width / 2 - w / 2) < 2 && Math.abs(rect.top + rect.height / 2 - h / 2) < 2
    }, [width, height])
  }
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  assert.equal(await page.locator('button.nav-btn, button.nav-zone').count(), 0)
  const photo = page.locator('[data-photo].fit')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await photo.dispatchEvent('touchstart', { touches: point(700) })
  await photo.dispatchEvent('touchmove', { touches: point(180) })
  await photo.dispatchEvent('touchend', { changedTouches: point(180) })
  await page.waitForSelector('.photo-box[aria-label="sky1"] [data-photo].visible')
  await page.getByRole('button', { name: '返回', exact: true }).tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForSelector('#card-1 .shown')
})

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
    await afterPaint(page)
  }
  assert.equal(await page.evaluate(() => window.refused), 1)
  await page.evaluate(() => window.scrollTo(0, 3300))
  await page.waitForSelector('#card-20 img.shown')
  assert.equal(await page.evaluate(() => window.refused), 2)
})

test('[A7] a late page at the viewer edge cannot trigger another page while hidden', async t => {
  const gate = Promise.withResolvers()
  const { page, open, calls } = await fixture(t, n => {
    if (n === 1) return rows(1)
    if (n === 2) return gate.promise
    return []
  })
  t.after(() => gate.resolve([]))
  await open()
  await page.waitForSelector('.foot .rm-spinner')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('.btn-spinner')
  await setHidden(page, true)
  gate.resolve(rows(1, 'moon'))
  await page.waitForSelector('.btn-spinner', { state: 'detached' })
  await afterPaint(page)
  assert.equal(calls.length, 2)
  await setHidden(page, false)
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_moon0')
})

test('[A5] a 182 MP touch photo uses a bounded pinch preview and releases detail on zoom out', async t => {
  const url = 'https://images.example/huge.jpg'
  const width = 14000, height = 13000
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_huge', title: 'huge', url, width, height } }, ...rows(60)
  ], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(url, route => route.fulfill({
    contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: greyJpeg(width, height)
  }))
  await open()
  await page.locator('#card-0 .shown').waitFor()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  const layer = page.locator('.overlay')
  const points = span => [195 - span, 195 + span].map((clientX, identifier) => ({ clientX, clientY: 422, identifier }))
  const pinch = async (from, to, cancel = false) => {
    await layer.dispatchEvent('touchstart', { touches: points(from) })
    await layer.dispatchEvent('touchmove', { touches: points(to) })
    assert.ok(await page.locator('.img-wrap > canvas').evaluate(el => el.width * el.height <= 1_000_000))
    assert.equal(await page.locator('.photo-box').evaluate(el => el.style.transform), '')
    await layer.dispatchEvent(cancel ? 'touchcancel' : 'touchend', { changedTouches: points(to) })
    assert.equal(await page.locator('.img-wrap > canvas').count(), 0)
  }
  await pinch(60, 100, true)
  for (let i = 0; i < 5; i++) {
    await pinch(60, 100)
    await page.waitForSelector('.img-wrap.zoomed')
    if (!i) {
      await page.waitForSelector('canvas.detail:visible')
      assert.ok(await page.locator('canvas.detail').evaluate(el => el.width * el.height <= 4_194_304))
    }
    await pinch(100, 60)
    await page.waitForSelector('[data-photo].fit')
    assert.equal(await page.locator('.detail').count(), 0)
  }
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.waitForSelector('canvas.detail:visible')
  assert.equal(await page.locator('[data-photo]').evaluate(el => el.clientWidth), width)
  await page.keyboard.press('Escape')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  assert.equal(await page.locator('.detail').count(), 0)
})

// DC first, then a high horizontal frequency in every block. The 1/8
// overview is uniform grey. Only reading the second scan reveals the stripes.
function stripedProgressive(width, height, extraScans = false) {
  const blocks = width / 8 * (height / 8)
  const table = [1, ...Array(15).fill(0)]
  // Split AC coefficients into nine zero-filled bands for the long image.
  const ac = extraScans ? Array.from({ length: 9 }, (_, i) => [
    Buffer.from([255, 218, 0, 8, 1, 1, 0, 1 + 7 * i, 7 + 7 * i, 0]), Buffer.alloc(blocks / 8)
  ]).flat() : [Buffer.from([255, 218, 0, 8, 1, 1, 0, 28, 28, 0]), Buffer.alloc(blocks, 127)]
  return Buffer.concat([Buffer.from([
    255, 216, 255, 219, 0, 67, 0, ...Array(64).fill(8),
    255, 194, 0, 11, 8, height >> 8, height & 255, width >> 8, width & 255, 1, 1, 17, 0,
    255, 196, 0, 38, 0, ...table, 0, 16, ...table, extraScans ? 0 : 7,
    255, 218, 0, 8, 1, 1, 0, 0, 0, 0
  ]), Buffer.alloc(Math.ceil(blocks / 8)), ...ac, Buffer.from([255, 217])])
}

test('[A5] a diagonal pan without a JPEG row index scans once even with diagnostics off', async t => {
  // 5000 rows × 10 scans exceed the 2 MiB checkpoint budget.
  const width = 1536, height = 40000
  const url = 'https://images.example/tall.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_tall', title: 'tall', url, width, height } }, ...rows(40)
  ], true)
  const body = stripedProgressive(width, height, true)
  await page.route(url, route => route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body }))
  await page.addInitScript(() => {
    window.pans = []
    window.Worker = class extends Worker {
      postMessage(data, ...args) {
        if (data.region) window.pans.push(data.region)
        super.postMessage(data, ...args)
      }
    }
  })
  await page.setViewportSize({ width: 390, height: 699 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor()
  for (const [dx, dy] of [[90, 90], [-90, 0]]) {
    const before = await detail.getAttribute('style')
    await page.locator('.img-wrap').evaluate((el, delta) => el.scrollBy(...delta), [dx, dy])
    await page.waitForFunction(style => document.querySelector('canvas.detail').getAttribute('style') !== style, before)
  }
  const [first, diagonal, horizontal] = await page.evaluate(() => window.pans)
  assert.deepEqual([diagonal.x - first.x, diagonal.y - first.y], [90, 90])
  assert.equal(diagonal.strips, undefined)
  assert.deepEqual(horizontal.strips, [{ x: 0, y: 0, width: 90, height: horizontal.height }])
})

test('a 182 MP progressive JPEG resolves its second scan at 1:1 on touch', async t => {
  const width = 14000, height = 13000
  const url = 'https://images.example/stripes.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_stripes', title: 'stripes', url, width, height } }, ...rows(60)
  ], true)
  await page.addInitScript(() => {
    window.decodes = { jobs: 0, workers: 0, released: 0 }
    window.patches = []
    window.Worker = class extends Worker {
      postMessage(data, ...args) {
        if (data.region) {
          this.addEventListener('message', ({ data: result }) => {
            window.patches.push([Object.keys(data).sort(), result.image instanceof ArrayBuffer,
              result.image.byteLength, data.region.strips ?? []])
          }, { once: true })
          if (!this.detail) window.decodes.workers++
          this.detail = true
          window.decodes.jobs++
        }
        super.postMessage(data, ...args)
      }
      terminate() {
        if (this.detail) window.decodes.released++
        super.terminate()
      }
    }
  })
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
      body: stripedProgressive(width, height) })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .shown').waitFor({ timeout: 15000 })
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor({ timeout: 15000 })
  const pixels = await detail.evaluate(el => {
    const data = el.getContext('2d').getImageData(0, 0, 16, 1).data
    return Array.from(data).filter((_, i) => i % 4 === 0)
  })
  for (let i = 1; i < pixels.length; i++) assert.ok(Math.abs(pixels[i] - pixels[i - 1]) > 50, String(pixels))
  assert.equal(await page.locator('.detail.native img').count(), 0)
  assert.equal(requests, 1)
  const initial = await detail.getAttribute('style')
  // Vertical stripes repeat down the image. The next patch also incorporates
  // the 20 px horizontal movement that the current canvas can still cover.
  const shifted = await detail.evaluate(el => Array.from(el.getContext('2d').getImageData(20, 0, 16, 1).data))
  await page.locator('.img-wrap').evaluate(el => { el.scrollLeft += 20 })
  await afterPaint(page)
  assert.deepEqual(await page.evaluate(() => window.decodes), { workers: 1, jobs: 1, released: 0 })
  await page.locator('.img-wrap').evaluate(el => { el.scrollTop += 400 })
  await page.waitForFunction(style => document.querySelector('canvas.detail').getAttribute('style') !== style, initial)
  assert.deepEqual(await page.evaluate(() => window.decodes), { workers: 1, jobs: 2, released: 0 })
  assert.deepEqual(await page.evaluate(() => window.patches), [
    [['file', 'module', 'orientation', 'rawHeight', 'rawWidth', 'region'], true, 518 * 972 * 4, []],
    [['region'], true, (518 * 400 + 20 * 572) * 4, [
      { x: 0, y: 572, width: 518, height: 400 },
      { x: 498, y: 0, width: 20, height: 572 }
    ]]
  ])
  assert.deepEqual(await detail.evaluate(el => Array.from(el.getContext('2d').getImageData(0, 0, 16, 1).data)), shifted)
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  assert.equal(await page.evaluate(() => window.decodes.released), 1)
})

test('[A5] reversing a diagonal 1:1 pan matches a fresh crop at every pixel', async t => {
  const width = 8000, height = 6000
  const url = 'https://images.example/pattern.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_pattern', title: 'pattern', url, width, height } }, ...rows(40)
  ], true)
  const body = stripedProgressive(width, height)
  // Vary the second scan across both axes, keeping the leading Huffman bit zero.
  const blocks = width * height / 64
  for (let i = 0; i < blocks; i++) body[body.length - blocks - 2 + i] = (i * 37 + Math.floor(i / 1000)) % 128
  await page.route(url, route => route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body }))
  await page.setViewportSize({ width: 390, height: 699 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor()
  const move = async (x, y) => {
    const before = await detail.getAttribute('style')
    await page.locator('.img-wrap').evaluate((el, [x, y]) => el.scrollBy(x, y), [x, y])
    await page.waitForFunction(style => document.querySelector('canvas.detail').getAttribute('style') !== style, before)
  }
  const compare = (save = false) => detail.evaluate((el, save) => {
    const data = el.getContext('2d').getImageData(0, 0, el.width, el.height).data
    if (save) window.reference = data
    return data.findIndex((value, index) => value !== window.reference[index])
  }, save)
  await compare(true)
  for (const [dx, dy] of [[87, 117], [-120, 143], [135, 0], [0, -97]]) {
    await move(dx, dy)
    await move(-dx, -dy)
    assert.equal(await compare(), -1)
  }
})

test('[A5] EXIF rotation survives JPEG pans with region-only messages', async t => {
  const url = 'https://images.example/rotated.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_rotated', title: 'rotated', url, width: 6000, height: 8000 } }, ...rows(60)
  ], true)
  const jpeg = stripedProgressive(8000, 6000)
  // EXIF orientation 6 rotates the vertical stripes clockwise into horizontal ones.
  const exif = Buffer.from('ffe1002245786966000049492a0008000000010012010300010000000600000000000000', 'hex')
  await page.route(url, route => route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
    body: Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)]) }))
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor()
  const initial = await detail.getAttribute('style')
  await page.locator('.img-wrap').evaluate(el => { el.scrollLeft += 400 })
  await page.waitForFunction(style => document.querySelector('canvas.detail').getAttribute('style') !== style, initial)
  const pixels = await detail.evaluate(el => Array.from(el.getContext('2d').getImageData(0, 0, 1, 16).data)
    .filter((_, i) => i % 4 === 0))
  for (let i = 1; i < pixels.length; i++) assert.ok(Math.abs(pixels[i] - pixels[i - 1]) > 50, String(pixels))
})

test('[A5] resizing or closing a tiled JPEG releases redundant canvases and pending worker work', async t => {
  const width = 8000, height = 6000, url = 'https://images.example/tiles.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_tiles', title: 'tiles', width, height, url } }, ...rows(40)
  ], true, [], 2)
  const body = stripedProgressive(width, height)
  await page.route(url, r => r.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body }))
  await page.addInitScript(() => {
    window.crops = []
    window.Worker = class extends Worker {
      postMessage(message, ...args) {
        if (message.region) {
          window.crops.push({ region: message.region, file: !!message.file })
          if (window.hold) {
            window.blocked = this
            return
          }
        }
        super.postMessage(message, ...args)
      }
      terminate() {
        if (window.blocked === this) window.stopped = true
        super.terminate()
      }
    }
  })
  await page.setViewportSize({ width: 1366, height: 1024 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.locator('.original-size').tap()
  const tiles = page.locator('canvas.detail:visible')
  await tiles.nth(1).waitFor()
  const spare = await tiles.nth(1).elementHandle()
  await page.setViewportSize({ width: 390, height: 844 })
  // The spare is removed before the resized crop is painted. Panning to a
  // disjoint area during that decode would intentionally cancel the worker.
  await page.waitForFunction(() => {
    const canvases = document.querySelectorAll('canvas.detail')
    if (canvases.length !== 1) return false
    const r = canvases[0].getBoundingClientRect()
    return r.left <= 0 && r.top <= 0 && r.right >= innerWidth && r.bottom >= innerHeight
  })
  assert.equal(await spare.evaluate(el => el.width * el.height), 0)
  await page.evaluate(() => { window.hold = true })
  await page.locator('.img-wrap').evaluate(el => { el.scrollLeft = 0 })
  await page.waitForFunction(() => window.blocked)
  const crops = await page.evaluate(() => window.crops)
  assert.equal(crops.at(-1).region.x, 0)
  assert.equal(crops.filter(crop => crop.file).length, 1)
  assert.ok(crops.every(({ region }) => region.outputWidth * region.outputHeight <= 4_194_304))
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  assert.ok(await page.evaluate(() => window.stopped))
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  assert.equal(await page.locator('.detail-error, canvas.detail').count(), 0)
})

test('browser-only touch photos automatically refine in place and reuse the source across pinches', async t => {
  const url = 'https://images.example/progressive.jpg'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_big', title: 'big', url, width: 10000, height: 8000 } }, ...rows(60)
  ], true)
  await page.setViewportSize({ width: 390, height: 844 })
  // Supply a progressive JPEG header and simulate only its resized browser decode.
  await page.route(url, route => route.fulfill({
    contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
    body: Buffer.from([255, 216, 255, 194, 0, 11, 8, 31, 64, 39, 16, 1, 1, 17, 0, 255, 217])
  }))
  await page.addInitScript(() => {
    const decode = window.createImageBitmap
    window.createImageBitmap = (file, options) => {
      if (file.type !== 'image/jpeg') return decode(file, options)
      const canvas = document.createElement('canvas')
      canvas.width = options.resizeWidth
      canvas.height = options.resizeHeight
      return decode(canvas)
    }
  })
  await open()
  await page.locator('#card-0 .shown').waitFor()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('canvas[data-photo].visible')
  assert.ok(await page.locator('canvas[data-photo]').evaluate(el => el.width > 1800 && el.width * el.height <= 3_000_000))
  await page.getByRole('button', { name: '放大', exact: true }).tap()
  assert.equal(await page.locator('.detail.native img, .detail-error').count(), 0)
  let attempts = 0
  await page.route(url, route => {
    attempts++
    return route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="8000"/>' })
  })
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const original = page.locator('.detail.native img')
  await original.waitFor()
  assert.equal(await original.getAttribute('src'), url)
  assert.equal(await page.locator('.detail-error, a[href="' + url + '"]').count(), 0)
  const element = await original.elementHandle()
  const layer = page.locator('.overlay')
  const touches = span => [195 - span, 195 + span].map((clientX, identifier) => ({ clientX, clientY: 422, identifier }))
  await layer.dispatchEvent('touchstart', { touches: touches(90) })
  await layer.dispatchEvent('touchmove', { touches: touches(60) })
  await layer.dispatchEvent('touchend', { changedTouches: touches(60) })
  await page.waitForFunction(() => document.querySelector('[data-photo]').clientWidth < 9000)
  assert.equal(await original.evaluate((el, previous) => el === previous, element), true)
  assert.equal(attempts, 1)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  assert.equal(await original.count(), 0)
  assert.equal(await element.evaluate(el => el.getAttribute('src')), '')
  assert.equal(page.context().pages().length, 1)
})

function stripePng(width, height) {
  const line = Buffer.alloc(width + 1)
  for (let x = 0; x < width; x += 2) line[x + 1] = 255
  return png(width, height, 0, Buffer.alloc(line.length * height, line))
}

test('[A5] a failed detail can recover after returning to fit and choosing original size again', async t => {
  const width = 4096, height = 2048, url = 'https://images.example/retry.png'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_retry', title: 'detail', width, height, url } }, ...rows(40)
  ], true)
  const body = stripePng(width, height)
  let images = 0
  await page.route(url, route => {
    if (route.request().resourceType() === 'fetch') return route.abort()
    if (++images === 2) return route.abort('internetdisconnected')
    return route.fulfill({ contentType: 'image/png', body, headers: { 'Cache-Control': 'no-store' } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .shown').waitFor()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('canvas[data-photo].visible')
  const zoom = page.locator('.original-size')
  await zoom.tap()
  await page.locator('.detail-error button').waitFor()
  await page.locator('.img-wrap').evaluate(el => el.scrollBy(180, 0))
  await afterPaint(page)
  assert.equal(images, 2)
  await zoom.tap()
  await page.waitForSelector('[data-photo].fit')
  await afterPaint(page)
  assert.equal(images, 2)
  await zoom.tap()
  const detail = page.locator('.detail.native img')
  await detail.waitFor()
  assert.equal(await detail.evaluate(img => img.naturalWidth), width)
  assert.equal(await page.locator('.detail-error').count(), 0)
  assert.equal(images, 3)
  await page.keyboard.press('Escape')
  await detail.waitFor({ state: 'detached' })
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  assert.equal(await page.locator('.detail-error').count(), 0)
})

test('[A5] retry after both detail decoders failed gives a transient worker failure another chance', async t => {
  const width = 4096, height = 2048, url = 'https://images.example/detail.jpg'
  const body = greyJpeg(width, height)
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_detail', title: 'detail', width, height, url } }, ...rows(40)
  ], true)
  await page.route(url, r => r.request().resourceType() === 'image' ? r.abort() :
    r.fulfill({ contentType: 'image/jpeg', body, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(size => {
    const create = URL.createObjectURL.bind(URL)
    URL.createObjectURL = file => create(file.size === size ? new Blob(['invalid'], { type: 'image/jpeg' }) : file)
    window.crops = 0
    window.Worker = class extends Worker {
      postMessage(msg, ...args) {
        if (msg.region && ++window.crops === 1) throw Error('One failed crop')
        super.postMessage(msg, ...args)
      }
    }
  }, body.length)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.locator('.original-size').tap()
  const retry = page.locator('.detail-error button')
  await retry.waitFor()
  await afterPaint(page)
  assert.equal(await page.evaluate(() => window.crops), 1)
  await retry.tap()
  await page.waitForSelector('canvas.detail:visible, .detail-error')
  assert.equal(await page.evaluate(() => window.crops), 2)
  await page.locator('canvas.detail').waitFor()
  assert.equal(await retry.count(), 0)
})

test('[A5] 1:1 on a large PNG resolves single-pixel stripes from the original without a native detail image', async t => {
  const width = 8100, height = 4000
  const url = 'https://images.example/striped.png'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_stripes', title: 'stripes', url, width, height } }, ...rows(60)
  ], true)
  const body = stripePng(width, height)
  await page.setViewportSize({ width: 390, height: 844 })
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body })
  })
  await open()
  await page.locator('#card-0 .shown').waitFor({ timeout: 15000 })
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  const detail = page.locator('canvas.detail:visible')
  await detail.waitFor()
  const stripes = await detail.evaluate(el => {
    const data = el.getContext('2d').getImageData(0, 0, 3, 1).data
    return [data[0], data[4], data[8]]
  })
  assert.equal(Math.abs(stripes[0] - stripes[1]), 255)
  assert.equal(stripes[0], stripes[2])
  assert.equal(await page.locator('.detail.native img').count(), 0)
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  assert.equal(requests, 1)
})

test('[A1 A5] original pixels span a high-density viewport in bounded patches through a reverse pan', async t => {
  const width = 8100, height = 4000, url = 'https://images.example/pixel-grid.png'
  const list = [...rows(1), { data: { name: 't3_grid', title: 'stripes', width, height, url } }, ...rows(50, 'other')]
  const { page } = await fixture(t, () => list, true, [], 2)
  // Alternate both axes. Slightly different shades every 13 rows also
  // catch a sharp but mispositioned patch after a pan or reversal.
  // Encode the pattern as white with varying alpha. The detail layer
  // must composite on black, without showing the blurry overview behind.
  const stride = width * 2 + 1
  const rowsOfPixels = Buffer.alloc(stride * height)
  for (let y = 0; y < height; y++) {
    const shade = Math.floor(y / 13) % 6
    const first = y % 2 ? 255 - shade : shade
    rowsOfPixels.fill(Buffer.from([255, first, 255, 255 - first]), y * stride + 1, (y + 1) * stride)
  }
  const body = png(width, height, 4, rowsOfPixels)
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/png', body, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.setViewportSize({ width: 1366, height: 1024 })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖', { exact: true }).tap()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('img[data-region-photo].visible')
  await page.locator('.original-size').tap()
  await page.waitForSelector('canvas.detail:visible')
  const check = async () => {
    await page.waitForFunction(() => {
      const bounds = [...document.querySelectorAll('canvas.detail')].map(el => el.getBoundingClientRect())
      return bounds.length && bounds.every(r => r.left >= -0.1 && r.top >= -0.1 &&
        r.right <= innerWidth + 0.1 && r.bottom <= innerHeight + 0.1) &&
        Math.abs(bounds.reduce((a, b) => a + b.width * b.height, 0) - innerWidth * innerHeight) < 100
    })
    await afterPaint(page)
    const areas = await page.locator('canvas.detail').evaluateAll(tiles => tiles.map(tile => tile.width * tile.height))
    assert.ok(areas.every(area => area <= 4_194_304))
    const size = page.viewportSize()
    assert.equal(areas.reduce((a, b) => a + b, 0), size.width * size.height * 4)
    // Sample the composited screen, including the boundary at its centre.
    const clip = { x: Math.floor(size.width / 2) - 64, y: Math.floor(size.height / 2) - 24, width: 128, height: 48 }
    const shot = await page.screenshot({ clip })
    const missed = await page.evaluate(async ({ data, clip }) => {
      const image = new Image()
      image.src = 'data:image/png;base64,' + data
      await image.decode()
      const c = document.createElement('canvas')
      c.width = image.width
      c.height = image.height
      const ctx = c.getContext('2d')
      ctx.drawImage(image, 0, 0)
      const pixels = ctx.getImageData(0, 0, c.width, c.height).data
      const photo = document.querySelector('[data-photo]').getBoundingClientRect()
      const left = Math.round((clip.x - photo.left) * devicePixelRatio)
      const top = Math.round((clip.y - photo.top) * devicePixelRatio)
      let horizontal = 0, vertical = 0, misplaced = 0
      for (let y = 0; y < c.height; y++) {
        const shade = Math.floor((y + top) / 13) % 6
        for (let x = 0; x < c.width; x++) {
          const i = 4 * (y * c.width + x)
          if (x && Math.abs(pixels[i] - pixels[i - 4]) < 245) horizontal++
          if (y && Math.abs(pixels[i] - pixels[i - 4 * c.width]) < 245) vertical++
          if (pixels[i] !== ((x + left + y + top) % 2 ? 255 - shade : shade)) misplaced++
        }
      }
      return { horizontal, vertical, misplaced }
    }, { data: shot.toString('base64'), clip })
    assert.deepEqual(missed, { horizontal: 0, vertical: 0, misplaced: 0 })
  }
  await check()
  const track = page.locator('.img-wrap.zoomed')
  for (const dir of [1, -1]) {
    await track.evaluate((el, dir) => el.scrollBy(dir * 75, dir * 91), dir)
    await check()
  }
  await page.setViewportSize({ width: 1365, height: 1023 })
  await check()
  await page.getByText('查看报告', { exact: true }).tap()
  await page.locator('dialog summary').first().tap()
  await page.locator('dialog details p').filter({ hasText: /分块 1:1 .*画布 2732×1024/ }).first().waitFor()
  // Rounding the new centre differs by engine. At least one of the two
  // smaller patches stays entirely inside its old canvas.
  const samples = await page.locator('dialog details p').allTextContents()
  assert.ok(samples.some(line => /分块 1:1 .*沿用 100% 画布 2730×1023/.test(line)))
  await page.keyboard.press('Escape')
  const tiles = await page.locator('canvas.detail').elementHandles()
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  for (const tile of tiles) assert.equal(await tile.evaluate(el => el.width * el.height), 0)
  assert.equal(requests, 1)
})

test('animated transitions reuse the bounded overview without a second large image request', async t => {
  const url = 'https://images.example/transition.jpg'
  const width = 8000, height = 5000
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_large', title: 'large', url, width, height } }, ...rows(60)
  ], true)
  const requests = []
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(url, route => {
    requests.push(route.request().resourceType())
    return route.fulfill({
      contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' },
      body: greyJpeg(width, height)
    })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img[data-region-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Catch the slide inside the page. It may be gone before a second call from here.
  await page.evaluate(() => {
    window.slide = new Promise(resolve => {
      new MutationObserver((_, observer) => {
        const img = document.querySelector('.page img')
        if (!img) return
        observer.disconnect()
        const { src } = img
        resolve(img.decode().then(() => ({ src, width: img.naturalWidth })))
      }).observe(document.querySelector('.overlay'), { childList: true, subtree: true })
    })
  })
  await page.keyboard.press('ArrowDown')
  const slide = await page.evaluate(() => window.slide)
  assert.match(slide.src, /^blob:/)
  assert.ok(slide.width < 2048)
  await page.locator('.page img').waitFor({ state: 'detached' })
  assert.deepEqual(requests, ['fetch'])
})

test('140 MP originals stay card-sized through grid scroll, lightbox and return', async t => {
  const width = 10000, height = 14000
  const body = greyJpeg(width, height)
  const list = rows(32).map(({ data }) => ({ data: { ...data, width, height, url: data.url.replace('.svg', '.jpg') } }))
  const { page, open } = await fixture(t, () => list, true)
  await page.setViewportSize({ width: 390, height: 844 })
  const types = []
  await page.route('https://images.example/*.jpg', route => {
    types.push(route.request().resourceType())
    return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body })
  })
  await open()
  for (const i of [0, 4, 8]) {
    await page.evaluate(index => scrollTo(0, index * 549), i)
    const img = page.locator('#card-' + i + ' img.shown[data-region-photo]')
    await img.waitFor({ timeout: 15000 })
    assert.deepEqual(await img.evaluate(el => [el.naturalWidth, el.naturalHeight]), [390, 546])
  }
  await page.locator('#card-8 .img').tap()
  await page.waitForSelector('[data-photo][alt="sky8"].visible')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-8[data-returned] .img:focus')
  assert.ok(types.length > 2 && types.every(type => type === 'fetch'))
})

const captionRows = () => rows(2).map(({ data }) => ({ data: {
  ...data, title: 'Very long image caption describing the bright comet crossing the horizon in midwinter under the moonlight',
  author: 'sky_observer', score: 34567, num_comments: 128, created_utc: Date.now() / 1000 - 2800
} }))

test('[A1 A4 A5] a held image retry cannot run on the next failed photo', async t => {
  const { page } = await fixture(t)
  let loads = 0
  await page.route(/\/sky[12]\.svg$/, route => {
    loads++
    return route.fulfill({ status: 404, body: '' })
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').click()
  await page.getByText('等待换帖', { exact: true }).click()
  const retry = page.getByRole('button', { name: '重新加载图片' })
  async function move(key, index) {
    await page.keyboard.press(key)
    await page.waitForFunction(i => history.state.rmLightbox === 't3_sky' + i, index)
    await retry.waitFor()
  }
  await move('ArrowDown', 1)
  await move('ArrowDown', 2)
  for (const mouse of [true, false]) {
    await move('ArrowUp', 1)
    if (mouse) { await retry.hover(); await page.mouse.down() }
    else { await retry.focus(); await page.keyboard.down('Space') }
    await move('ArrowDown', 2)
    const before = loads
    if (mouse) await page.mouse.up()
    else await page.keyboard.up('Space')
    await afterPaint(page)
    assert.equal(loads, before)
    assert.doesNotMatch(await page.locator('.diagnostics .live').getAttribute('title'), /重试/)
  }
  await retry.click()
  await page.getByTitle(/重试 1 次/).waitFor()
})

for (const [many, touch] of [[false, true], [true, true], [false, false]]) {
  test('[A1 A4 A5 A7] album counts stay onscreen with a failed image, measurement and pagination, long=' + many + ', touch=' + touch, async t => {
    const next = Promise.withResolvers()
    t.after(() => next.resolve([]))
    const list = many ? [...rows(998, 'before'), ...captionRows()] : captionRows()
    const ids = many ? Array.from({ length: 12 }, (_, n) => 'moon' + n) : ['moon', 'star']
    Object.assign(list.at(-1).data, {
      ...many ? { author: 'sky_horizon_observer', score: 345678, num_comments: 1289, created_utc: Date.now() / 1000 - 28000 } : {},
      url: 'https://www.reddit.com/gallery/sky', is_gallery: true,
      gallery_data: { items: ids.map(media_id => ({ media_id })) },
      media_metadata: Object.fromEntries(ids.map(id => [id, { status: 'valid', e: 'Image', m: 'image/png',
        s: { u: 'https://i.redd.it/' + id + '.png', x: 1200, y: 900 } }]))
    })
    const { page, calls } = await fixture(t, n => n === 1 ? list : next.promise, touch)
    const press = touch ? 'tap' : 'click'
    let fail = true
    await page.route('https://i.redd.it/**', r => fail ? r.fulfill({ status: 404, body: '' }) :
      r.fulfill({ contentType: 'image/png', body: png(1200, 900, 0, Buffer.alloc(1201 * 900)) }))
    await page.setViewportSize({ width: 320, height: 568 })
    await page.goto(homeUrl() + 'r/space?debug=1')
    if (many) {
      await page.waitForSelector('#card-0 .shown')
      await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
    }
    await page.locator('#card-' + (list.length - 2) + ' .img')[press]()
    await page.getByText('等待换帖', { exact: true })[press]()
    await page.keyboard.press('ArrowDown')
    const retry = page.getByRole('button', { name: '重新加载图片' })
    await retry.waitFor()
    await page.waitForSelector('.edge-spinner')
    if (many) {
      for (let i = 1; i < ids.length; i++) await page.keyboard.press('ArrowRight')
      await page.getByText('图集 12/12').waitFor()
      await page.getByText('帖子 1000 / 1000+').waitFor()
      await retry.waitFor()
    }
    await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
    const items = ['.photo-error', '.caption .title', '.caption .meta', '.caption .album', '.caption .counter']
    const arrows = touch ? [] : ['.nav-zone.left .nav-face', '.nav-zone.right .nav-face', '.nav-btn.up', '.nav-btn.down']
    const sizes = [[320, 568], [568, 320], [320, 480], [480, 320], [375, 320]]
    for (const [width, height] of sizes) {
      await page.setViewportSize({ width, height })
      await assertSeparated(page, [...items, '.diagnostics section', '.edge-spinner .btn-spinner', ...arrows])
      assert.ok(await retry.evaluate(el => {
        const r = el.getBoundingClientRect()
        return [r.left + 2, r.left + r.width / 2, r.right - 2].every(x => el.contains(document.elementFromPoint(x, r.top + r.height / 2)))
      }))
      assert.ok(await page.locator('.caption .album, .caption .counter').evaluateAll(fields =>
        fields.every(el => el.scrollWidth <= el.clientWidth + 1)))
      await page.locator('.brief')[press]()
      await assertSeparated(page, [...items, '.edge-spinner .btn-spinner'])
      await page.locator('.brief')[press]()
    }
    next.resolve(502)
    await page.waitForSelector('.hint.edge-notice')
    for (const [width, height] of sizes.toReversed()) {
      await page.setViewportSize({ width, height })
      if (!touch) await page.mouse.move(width / 2, 16)
      await assertSeparated(page, [...items, '.diagnostics section', '.hint.edge-notice', ...arrows])
      if (!touch) assert.ok(await page.locator('.hint.edge-notice').evaluate(el => {
        const r = el.getBoundingClientRect()
        return [r.left + 4, r.right - 4].every(x => el.contains(document.elementFromPoint(x, r.top + r.height / 2)))
      }))
      assert.ok(await retry.evaluate(button => {
        const r = button.getBoundingClientRect()
        return button.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
      }))
    }
    await page.getByRole('button', { name: '查看报告' })[press]()
    await page.getByRole('button', { name: '关闭报告' })[press]()
    fail = false
    await retry[press]()
    await page.waitForSelector('[data-photo].visible')
    await assertSeparated(page, [...items.slice(1), '.diagnostics section'])
    assert.equal(await page.locator('.caption .album').innerText(), many ? '图集 12/12' : '图集 1/2')
    if (!touch) {
      await page.locator('.nav-zone.right .nav-face').click()
      await page.getByText('图集 2/2').waitFor()
    }
    assert.equal(calls.length, 2)
  })
}

for (const state of ['photo failed', 'photo loading', 'page loading', 'landscape caption']) {
  test('[A3 A5 A7] enlarged viewer separates measurement and feedback under weak network, ' + state, async t => {
    const gate = Promise.withResolvers()
    t.after(() => gate.resolve([]))
    const { page, calls } = await fixture(t, n => n === 1 ? captionRows() : state === 'page loading' ? gate.promise : 502, true)
    if (state.startsWith('photo')) {
      await page.route('**/sky1.svg', route => state === 'photo loading' ? undefined : route.fulfill({ status: 404 }))
    }
    const short = state === 'landscape caption'
    await page.setViewportSize(short ? { width: 568, height: 320 } : { width: 320, height: 568 })
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.waitForSelector('#card-0 .shown')
    await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible')
    await page.getByText('等待换帖', { exact: true }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.locator('.brief').tap()
    await page.locator('.diagnostics .live').waitFor()
    const elements = ['.diagnostics section', '.overlay .caption .title',
      state === 'page loading' ? '.edge-spinner' : '.hint.edge-notice']
    if (state === 'photo loading') elements.push('.overlay .spinner')
    if (state === 'photo failed') elements.push('.overlay .photo-error')
    for (const selector of elements) await page.waitForSelector(selector)
    await assertSeparated(page, elements)
    if (state === 'photo failed') {
      const button = page.locator('.photo-error button')
      assert.ok(await button.evaluate(el => {
        const r = el.getBoundingClientRect()
        return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
      }))
    }
    assert.equal(calls.length, 2)
  })
}

test('[A3 A5 A7] short landscape keeps the caption onscreen through a photo error and pending page', async t => {
  const listing = Promise.withResolvers()
  t.after(() => listing.resolve([]))
  const { page, calls } = await fixture(t, n => n === 1 ? captionRows() : listing.promise, true)
  await page.route('**/sky1.svg', r => r.fulfill({ status: 404 }))
  await page.setViewportSize({ width: 568, height: 320 })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.locator('.brief').tap()
  await page.locator('.diagnostics .live').waitFor()
  await page.waitForSelector('.photo-error button')
  const items = ['.diagnostics section', '.photo-error', '.overlay .caption .info']
  for (const size of [16, 20]) {
    await page.evaluate(px => { document.documentElement.style.fontSize = px + 'px' }, size)
    await assertSeparated(page, [...items, '.edge-spinner'])
  }
  listing.resolve(502)
  await page.waitForSelector('.hint.edge-notice')
  await assertSeparated(page, [...items, '.hint.edge-notice'])
  assert.equal(calls.length, 2)
})

test('[A4 A5] reading starts at the top, rotates around the same paragraph and releases the next swipe', async t => {
  const width = 1080, height = 8000, url = 'https://images.example/atlas.png'
  const { page, open, calls } = await fixture(t, () => [
    { data: { name: 't3_atlas', title: 'Atlas', url, width, height } }, ...rows(60)
  ], true, [], 3)
  const body = png(width, height, 0, Buffer.alloc((width + 1) * height))
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/png', body, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.touchscreen.tap(190, 340)
  await page.waitForSelector('[data-photo].visible.fit')
  const read = page.getByRole('button', { name: '适宽阅读' })
  await read.tap()
  await page.waitForSelector('.img-wrap.zoomed')
  const image = page.locator('[data-photo].visible')
  const original = page.getByRole('button', { name: '1:1 原始大小' })
  assert.equal(await page.locator('.guide .ratio').textContent(), '适宽')
  assert.equal(await original.getAttribute('aria-pressed'), 'false')
  assert.equal((await image.boundingBox()).y, 0)
  assert.equal((await image.boundingBox()).width, 390)
  const track = page.locator('.img-wrap')
  await track.evaluate(el => { el.scrollTop = el.scrollHeight * 0.66 - el.clientHeight / 2 })
  await afterPaint(page)
  for (const [w, h] of [[844, 390], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h })
    await page.waitForFunction(w => {
      const r = document.querySelector('[data-photo]').getBoundingClientRect()
      return Math.abs(r.width - w) < 1 && Math.abs((innerHeight / 2 - r.top) / r.height - 0.66) < 0.001
    }, w)
  }
  await track.evaluate(el => { el.scrollTop = el.scrollHeight })
  const point = clientY => [{ clientX: 160, clientY, identifier: 0 }]
  async function swipe() {
    await image.dispatchEvent('touchstart', { touches: point(710) })
    await image.dispatchEvent('touchmove', { touches: point(160) })
    await image.dispatchEvent('touchend', { changedTouches: point(160) })
  }
  await swipe()
  await afterPaint(page)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_atlas')
  await page.getByRole('button', { name: '返回适屏大小' }).tap()
  await read.waitFor()
  await original.tap()
  await page.waitForSelector('.img-wrap.zoomed')
  assert.equal((await image.boundingBox()).width, 360)
  assert.equal(await original.getAttribute('aria-pressed'), 'true')
  await page.keyboard.press('Escape')
  await read.waitFor()
  await read.press('Enter')
  await page.waitForSelector('.locator.vertical:focus')
  await page.keyboard.press('End')
  await page.waitForFunction(() => {
    const track = document.querySelector('.img-wrap')
    return track.scrollHeight > track.clientHeight && Math.abs(track.scrollTop + track.clientHeight - track.scrollHeight) <= 1
  })
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay:focus')
  await read.waitFor()
  await swipe()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  assert.equal(await read.count(), 0)
  assert.equal(requests, 1)
  assert.equal(calls.length, 1)
})

test('[A5] the photo map tracks the visible area and the final tap wins without reloading', async t => {
  const width = 2400, height = 1600, url = 'https://images.example/sky-map.png'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_map', title: 'Map', url, width, height } }, ...rows(60)
  ], true)
  const body = png(width, height, 0, Buffer.alloc((width + 1) * height))
  let requests = 0
  await page.route(url, route => {
    requests++
    return route.fulfill({ contentType: 'image/png', body, headers: { 'Access-Control-Allow-Origin': '*' } })
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.locator('.original-size').tap()
  const map = page.getByRole('button', { name: '原图导航' })
  await map.waitFor()
  assert.equal(await page.locator('.guide .ratio').textContent(), '1:1')
  const box = await map.locator('canvas').boundingBox()
  const tap = (x, y) => page.touchscreen.tap(box.x + x * box.width, box.y + y * box.height)
  await tap(0.8, 0.7)
  await tap(0.2, 0.3)
  await page.waitForFunction(() => {
    const rect = document.querySelector('[data-photo]').getBoundingClientRect()
    return Math.abs((innerWidth / 2 - rect.left) / rect.width - 0.2) < 0.02 &&
      Math.abs((innerHeight / 2 - rect.top) / rect.height - 0.3) < 0.02
  })
  const frame = await map.locator('.window').boundingBox()
  assert.ok(Math.abs((frame.x + frame.width / 2 - box.x) / box.width - 0.2) < 0.02)
  assert.ok(Math.abs((frame.y + frame.height / 2 - box.y) / box.height - 0.3) < 0.02)
  await map.press('ArrowRight')
  await page.waitForFunction(() => document.querySelector('.img-wrap').scrollLeft > 400)
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  assert.equal(await map.count(), 0)
  assert.equal(requests, 1)
})

for (const regional of [false, true]) {
  test('[A5] a transparent PNG composites once on the paper behind ' + (regional ? 'tiled crops' : 'native detail'), async t => {
    const [width, height] = regional ? [5850, 5500] : [2400, 1600]
    const url = 'https://images.example/alpha.png'
    const { page, open } = await fixture(t, () => [
      { data: { name: 't3_alpha', title: 'Outline', url, width, height } }, ...rows(60)
    ], true, [], regional ? 2 : 1)
    await page.setViewportSize(regional ? { width: 1365, height: 1023 } : { width: 390, height: 844 })
    const row = Buffer.alloc(width * 2 + 1)
    if (!regional) row.fill(Buffer.from([0, 128]), 1)
    const body = png(width, height, 4, Buffer.alloc(row.length * height, row))
    await page.route(url, route => route.fulfill({ contentType: 'image/png', body, headers: { 'Access-Control-Allow-Origin': '*' } }))
    await page.addInitScript(() => localStorage.setItem('CapacitorStorage.photo-backdrop', '"white"'))
    await open()
    await page.locator('#card-0 .shown').waitFor()
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible.fit')

    async function sample(checker = false) {
      const { left, top } = await page.locator('[data-photo]').evaluate(el => el.getBoundingClientRect())
      const clip = { x: regional ? 664 : 180, y: regional ? 493 : 390, width: 40, height: 40 }
      const shot = await page.screenshot({ clip, scale: 'css' })
      const pixels = await page.evaluate(async data => {
        const img = new Image()
        img.src = 'data:image/png;base64,' + data
        await img.decode()
        const ctx = document.createElement('canvas').getContext('2d')
        ctx.drawImage(img, 0, 0)
        return Array.from(ctx.getImageData(0, 0, 40, 40).data)
      }, shot.toString('base64'))
      for (let row = 0; row < 40; row++) for (let col = 0; col < 40; col++) {
        const x = clip.x + col - left, y = clip.y + row - top
        if (checker && (x % 10 < 2 || y % 10 < 2 || x % 10 > 8 || y % 10 > 8)) continue
        const dark = checker && (Math.floor(x / 10) + Math.floor(y / 10)) % 2
        const expected = (dark ? 210 : 255) * (regional ? 1 : 127 / 255)
        const actual = pixels[(row * 40 + col) * 4]
        assert.ok(Math.abs(actual - expected) <= 2, 'at ' + [x, y] + ' expected red ' + expected + ', got ' + actual)
      }
    }
    await sample()
    await page.locator('.original-size').tap()
    if (regional) await page.locator('canvas.detail').nth(1).waitFor()
    else await page.waitForSelector('.detail.native img')
    await afterPaint(page)
    await sample()
    // Simulate another tab changing the setting while the same detail is visible.
    await page.evaluate(() => {
      const key = 'CapacitorStorage.photo-backdrop'
      localStorage.setItem(key, '"checker"')
      window.dispatchEvent(new StorageEvent('storage', { key, storageArea: localStorage, oldValue: '"white"', newValue: '"checker"' }))
    })
    await page.waitForFunction(() => getComputedStyle(document.querySelector('[data-photo]')).backgroundImage.includes('gradient'))
    await sample(true)
    const detail = page.locator(regional ? 'canvas.detail' : '.detail.native').last()
    const before = await detail.getAttribute('style')
    await page.locator('.img-wrap').evaluate(el => el.scrollBy(97, -83))
    await page.waitForFunction(({ before, regional }) =>
      [...document.querySelectorAll(regional ? 'canvas.detail' : '.detail.native')].at(-1).getAttribute('style') !== before,
    { before, regional })
    await afterPaint(page)
    await sample(true)
  })
}
