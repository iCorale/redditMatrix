import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, delayChunk, fixture, homeUrl, interruptRestore, rows, viewerChunk } from './fixture.mjs'
import { serveTone } from './tone.mjs'

const measurementChunk = /\/assets\/diagnosticTools-[^/]+\.js$/
const phone = { width: 390, height: 844 }

async function deferChunk(t, page, chunk) {
  const { finish } = await delayChunk(t, page, chunk)
  return async () => {
    const loaded = page.waitForResponse(chunk)
    finish()
    await (await loaded).finished()
    await afterPaint(page)
  }
}

for (const input of ['wheel', 'PageDown', 'diagonal wheel', 'modified key', 'busy wheel', 'busy PageDown',
  'rotate', 'second tap', 'cancel', 'slight', 'layout', 'deferred wheel', 'rotated wheel',
  'wheel after layout', 'wheel before tap', 'wheel before rotation']) {
  test('[A2 A3 A8] pending viewer follows the latest grid input: ' + input, async t => {
    const { page, open, calls } = await fixture(t, () => rows(180), true)
    await page.setViewportSize(phone)
    const release = await deferChunk(t, page, viewerChunk)
    await open()
    await page.waitForSelector('#card-0 .shown')
    const first = page.locator('#card-0 .img')
    const length = await page.evaluate(() => history.length)
    const key = input.endsWith('PageDown')
    const queueWheel = () => page.evaluate(() => {
      window.queuedWheel = new WheelEvent('wheel', { deltaX: -2100, deltaY: 1800 })
    })
    if (input === 'wheel before tap') await queueWheel()
    if (key) await first.press('Enter')
    else await first.tap()
    await page.waitForSelector('.opening')
    if (input.startsWith('busy')) {
      // Block the same dispatch after the grid records intent. The first
      // scroll may not reach JS until a busy main thread becomes available.
      await page.evaluate(name => window.addEventListener(name, () => {
        const until = performance.now() + 350
        while (performance.now() < until);
      }, { once: true, passive: true }), key ? 'keydown' : 'wheel')
    }
    if (key) {
      await page.keyboard.press('PageDown')
      await page.waitForFunction(() => scrollY > 500)
    } else if (input === 'modified key') {
      // Model macOS Command+Down on runners with different key bindings.
      await page.evaluate(() => {
        dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', metaKey: true }))
        scrollTo(0, 1200)
      })
    } else if (input === 'deferred wheel' || input === 'rotated wheel' || input.startsWith('wheel before')) {
      if (input === 'wheel before rotation') await queueWheel()
      if (input === 'rotated wheel' || input === 'wheel before rotation') {
        await page.setViewportSize({ width: 844, height: 390 })
        await afterPaint(page)
        // Returning to the original width must not revive an old event.
        if (input === 'wheel before rotation') {
          await page.setViewportSize(phone)
          await afterPaint(page)
        }
      }
      // The compositor can scroll before the main thread delivers the wheel.
      if (!input.startsWith('wheel before')) await queueWheel()
      await page.evaluate(() => {
        addEventListener('scroll', () => dispatchEvent(window.queuedWheel), { once: true })
        scrollTo(0, 1800)
      })
      await page.waitForFunction(() => scrollY > 1500)
    } else if (input.endsWith('wheel')) {
      await page.mouse.wheel(input === 'diagonal wheel' ? -6500 : 0, 5800)
      await page.waitForFunction(() => scrollY > 5500)
    } else if (input === 'slight') {
      await page.mouse.wheel(0, 33)
      await page.waitForFunction(() => scrollY > 0)
    } else if (input === 'layout' || input === 'wheel after layout') {
      await page.evaluate(() => window.scrollTo(0, 1900))
      await page.waitForFunction(() => scrollY > 1500)
      if (input === 'wheel after layout') {
        // A later wheel with no movement must not claim the layout shift.
        await afterPaint(page)
        await page.evaluate(() => dispatchEvent(new WheelEvent('wheel', { deltaY: 1900 })))
      }
    } else if (input === 'rotate') {
      await page.setViewportSize({ width: 844, height: 390 })
      await page.evaluate(() => dispatchEvent(new Event('scroll')))
    } else if (input === 'second tap') await page.locator('#card-1 .img').tap()
    else await page.getByRole('button', { name: '取消打开' }).tap({ timeout: 2000 })
    await afterPaint(page)
    const cancel = key || input.endsWith('wheel') || input === 'modified key' || input === 'cancel'
    if (cancel) assert.equal(await page.locator('.opening').count(), 0)
    await release()
    await page.locator('.masonry[aria-busy=true]').waitFor({ state: 'detached' })
    if (cancel) {
      assert.equal(await page.locator('.overlay').count(), 0)
      assert.equal(await page.evaluate(() => history.length), length)
      assert.equal(await page.evaluate(() => history.state?.rmLightbox ?? null), null)
      if (input !== 'cancel') assert.ok(await page.evaluate(() => scrollY > 500))
    } else {
      await page.waitForSelector('[data-photo].visible')
      assert.equal(await page.evaluate(() => history.state.rmLightbox), input === 'second tap' ? 't3_sky1' : 't3_sky0')
    }
    assert.equal(calls.length, 1)
  })
}

