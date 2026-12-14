import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, fixture, rows } from './fixture.mjs'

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
  await page.keyboard.press('ArrowDown')
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls[3].searchParams.get('after'), 't3_sky0')
  await page.keyboard.press('ArrowDown')
  await page.getByText('已经是最后一个帖子').waitFor()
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
  await page.keyboard.press('ArrowDown')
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
    assert.equal(await page.locator('.blur-bg').count(), 0)
    assert.deepEqual(await page.locator('.overlay [data-photo]').evaluate(el => {
      const style = getComputedStyle(el)
      return { animation: style.animationName, duration: style.transitionDuration, opacity: style.opacity }
    }), { animation: 'none', duration: '0s', opacity: '1' })
    await checkPixels(page, [{ x: width / 2, y: 422, rgb: colors[1] }])
    await page.getByText('图集 2/2').waitFor()
    assert.equal(await page.locator('.dots .dot').count(), 2)
    assert.ok(await page.locator('.dots .dot').nth(1).evaluate(el => el.classList.contains('current')))
    assert.ok(await page.evaluate(() => {
      const title = document.querySelector('.overlay .title').getBoundingClientRect()
      const dots = document.querySelector('.overlay .dots').getBoundingClientRect()
      return dots.bottom <= title.top + 1
    }))
    await page.keyboard.press('ArrowLeft')
    await page.getByText('图集 1/2').waitFor()
    assert.ok(await page.locator('.dots .dot').nth(0).evaluate(el => el.classList.contains('current')))
    await page.evaluate(() => {
      const samples = []
      const read = () => {
        const node = document.querySelector('.overlay [data-photo]')
        samples.push(node ? getComputedStyle(node).opacity : 'missing')
      }
      read()
      const observer = new MutationObserver(read)
      observer.observe(document.querySelector('.overlay'), { subtree: true, attributes: true, childList: true })
      window.flashSamples = { samples, stop() { observer.disconnect() } }
    })
    await page.keyboard.press('ArrowRight')
    await page.getByText('图集 2/2').waitFor()
    const samples = await page.evaluate(() => {
      window.flashSamples.stop()
      return window.flashSamples.samples
    })
    assert.ok(!samples.includes('0') && !samples.includes('missing'), samples.join(','))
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
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 0)
  assert.notEqual(await page.evaluate(() => document.documentElement.style.overflowAnchor), 'none')
  await jump.click()
  await page.waitForFunction(() => scrollY > 0 && scrollY + innerHeight === document.documentElement.scrollHeight)
  assert.deepEqual(calls.map(url => url.pathname), ['/r/space/best.json', '/r/space/new.json'])
})