const toneClip = { data: { name: 't3_tone', title: 'Tone', url: 'https://images.example/tone.mp4',
  width: 160, height: 90, thumbnail: 'https://images.example/still.svg' } }

async function openViewer(t, video = false, touch = true) {
  const { page, open } = await fixture(t, () => video ? [toneClip, ...rows(60)] : rows(60), touch)
  await page.setViewportSize(phone)
  await page.route('**/*.mp4', serveTone)
  await open()
  await page.locator('#card-0 .img')[touch ? 'tap' : 'click']()
  if (video) await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.15)
  else await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  return page
}

for (const action of ['tap', 'lock', 'menu', 'clean', 'zoom', 'hold', 'scrub']) {
  test('[A3 A5 A6 A8] rapid Back and Forward discard old viewer input: ' + action, async t => {
    const video = ['lock', 'hold', 'clean', 'scrub'].includes(action)
    const page = await openViewer(t, video)
    // WebKit maps the displayed 1× to 1.001 to keep its audio path stable.
    const rate = () => page.locator('.player video').evaluate(v => v.playbackRate)
    const normal = video ? await rate() : undefined
    if (action === 'lock' || action === 'hold') {
      const panel = page.locator('.video-gestures')
      const point = y => [{ clientX: 180, clientY: y, identifier: 0 }]
      await panel.dispatchEvent('touchstart', { touches: point(350) })
      await page.locator('.speed-feedback').waitFor()
      if (action === 'lock') {
        await panel.dispatchEvent('touchmove', { touches: point(450) })
        await panel.dispatchEvent('touchend', { changedTouches: point(450) })
        await page.getByLabel('已锁定 2×').waitFor()
      }
    } else if (action === 'scrub') {
      const rail = await page.locator('.scrub[aria-disabled=false]').boundingBox()
      await page.mouse.move(rail.x + rail.width * 0.7, rail.y + rail.height / 2)
      await page.mouse.down()
      await page.waitForSelector('.scrub .preview small')
    } else if (action === 'tap') await page.touchscreen.tap(195, 422)
    else if (action === 'menu') {
      await page.locator('.more-btn').tap()
      await page.waitForSelector('.more-menu')
    } else {
      await page.keyboard.press(action === 'zoom' ? 'z' : 'f')
      await page.waitForSelector(action === 'zoom' ? '.img-wrap.zoomed' : '.overlay.chrome-off')
    }
    await interruptRestore(page)
    await page.waitForSelector('.overlay')
    await afterPaint(page)
    if (action === 'scrub') {
      assert.equal(await page.locator('.scrub .preview small').count(), 0)
      await page.mouse.up()
    }
    if (video) await page.waitForFunction(() => {
      const node = document.querySelector('.player video')
      return node && !node.paused && node.currentTime > 0.1
    })
    else await page.waitForSelector('[data-photo].visible[alt="sky0"]')
    if (action === 'tap') await page.waitForTimeout(410)
    assert.equal(await page.evaluate(() => history.state.rmLightbox), video ? 't3_tone' : 't3_sky0')
    assert.equal(await page.locator('.overlay.chrome-off, .more-menu, .img-wrap.zoomed, .speed-feedback, .speed.locked').count(), 0)
    assert.ok(await page.evaluate(() => document.querySelector('.overlay').contains(document.activeElement)))
    if (video) assert.equal(await rate(), normal)
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(id => history.state.rmLightbox === id, video ? 't3_sky0' : 't3_sky1')
  })
}

for (const kind of ['desktop image', 'desktop background', 'touch video', 'touch photo']) {
  test('[A3 A4 A6] outside press dismisses only the menu, next press works: ' + kind, async t => {
    const touch = kind.startsWith('touch')
    const page = await openViewer(t, kind === 'touch video', touch)
    const y = kind === 'desktop background' ? 700 : 422
    const press = () => touch ? page.touchscreen.tap(195, y) : page.mouse.click(195, y)
    await page.locator('.more-btn')[touch ? 'tap' : 'click']()
    await page.waitForSelector('.more-menu')
    await press()
    await page.locator('.more-menu').waitFor({ state: 'detached' })
    if (touch) await page.waitForTimeout(410)
    await afterPaint(page)
    assert.equal(await page.evaluate(() => history.state.rmLightbox), kind === 'touch video' ? 't3_tone' : 't3_sky0')
    assert.equal(await page.locator('.overlay').count(), 1)
    assert.equal(await page.locator('.img-wrap.zoomed, .overlay.chrome-off').count(), 0)
    if (kind === 'touch video') assert.ok(await page.locator('.player video').evaluate(v => !v.paused))
    await press()
    if (kind === 'desktop image') await page.waitForSelector('.img-wrap.zoomed')
    if (kind === 'desktop background') await page.waitForSelector('#card-0 .img:focus')
    if (kind === 'touch photo') await page.waitForSelector('.overlay.chrome-off')
    if (kind === 'touch video') await page.waitForFunction(() => document.querySelector('.player video').paused)
  })
}

test('[A3 A4 A6] outside swipe can cancel, change post or activate an explicit control', async t => {
  const page = await openViewer(t, true)
  for (const cancel of [true, false]) {
    await page.locator('.more-btn').tap()
    await page.waitForSelector('.more-menu')
    const node = page.locator('.video-gestures')
    const at = y => [{ clientX: 180, clientY: y, identifier: 1 }]
    await node.dispatchEvent('touchstart', { touches: at(530) })
    await node.dispatchEvent('touchmove', { touches: at(130) })
    await node.dispatchEvent(cancel ? 'touchcancel' : 'touchend', { changedTouches: at(130) })
    await afterPaint(page)
    assert.equal(await page.locator('.more-menu').count(), 0)
    assert.equal(await page.evaluate(() => history.state.rmLightbox), cancel ? 't3_tone' : 't3_sky0')
    if (cancel) {
      await page.touchscreen.tap(195, 422)
      await page.waitForFunction(() => document.querySelector('.player video').paused)
    }
  }
  await page.locator('.more-btn').tap()
  await page.waitForSelector('.more-menu')
  await page.locator('.close-btn').tap()
  await page.waitForSelector('#card-1 .img:focus')
})

test('[A1 A3 A4] late measurement starts with the next complete switch', async t => {
  const { page, calls } = await fixture(t, undefined, true)
  const release = await deferChunk(t, page, measurementChunk)
  await page.goto(homeUrl() + 'r/space?debug=1')
  const requested = page.waitForRequest(measurementChunk)
  await page.locator('#card-0 .img').tap()
  await requested
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await release()
  await page.getByText('等待换帖').waitFor()
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky1')
  await page.keyboard.press('ArrowDown')
  await page.locator('.brief').filter({ hasText: /图片 \d+ ms/ }).tap()
  await page.getByText('图片 · #1').waitFor()
  assert.equal(calls.length, 1)
})

test('[A6] pausing after the first composited frame finishes the cover handoff', async t => {
  const clip = { data: { name: 't3_green', title: 'green', url: 'https://images.example/green.mp4',
    width: 160, height: 90, thumbnail: 'https://images.example/still.svg' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)], true)
  await page.route('**/green.mp4', route => route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' }))
  await page.addInitScript(() => {
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    // Present the first real frame. Hold later callbacks as if the user
    // paused before another frame was available to remove the poster.
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      return request.call(this, (...args) => {
        if (window.presented) return
        window.presented = true
        callback(...args)
      })
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => window.presented && !document.querySelector('.img-wrap.covering'))
  await page.waitForSelector('.loading-poster')
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('.player video').paused)
  await afterPaint(page)
  await afterPaint(page)
  assert.equal(await page.locator('.loading-poster').count(), 0)
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
})

for (const action of ['Escape', 'Back']) {
  test('[A3 A8] ' + action + ' cancels opening between history and the animated swap', async t => {
    const { page, open, calls } = await fixture(t)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await open()
    await page.waitForSelector('#card-0 .shown')
    // Hold only the DOM swap. At this point history owns a viewer entry
    // but the dialog has not mounted its own keyboard listener yet.
    await page.evaluate(() => {
      document.startViewTransition = update => {
        const finished = new Promise(resolve => { window.swap = resolve }).then(update)
        return { ready: finished, finished }
      }
    })
    await page.locator('#card-0 .img').press('Enter')
    await page.waitForFunction(() => !!window.swap)
    assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky0')
    assert.equal(await page.locator('.overlay').count(), 0)
    if (action === 'Escape') await page.keyboard.press('Escape')
    else await page.goBack()
    await page.evaluate(() => {
      delete document.startViewTransition
      window.swap()
    })
    await page.locator('html.rm-morph').waitFor({ state: 'detached' })
    await afterPaint(page)
    assert.equal(await page.locator('.overlay').count(), 0)
    assert.equal(await page.evaluate(() => !!history.state.rmLightbox), false)
    await page.waitForSelector('#card-0 .img:focus')
    await page.goForward()
    await page.waitForSelector('[data-photo].visible[alt="sky0"]')
    assert.equal(calls.length, 1)
  })
}

function sharedClip(name) {
  return { data: {
    name: 't3_' + name, title: name, width: 160, height: 90,
    url: 'https://www.redgifs.com/watch/shared', thumbnail: 'https://images.example/' + name + '.svg'
  } }
}

const lookup = url => url.pathname.endsWith('/redgifs-poster.json')