test('virtual grid measures once per frame for bursts of scrolling and image loads', async t => {
  const { page, open, calls } = await fixture(t)
  await open()
  await page.waitForSelector('#card-8 .shown')
  const counts = await page.locator('.masonry').evaluate(async grid => {
    const frame = () => new Promise(resolve => void requestAnimationFrame(resolve))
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

test('swiping through clips keeps sound and speed, including after a rejected autoplay', async t => {
  const clips = rows(5).map(({ data }) => ({ data: { ...data, url: data.url.replace('.svg', '.mp4') } }))
  const { page, open } = await fixture(t, () => [...clips, ...rows(60, 'moon')], true)
  await page.setViewportSize({ width: 360, height: 640 })
  await page.route('**/*.mp4', () => {})
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = async function () {
      if (!this.muted && this.src.endsWith('sky1.mp4')) throw new DOMException('blocked', 'NotAllowedError')
      if (this.src.endsWith('sky2.mp4')) await new Promise((_, reject) => {
        window.rejectOld = () => reject(new DOMException('late', 'NotAllowedError'))
      })
      this.dispatchEvent(new Event('play'))
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const video = page.locator('video')
  await video.waitFor()
  assert.equal(await page.locator('.blur-bg').count(), 0)
  await video.evaluate(el => { window.firstVideo = el })
  await page.getByRole('button', { name: '打开声音' }).tap()
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  const check = async (index, muted) => {
    await page.waitForFunction(({ index, muted }) => {
      const el = document.querySelector('video')
      return el.src.endsWith('sky' + index + '.mp4') && el.muted === muted
    }, { index, muted })
    assert.deepEqual(await video.evaluate(el =>
      [el === window.firstVideo, el.playbackRate, localStorage.getItem('redditMatrix:sound')]), [true, 1.5, '1'])
    await page.getByRole('button', { name: muted ? '打开声音' : '静音' }).waitFor()
  }
  const swipe = async (forward = true) => {
    const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    await video.dispatchEvent('touchstart', { touches: point(forward ? 520 : 80) })
    await video.dispatchEvent('touchmove', { touches: point(forward ? 80 : 520) })
    await video.dispatchEvent('touchend', { changedTouches: point(forward ? 80 : 520) })
  }
  await check(0, false)
  await swipe()
  await check(1, true)
  await swipe()
  await check(2, false)
  await swipe()
  await page.evaluate(() => window.rejectOld())
  await check(3, false)
  await swipe()
  await check(4, false)
  await swipe(false)
  await check(3, false)

  await page.mouse.move(180, 320)
  await page.mouse.down()
  await page.waitForFunction(() => document.querySelector('video').playbackRate === 2)
  await page.mouse.up()
  await check(3, false)
  await page.getByRole('button', { name: '暂停' }).waitFor()
  await page.getByRole('button', { name: '静音' }).tap()
  await swipe()
  assert.deepEqual(await video.evaluate(el => [el.muted, localStorage.getItem('redditMatrix:sound')]), [true, '0'])
})

test('touch media suppresses native selection while the desktop context menu remains available', async t => {
  for (const touch of [true, false]) {
    const { page, open } = await fixture(t, undefined, touch)
    await open()
    await page.waitForSelector('#card-0 .shown')
    async function check(selector) {
      const result = await page.locator(selector).evaluate(node => {
        const events = ['selectstart', 'contextmenu', 'dragstart']
        return events.map(type => node.dispatchEvent(new Event(type, { bubbles: true, cancelable: true })))
      })
      assert.deepEqual(result, [!touch, !touch, !touch])
      if (touch) assert.equal(await page.locator(selector).evaluate(node => getComputedStyle(node).userSelect || getComputedStyle(node).webkitUserSelect), 'none')
    }
    await check('#card-0 .shown')
    await check('#card-0 .caption span')
    await page.locator('#card-0 .img')[touch ? 'tap' : 'click']()
    await page.waitForSelector('[data-photo].visible')
    await check('[data-photo]')
    await check('.overlay .caption .title')
    if (!touch) {
      await page.keyboard.press('ArrowDown')
      await page.waitForSelector('[data-photo][alt="sky1"]')
    }
  }
})

test('clean mode hides all video tools without changing playback or the frame', async t => {
  const clips = rows(2).map(({ data }) => ({ data: { ...data, width: 1920, height: 1080, url: data.url.replace('.svg', '.mp4') } }))
  const { page, open } = await fixture(t, () => [...clips, ...rows(60, 'moon')], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.mp4', () => {})
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = async function () { this.dispatchEvent(new Event('play')) }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const clean = page.getByRole('button', { name: '清屏' })
  const video = page.locator('video')
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  const box = await video.boundingBox()
  const button = await clean.boundingBox()
  assert.ok(button.width >= 44 && button.height >= 44)
  assert.ok((await clean.locator('svg').boundingBox()).width <= 20)
  const checkHidden = async () => {
    await page.waitForSelector('.overlay .dock[inert]')
    for (const selector of ['.overlay .dock', '.top-actions', '.close-btn']) {
      assert.equal(await page.locator(selector).evaluate(node => getComputedStyle(node).opacity), '0')
    }
    assert.deepEqual(await video.boundingBox(), box)
    assert.deepEqual(await video.evaluate(el => [el.playbackRate, el.controls, !!document.fullscreenElement]), [1.5, false, false])
  }
  await clean.tap()
  await checkHidden()
  await page.touchscreen.tap(button.x + 22, button.y + 22)
  await clean.waitFor()
  await page.keyboard.press('f')
  await checkHidden()
  await page.touchscreen.tap(195, 422)
  await clean.waitFor()
  await page.keyboard.press('f')
  await checkHidden()
  await page.keyboard.press('Escape')
  await clean.waitFor()
  await clean.tap()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('video[src$="sky1.mp4"]')
  await clean.waitFor()
})

test('touch holds work beyond a landscape clip and a locked speed survives navigation', async t => {
  const clips = rows(3).map(({ data }) => ({ data: { ...data, width: 1920, height: 1080, url: data.url.replace('.svg', '.mp4') } }))
  const { page, open } = await fixture(t, () => [clips[0], clips[1], ...rows(1, 'photo'), clips[2], ...rows(60, 'moon')], true)
  await page.setViewportSize({ width: 360, height: 640 })
  await page.route('**/*.mp4', () => {})
  await page.addInitScript(() => {
    HTMLMediaElement.prototype.play = async function () { this.dispatchEvent(new Event('play')) }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const panel = page.locator('.video-gestures')
  const speed = page.getByLabel('播放速度')
  await speed.selectOption({ label: '1.5×' })
  const rate = () => page.locator('video').evaluate(el => el.playbackRate)
  const point = (clientY, clientX = 180) => [{ clientX, clientY, identifier: 0 }]
  const move = y => panel.dispatchEvent('touchmove', { touches: point(y) })
  const release = y => panel.dispatchEvent('touchend', { changedTouches: point(y) })
  const unlock = page.getByRole('button', { name: '解锁倍速，恢复 1.5×' })
  const badge = page.locator('.speed-feedback [role="status"]')
  const ring = badge.locator('circle')
  const centered = async width => {
    const bounds = await badge.boundingBox()
    assert.equal(bounds.width, width)
    assert.equal(bounds.height, 40)
    assert.equal(bounds.x + bounds.width / 2, 180)
    assert.ok(bounds.y + bounds.height < 70)
  }
  const hold = async y => {
    assert.equal(await page.evaluate(y => document.elementFromPoint(180, y).classList.contains('video-gestures'), y), true)
    await panel.dispatchEvent('touchstart', { touches: point(y) })
    await move(y + 12)
    await badge.waitFor()
    assert.equal(await rate(), 2)
    assert.equal(await badge.getAttribute('aria-label'), '2× 下滑锁定')
    await centered(40)
    assert.equal(await ring.getAttribute('stroke-dashoffset'), '100')
    assert.equal(await speed.inputValue(), '2')
    await move(y + 32)
    const offset = Number(await ring.getAttribute('stroke-dashoffset'))
    assert.ok(offset > 0 && offset < 100)
    await move(y + 80)
    await page.getByLabel('2× 松手锁定').waitFor()
    assert.equal(await ring.getAttribute('stroke-dashoffset'), '0')
    await centered(40)
  }
  assert.equal(await page.locator('.nav-btn:visible').count(), 0)
  const videoBox = await page.locator('video').boundingBox()
  assert.ok(videoBox.y > 110 && videoBox.y + videoBox.height < 470)
  assert.equal(await panel.evaluate(node => node.dispatchEvent(new Event('contextmenu', { cancelable: true }))), false)
  await hold(110)
  await move(120)
  await release(120)
  assert.equal(await rate(), 1.5)
  await hold(470)
  await panel.dispatchEvent('touchcancel')
  assert.equal(await rate(), 1.5)
  await hold(300)
  await release(380)
  await unlock.waitFor()
  await page.getByLabel('已锁定 2×').waitFor()
  await centered(76)
  assert.equal(await badge.locator('.lock').evaluate(el => getComputedStyle(el).opacity), '1')
  await badge.waitFor({ state: 'detached', timeout: 2000 })
  assert.equal(await rate(), 2)
  assert.equal(await page.locator('.dock .locked').innerText(), '2x')
  await unlock.tap()
  assert.equal(await rate(), 1.5)
  await hold(110)
  await release(190)
  const swipe = async (forward = true) => {
    const target = page.locator('.video-gestures, [data-photo]')
    await target.dispatchEvent('touchstart', { touches: point(forward ? 520 : 80) })
    await target.dispatchEvent('touchmove', { touches: point(forward ? 80 : 520) })
    await target.dispatchEvent('touchend', { changedTouches: point(forward ? 80 : 520) })
  }
  for (const index of [1, 0, 1]) {
    await swipe(index === 1)
    await page.waitForSelector('video[src$="sky' + index + '.mp4"]')
    await badge.waitFor({ state: 'detached' })
    assert.equal(await rate(), 2)
    assert.equal(await page.locator('.nav-btn:visible').count(), 0)
  }
  await swipe()
  await page.waitForSelector('[data-photo].visible')
  await swipe()
  await page.waitForSelector('video[src$="sky2.mp4"]')
  assert.equal(await rate(), 2)
  // Long-pressing the lock always restores 1×, even after starting at 1.5×.
  await panel.dispatchEvent('touchstart', { touches: point(300) })
  await page.getByLabel('已恢复 1×').waitFor()
  assert.equal(await rate(), 1)
  await move(390)
  await release(390)
  assert.equal(await rate(), 1)
  assert.equal(await speed.inputValue(), '1')
  assert.equal(await unlock.count(), 0)
  await page.getByRole('button', { name: '暂停' }).waitFor()
  await speed.selectOption({ label: '1.25×' })
  assert.equal(await rate(), 1.25)
  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.locator('#card-0 .img').tap()
  await panel.waitFor()
  assert.equal(await rate(), 1)
  assert.equal(await page.locator('.nav-btn:visible').count(), 0)
})

test('both edge jumps skip intervening media and release images and video posters', async t => {
  const posts = rows(2000)
  for (let i = 1; i < posts.length; i += 2) {
    const { data } = posts[i]
    data.thumbnail = data.url
    data.url = data.url.replace('.svg', '.mp4')
  }
  const { page, calls, open } = await fixture(t, () => posts, true)
  const requested = []
  page.on('request', request => {
    const match = request.url().match(/sky(\d+)\.(svg|mp4)/)
    if (match) requested.push([Number(match[1]), match[2]])
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open()
  const dock = page.locator('.scroll-btn')
  await page.waitForSelector('#card-1 img.shown')
  for (const down of [true, false, true, false]) {
    const old = down ? [0, 1] : [1998, 1999]
    const next = down ? [1998, 1999] : [0, 1]
    await page.evaluate(ids => {
      window.departing = ids.map(i => document.querySelector('#card-' + i + ' img'))
    }, old)
    await dock.tap()
    await page.waitForFunction(bottom => bottom
      ? scrollY > 0 && scrollY + innerHeight === document.documentElement.scrollHeight
      : scrollY === 0, down)
    await page.waitForFunction(ids => ids.every(i => document.querySelector('#card-' + i + ' img.shown')), next)
    await afterPaint(page)
    assert.equal(await dock.getAttribute('aria-label'), down ? '回到顶部' : '跳到已加载内容底部')
    assert.ok(await page.evaluate(() => window.departing.every(el => !el.isConnected && !el.getAttribute('src'))))
    assert.ok(await page.locator('.masonry > div').count() < 40)
    assert.equal(await page.locator('video, iframe').count(), 0)
    assert.equal(calls.length, 1)
  }
  assert.ok(requested.some(([i]) => i === 1999))
  assert.ok(requested.every(([i, ext]) => (i < 40 || i > 1960) && ext === 'svg'))
})

test('a pending page never moves the reader past the local bottom they chose', async t => {
  const next = Promise.withResolvers()
  t.after(() => next.resolve([]))
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(18) : next.promise)
  await open()
  await page.waitForSelector('.foot .rm-spinner')
  await page.locator('.scroll-btn').click()
  await page.waitForFunction(() => scrollY > 0 && scrollY + innerHeight === document.documentElement.scrollHeight)
  const y = await page.evaluate(() => scrollY)
  next.resolve(rows(80, 'stars'))
  await page.locator('.foot .rm-spinner').waitFor({ state: 'detached' })
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), y)
  await page.locator('.scroll-btn[title="跳到已加载内容底部"]').click()
  await page.waitForFunction(start => scrollY > start && scrollY + innerHeight === document.documentElement.scrollHeight, y)
  assert.equal(calls.length, 2)
})

test('a clip with no listed size stays hidden until the file reports its size', async t => {
  const clip = { data: { name: 't3_clip', title: 'clip', url: 'https://images.example/clip.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(4)])
  await page.route('**/clip.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').click()
  const video = page.locator('video')
  await video.waitFor({ state: 'attached' })
  assert.equal(await video.evaluate(el => el.classList.contains('sized')), false)
  assert.equal(await video.evaluate(el => getComputedStyle(el).visibility), 'hidden')
  await video.evaluate(el => {
    Object.defineProperty(el, 'videoWidth', { configurable: true, get: () => 1080 })
    Object.defineProperty(el, 'videoHeight', { configurable: true, get: () => 1920 })
    el.dispatchEvent(new Event('loadedmetadata'))
  })
  await page.waitForSelector('video.sized')
  assert.deepEqual(await video.evaluate(el => [el.clientWidth, el.clientHeight]), [365, 650])
})

test('closing a video before an edge jump releases its media and old grid window', async t => {
  const posts = rows(600)
  posts[0].data.thumbnail = posts[0].data.url
  posts[0].data.url = 'https://images.example/clip.mp4'
  const { page, calls, open } = await fixture(t, () => posts)
  await page.route('**/clip.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').click()
  await page.locator('video').evaluate(el => { window.clip = el })
  await page.locator('.close-btn').click()
  await page.locator('.overlay').waitFor({ state: 'detached' })
  await page.locator('.scroll-btn').click()
  await page.waitForSelector('#card-599 img.shown')
  await page.waitForSelector('#card-0', { state: 'detached' })
  assert.ok(await page.evaluate(() => !window.clip.isConnected && window.clip.paused &&
    !window.clip.hasAttribute('src') && !window.clip.hasAttribute('poster')))
  assert.equal(calls.length, 1)
})