test('[A3 A4 A6] shared video lookup keeps each post’s own cover across a round trip', async t => {
  const { page, open } = await fixture(t, () => [sharedClip('first'), sharedClip('second'), ...rows(40)], true)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let requests = 0
  await page.route(lookup, async route => {
    requests++
    await gate.promise
    await route.fulfill({ json: { url: '', video: 'https://media.redgifs.com/shared.mp4' } })
  })
  await page.route('**/shared.mp4', serveTone)
  await open()
  await page.locator('#card-0 .img').tap()
  for (const [key, name] of [[null, 'first'], ['ArrowDown', 'second'], ['ArrowUp', 'first']]) {
    if (key) await page.keyboard.press(key)
    await page.waitForFunction(id => history.state.rmLightbox === id, 't3_' + name)
    await page.waitForSelector('.loading-poster.painted')
    assert.equal(await page.locator('.loading-poster').getAttribute('src'), 'https://images.example/' + name + '.svg')
  }
  gate.resolve()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  assert.equal(requests, 1)
})

test('[A3 A4 A6 A8] a poster-only lookup abandons retries on navigation and close', async t => {
  const { page, open } = await fixture(t, () => [sharedClip('first'), ...rows(40)], true)
  let requests = 0
  await page.route(lookup, route => route.fulfill({
    json: { url: 'https://images.example/cover' + ++requests + '.svg' }
  }))
  await open()
  await page.waitForSelector('#card-0 .shown')
  // Prime the grid cache before selecting the clip. The viewer must retry
  // a cached poster-only result but never retry for a previous visit.
  await page.waitForLoadState('networkidle')
  assert.equal(requests, 1)
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('.loading-poster.painted[src$="cover2.svg"]')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.waitForTimeout(1150)
  assert.equal(requests, 2)
  await page.keyboard.press('ArrowUp')
  await page.waitForSelector('.loading-poster.painted[src$="cover3.svg"]')
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await page.waitForTimeout(1150)
  assert.equal(requests, 3)
  await page.goForward()
  await page.getByText('视频不可用，可能已被删除').waitFor()
  assert.equal(requests, 5)
  await page.getByRole('button', { name: '重新加载', exact: true }).tap()
  await page.waitForSelector('.loading-poster.painted[src$="cover6.svg"]')
  await page.getByText('视频不可用，可能已被删除').waitFor()
  assert.equal(requests, 6)
})

test('[A3 A6] moving playback tools across 720px preserves focus, lock and clean mode', async t => {
  const page = await openViewer(t, true, false)
  const video = page.locator('.player video')
  const original = await video.elementHandle()
  const normal = await video.evaluate(node => node.playbackRate)
  const resize = async (width, hidden = false) => {
    await page.setViewportSize({ width, height: 520 })
    await afterPaint(page)
    const host = width < 720 ? '.playback-tools' : '.top-actions'
    const actions = page.locator(host + ' [aria-label="清屏"]')
    await actions.waitFor({ state: 'attached' })
    assert.equal(await page.locator('.overlay .speed').count(), 1)
    assert.equal(await page.locator('.overlay [aria-label="清屏"]').count(), 1)
    assert.equal(await actions.evaluate(el => {
      const rect = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2))
    }), !hidden)
    assert.ok(await video.evaluate((node, first) => node === first && !node.paused, original))
  }
  await resize(719)
  await page.locator('.more-btn').click()
  await page.waitForSelector('.more-menu [role=menuitem]:focus')
  await resize(720)
  await page.waitForSelector('.more-menu [role=menuitem]:focus')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.more-btn:focus')
  await page.locator('.scrub').focus()
  await resize(719)
  await page.waitForSelector('.scrub:focus')
  await page.keyboard.press('ArrowDown')
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_tone')
  // Native seeking can end before the timeline confirms the requested frame.
  await page.waitForFunction(() => !document.querySelector('.player video').seeking)
  await page.locator('.scrub .preview').waitFor({ state: 'detached' })
  const panel = page.locator('.video-gestures')
  const at = clientY => [{ clientX: 250, clientY, identifier: 0 }]
  await panel.dispatchEvent('touchstart', { touches: at(200) })
  await page.locator('.speed-feedback').waitFor()
  await panel.dispatchEvent('touchmove', { touches: at(300) })
  await panel.dispatchEvent('touchend', { changedTouches: at(300) })
  await page.getByLabel('已锁定 2×').waitFor()
  await resize(720)
  assert.equal(await video.evaluate(node => node.playbackRate), 2)
  await page.getByRole('button', { name: /^解锁倍速/ }).click()
  await page.waitForFunction(rate => document.querySelector('.player video').playbackRate === rate, normal)
  await page.getByRole('button', { name: '清屏' }).click()
  await page.waitForSelector('.overlay.chrome-off')
  await resize(719, true)
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay:not(.chrome-off)')
  await resize(720)
  await page.locator('.close-btn').click()
  await page.waitForSelector('#card-0 .img:focus')
})

for (const control of ['speed', 'sound']) {
  test('[A3 A6] keyboard focus follows the moving playback control: ' + control, async t => {
    const page = await openViewer(t, true, false)
    const target = page.locator(control === 'speed' ? '.overlay .speed select' : '.overlay button[title$="(M)"]')
    await page.setViewportSize({ width: 719, height: 520 })
    await afterPaint(page)
    await target.focus()
    for (const width of [720, 719]) {
      await page.setViewportSize({ width, height: 520 })
      await afterPaint(page)
      assert.ok(await target.evaluate(node => node === document.activeElement))
      await page.keyboard.press(control === 'speed' ? 'ArrowDown' : 'Space')
      await afterPaint(page)
      assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_tone')
      if (control === 'sound') assert.equal(await target.getAttribute('aria-label'), width === 720 ? '静音' : '打开声音')
      assert.ok(await page.locator('.player video').evaluate(node => !node.paused))
    }
    // A different control keeps focus, even with another placement change.
    await page.locator('.more-btn').focus()
    await page.setViewportSize({ width: 720, height: 520 })
    await afterPaint(page)
    assert.equal(await page.locator('.more-btn:focus').count(), 1)
  })
}

for (const [width, simultaneous] of [[719, false], [719, true], [720, false], [720, true]]) {
  test('[A3 A4 A6] playback focus stays with its post when switching ' + (simultaneous ? 'during resize' : 'after resize') + ' to ' + width, async t => {
    const again = { data: { ...toneClip.data, name: 't3_again', title: 'Again' } }
    const { page, open } = await fixture(t, () => [toneClip, again, ...rows(40)])
    await page.route('**/tone.mp4', serveTone)
    await page.setViewportSize({ width: width === 720 ? 719 : 720, height: 520 })
    await open()
    await page.locator('#card-0 .img').click()
    await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
    await page.getByRole('button', { name: '打开声音' }).focus()
    if (simultaneous) {
      await page.evaluate(width => {
        Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
        dispatchEvent(new Event('resize'))
        document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
      }, width)
    } else {
      await page.setViewportSize({ width, height: 520 })
      const host = width === 720 ? '.top-actions' : '.playback-tools'
      await page.waitForSelector(host + ' [data-playback-action=sound]:focus')
      await page.keyboard.press('ArrowDown')
    }
    await page.waitForFunction(() => history.state.rmLightbox === 't3_again' &&
      document.querySelector('.player video')?.currentTime > 0.1)
    await afterPaint(page)
    assert.equal(await page.locator('[data-playback-action]:focus').count(), 0)
    assert.equal(await page.locator('.playback-tools button:focus').count(), 0)
    await page.keyboard.press('Space')
    await page.waitForFunction(() => document.querySelector('.player video').paused)
    assert.equal(await page.getByRole('button', { name: '打开声音' }).count(), 1)
  })
}

test('[A3 A4 A5 A6] a held Space on a zoom button cannot repeat into the next video', async t => {
  const { page, open } = await fixture(t, () => [...rows(1), toneClip, ...rows(40, 'end')])
  await page.route('**/tone.mp4', serveTone)
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).focus()
  await page.keyboard.down('Space')
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  await page.keyboard.down('Space') // Auto-repeat while the original key is still down.
  await page.keyboard.up('Space')
  const video = page.locator('.player video')
  assert.equal(await video.evaluate(v => v.paused), false)
  await page.keyboard.press('Space')
  assert.equal(await video.evaluate(v => v.paused), true)
})

async function openTonePair(t, reducedMotion, touch) {
  const next = { data: { ...toneClip.data, name: 't3_next', title: 'Next' } }
  const { page, open, calls } = await fixture(t, () => [toneClip, next, ...rows(40)], touch)
  await page.route('**/tone.mp4', serveTone)
  if (touch) await page.setViewportSize(phone)
  await page.emulateMedia({ reducedMotion })
  await open()
  await page.locator('#card-0 .img')[touch ? 'tap' : 'click']()
  const playing = id => page.waitForFunction(id => {
    const video = document.querySelector('.player video')
    return history.state.rmLightbox === id && !document.querySelector('.img-wrap.moving') &&
      video && !video.paused && video.currentTime > 0.1
  }, id)
  await playing('t3_tone')
  const video = page.locator('.player video')
  const rate = await video.evaluate(v => v.playbackRate)
  const switchPost = async key => {
    await page.keyboard.press(key)
    await playing(key === 'ArrowDown' ? 't3_next' : 't3_tone')
  }
  return { page, calls, video, rate, switchPost }
}

for (const reducedMotion of ['no-preference', 'reduce']) {
  for (const action of ['one way', 'round trip', 'unbound touch', 'boost', 'keyboard only']) {
    test('[A3 A4 A6] video surface press stays with the selected post: ' + action + ' ' + reducedMotion, async t => {
      const touch = action === 'unbound touch'
      const { page, calls, video, rate, switchPost } = await openTonePair(t, reducedMotion, touch)
      const panel = page.locator('.video-gestures')
      const { width, height } = page.viewportSize()
      const x = width / 2, y = height / 2
      const hit = () => panel.evaluate((el, [x, y]) => document.elementFromPoint(x, y) === el, [x, y])
      const at = [{ clientX: x, clientY: y, identifier: 0 }]
      const length = await page.evaluate(() => {
        window.replacements = []
        const replace = history.replaceState.bind(history)
        history.replaceState = (state, ...rest) => {
          if (state?.rmLightbox) window.replacements.push(state.rmLightbox)
          return replace(state, ...rest)
        }
        return history.length
      })
      if (touch) {
        // Playback failure detaches the source while the same surface still receives touches.
        await video.dispatchEvent('error')
        await page.getByRole('button', { name: '重新加载', exact: true }).waitFor()
      }
      assert.ok(await hit())
      if (touch) await panel.dispatchEvent('touchstart', { touches: at })
      else if (action !== 'keyboard only') {
        await page.mouse.move(x, y)
        await page.mouse.down()
        if (action === 'boost') {
          await page.getByLabel('2× 下滑锁定').waitFor()
          assert.equal(await video.evaluate(v => v.playbackRate), 2)
        }
      }
      await switchPost('ArrowDown')
      if (action === 'round trip') await switchPost('ArrowUp')
      assert.ok(await hit())
      if (action === 'boost') {
        // Keep the original press down through the first second of the new clip.
        await page.waitForFunction(() => document.querySelector('.player video')?.currentTime >= 1)
      }
      await video.evaluate(v => {
        window.playbackChanges = []
        for (const type of ['play', 'pause']) v.addEventListener(type, () => window.playbackChanges.push(type))
      })
      if (touch) await panel.dispatchEvent('touchend', { changedTouches: at })
      else if (action !== 'keyboard only') await page.mouse.up()
      const state = () => video.evaluate(v => ({
        paused: v.paused, muted: v.muted, rate: v.playbackRate,
        intent: document.querySelector('button[aria-label="播放"], button[aria-label="暂停"]')?.getAttribute('aria-label')
      }))
      const released = await state()
      // Exercise both continued playback and a new press immediately after the round trip.
      if (action === 'one way' && !released.paused) {
        const start = await video.evaluate(v => v.currentTime)
        await page.waitForFunction(start => document.querySelector('.player video').currentTime > start, start)
      }
      if (touch) await page.touchscreen.tap(x, y)
      else await page.mouse.click(x, y)
      await afterPaint(page)
      const fresh = await state()
      assert.deepEqual({ released, fresh }, {
        released: { paused: false, muted: true, rate, intent: '暂停' },
        fresh: { paused: true, muted: true, rate, intent: '播放' }
      })
      assert.deepEqual(await page.evaluate(() => window.playbackChanges), ['pause'])
      assert.deepEqual(await page.evaluate(() => window.replacements),
        action === 'round trip' ? ['t3_next', 't3_tone'] : ['t3_next'])
      assert.equal(await page.evaluate(() => history.length), length)
      assert.equal(await page.evaluate(() => history.state.rmLightbox), action === 'round trip' ? 't3_tone' : 't3_next')
      assert.equal(calls.length, 1)
    })
  }
}

test('[A3 A4 A6] switching before a lock is released discards only the uncommitted boost', async t => {
  const { page, video, rate, switchPost } = await openTonePair(t, 'reduce', true)
  const panel = page.locator('.video-gestures')
  const at = y => [{ clientX: 195, clientY: y, identifier: 0 }]
  const prepareLock = async () => {
    await panel.dispatchEvent('touchstart', { touches: at(370) })
    await page.getByLabel('2× 下滑锁定').waitFor()
    assert.equal(await video.evaluate(v => v.playbackRate), 2)
    await panel.dispatchEvent('touchmove', { touches: at(450) })
    await page.getByLabel('2× 松手锁定').waitFor()
  }
  const unlocked = async () => {
    await page.locator('.speed-feedback').waitFor({ state: 'detached' })
    assert.equal(await page.locator('.speed.locked').count(), 0)
    assert.ok(await video.evaluate((v, rate) => !v.paused && v.muted && v.playbackRate === rate, rate))
  }
  await prepareLock()
  await switchPost('ArrowDown')
  await panel.dispatchEvent('touchend', { changedTouches: at(450) })
  await unlocked()
  await prepareLock()
  await panel.dispatchEvent('touchcancel', { changedTouches: at(450) })
  await unlocked()
  await prepareLock()
  await panel.dispatchEvent('touchend', { changedTouches: at(450) })
  await page.getByLabel('已锁定 2×').waitFor()
  await switchPost('ArrowUp')
  await page.getByRole('button', { name: /^解锁倍速/ }).waitFor()
  assert.ok(await video.evaluate(v => !v.paused && v.muted && v.playbackRate === 2))
})

test('[A3 A4 A6] releasing a held sound button after a switch never unmutes the next post', async t => {
  const next = { data: { ...toneClip.data, name: 't3_next', title: 'Next' } }
  const { page, open } = await fixture(t, () => [toneClip, next, ...rows(40)])
  await page.route('**/tone.mp4', serveTone)
  await open()
  await page.locator('#card-0 .img').click()
  const sound = page.getByRole('button', { name: '打开声音' })
  await sound.focus()
  await page.keyboard.down('Space')
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => history.state.rmLightbox === 't3_next' && document.querySelector('.player video')?.currentTime > 0.1)
  await page.keyboard.up('Space')
  await afterPaint(page)
  assert.equal(await sound.count(), 1)
  assert.ok(await page.locator('.player video').evaluate(node => node.muted && !node.paused))
})

for (const action of ['cancel', 'space', 'other card', 'slide off', 'escape', 'press cancelled', 'search', 'space search']) {
  test('[A2 A3 A8] viewer import finishes during a press: ' + action, async t => {
    const { page, open, calls } = await fixture(t, () => rows(80))
    const release = await deferChunk(t, page, viewerChunk)
    await open()
    await page.locator('#card-0 .img').click()
    const cancel = page.getByRole('button', { name: '取消打开' })
    await cancel.waitFor()
    const length = await page.evaluate(() => history.length)
    const search = action.endsWith('search')
    const target = search ? page.getByRole('button', { name: '在版块内搜索' })
      : action === 'other card' ? page.locator('#card-1 .img') : cancel
    if (action.startsWith('space')) {
      await target.focus()
      await page.keyboard.down('Space')
    } else if (action === 'press cancelled') {
      await target.dispatchEvent('pointerdown', { pointerId: 12, isPrimary: true, button: 0 })
    } else {
      const rect = await target.boundingBox()
      await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2)
      await page.mouse.down()
    }
    await release()
    assert.equal(await page.locator('.overlay').count(), 0)
    assert.equal(await page.evaluate(() => history.length), length)
    if (action.startsWith('space')) await page.keyboard.up('Space')
    else if (action === 'press cancelled') {
      await target.dispatchEvent('pointercancel', { pointerId: 12, isPrimary: true })
    } else {
      if (action === 'slide off') await page.mouse.move(1, 1)
      if (action === 'escape') await page.keyboard.press('Escape')
      await page.mouse.up()
    }
    await page.locator('.masonry[aria-busy=true]').waitFor({ state: 'detached' })
    await afterPaint(page)
    if (search || ['cancel', 'space', 'escape'].includes(action)) {
      if (search) await page.waitForSelector('#searchbar:focus')
      assert.equal(await page.locator('.overlay').count(), 0)
      assert.equal(await page.evaluate(() => history.length), length)
    } else {
      const id = action === 'other card' ? 'sky1' : 'sky0'
      await page.waitForSelector('[data-photo].visible[alt="' + id + '"]')
      assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_' + id)
      assert.equal(await page.evaluate(() => history.length), length + 1)
    }
    assert.equal(calls.length, 1)
  })
}

test('[A2 A3] a late touch click still cancels after the viewer becomes ready', async t => {
  const { page, open } = await fixture(t, undefined, true)
  const release = await deferChunk(t, page, viewerChunk)
  await open()
  await page.locator('#card-0 .img').tap()
  const button = page.locator('.opening button')
  const finger = [{ clientX: 502, clientY: 320, identifier: 4 }]
  const pointer = { pointerType: 'touch', isPrimary: true, button: 0, pointerId: 4 }
  await button.dispatchEvent('pointerdown', pointer)
  await button.dispatchEvent('touchstart', { touches: finger })
  await release()
  await button.dispatchEvent('pointerup', pointer)
  await button.dispatchEvent('touchend', { changedTouches: finger })
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  await button.dispatchEvent('click', { detail: 1 })
  await afterPaint(page)
  assert.equal(await page.locator('.opening, .overlay').count(), 0)
  assert.equal(await page.evaluate(() => !!history.state.rmLightbox), false)
})

test('[A2 A3 A8] PageDown keeps control when the module arrives before the card leaves the viewport', async t => {
  const { page, open, calls } = await fixture(t, () => rows(180), true)
  await page.setViewportSize(phone)
  const { finish } = await delayChunk(t, page)
  await open()
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('.opening')
  const length = await page.evaluate(() => history.length)
  const loaded = page.waitForResponse(viewerChunk)
  await page.exposeFunction('releaseViewer', finish)
  await page.evaluate(() => addEventListener('keydown', () => window.releaseViewer(), { once: true }))
  await page.keyboard.press('PageDown')
  await (await loaded).finished()
  await page.locator('.masonry[aria-busy=true]').waitFor({ state: 'detached' })
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  await page.waitForFunction(() => scrollY > 500)
  assert.equal(await page.evaluate(() => history.length), length)
  assert.equal(calls.length, 1)
})

test('[A2 A3] a new press owns the grid past a previous touch click deadline', async t => {
  const { page, open } = await fixture(t)
  const release = await deferChunk(t, page, viewerChunk)
  await open()
  await page.locator('#card-0 .img').click()
  const cancel = page.locator('.opening button')
  const finger = [{ clientX: 300, clientY: 330, identifier: 5 }]
  await cancel.dispatchEvent('touchstart', { touches: finger })
  await release()
  await cancel.dispatchEvent('touchend', { changedTouches: finger })
  const box = await cancel.boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.waitForTimeout(450)
  assert.equal(await page.locator('.opening').count(), 1)
  await page.mouse.up()
  await page.locator('.opening').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
})

test('[A2 A3] a held middle button keeps scroll intent past the idle interval', async t => {
  const { page, open } = await fixture(t, () => rows(180))
  const release = await deferChunk(t, page, viewerChunk)
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('.opening')
  await page.mouse.down({ button: 'middle' })
  await page.waitForTimeout(420)
  // Simulate the movement from autoscroll on platforms without that mode.
  await page.evaluate(() => scrollBy(0, 1800))
  await afterPaint(page)
  await page.mouse.up({ button: 'middle' })
  await release()
  await page.locator('.opening').waitFor({ state: 'detached' })
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => !!history.state.rmLightbox), false)
  assert.ok(await page.evaluate(() => scrollY > 1500))
})

test('[A3 A4 A8] tapping the photo picker backdrop above Back does not also close the viewer', async t => {
  const { page, open, calls } = await fixture(t, () => rows(50), true)
  await page.setViewportSize(phone)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  const back = await page.locator('.overlay .close-btn').boundingBox()
  const trigger = page.getByRole('button', { name: /本次回看/ })
  const picker = page.getByRole('dialog', { name: '本次回看' })
  await trigger.tap()
  await picker.waitFor()
  await page.touchscreen.tap(back.x + back.width / 2, back.y + back.height / 2)
  await picker.waitFor({ state: 'detached' })
  await afterPaint(page)
  assert.equal(await page.locator('.overlay:not([inert]) [data-photo].visible').count(), 1)
  assert.equal(await page.evaluate(() => history.state?.rmLightbox), 't3_sky0')
  assert.ok(await trigger.evaluate(node => document.activeElement === node))
  await trigger.press('Enter')
  await picker.waitFor()
  await page.keyboard.press('Escape')
  await picker.waitFor({ state: 'detached' })
  assert.ok(await trigger.evaluate(node => document.activeElement === node))
  assert.equal(calls.length, 1)
})

test('[A4 A8] album picker centres the current image and releases offscreen drawings', async t => {
  const ids = Array.from({ length: 80 }, (_, i) => 'moon' + i)
  const gallery = { data: {
    name: 't3_moon', title: 'Moon phases', url: 'https://www.reddit.com/gallery/moon',
    is_gallery: true, gallery_data: { items: ids.map(media_id => ({ media_id })) },
    media_metadata: Object.fromEntries(ids.map(id => [id, {
      status: 'valid', e: 'Image', m: 'image/png', s: { u: 'https://i.redd.it/' + id + '.png', x: 20, y: 1 }
    }]))
  } }
  const { page, open, calls } = await fixture(t, () => [gallery, ...rows(50)], true)
  await page.setViewportSize(phone)
  const { png } = await import('../support/png.mjs')
  const requested = []
  await page.route('https://i.redd.it/*.png', route => {
    const id = new URL(route.request().url()).pathname.slice(1, -4)
    requested.push(id)
    const pixels = Buffer.alloc(1 + 20 * 3)
    for (let i = 0; i < 20; i++) pixels[1 + i * 3] = ids.indexOf(id) + 1
    return route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' },
      body: png(20, 1, 2, pixels) })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  const trigger = page.getByRole('button', { name: /图集速览/ })
  const sheet = page.getByRole('dialog', { name: '图集速览' })
  const at = number => sheet.getByRole('button', { name: '第 ' + number + ' 张', exact: true })
  await trigger.tap()
  await at(6).locator('canvas.ready').waitFor()
  assert.equal(requested.includes('moon79'), false)
  assert.equal(await at(6).locator('canvas').evaluate(c => c.getContext('2d').getImageData(0, 0, 1, 1).data[0]), 6)
  await at(1).press('End')
  await at(80).locator('canvas.ready').waitFor()
  assert.equal(await at(1).locator('canvas').evaluate(c => c.width), 0)
  assert.ok(await at(80).evaluate(node => document.activeElement === node))
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_moon_moon0')
  await at(80).press('Enter')
  await page.getByText('图集 80/80').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await trigger.tap()
  await at(80).locator('canvas.ready').waitFor()
  assert.equal(await at(80).getAttribute('aria-current'), 'true')
  assert.ok(await at(80).evaluate(node => {
    const box = node.getBoundingClientRect()
    return box.top >= 0 && box.bottom <= innerHeight && node.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2))
  }))
  assert.equal(requested.filter(id => id === 'moon79').length, 1)
  assert.equal(calls.length, 1)
})
