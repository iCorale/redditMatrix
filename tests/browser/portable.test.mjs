import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, fixture, homeInput, homeUrl, rows } from './fixture.mjs'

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

function colorsAlbum() {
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
  return album
}

for (const width of [390, 900]) {
  test('expanded gallery paints originals in the grid and viewer at ' + width + 'px', async t => {
    const album = colorsAlbum()
    const ids = Object.keys(album.data.media_metadata)
    const { page, open } = await fixture(t, () => [album, ...rows(40)], width === 390)
    await page.addInitScript(() => localStorage.setItem('redditMatrix:gallery-mode', 'expanded'))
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

async function albumFixture(t, touch = false, listing = () => [colorsAlbum(), ...rows(40)]) {
  const result = await fixture(t, listing, touch)
  const { page } = result
  const requested = []
  await page.route('https://i.redd.it/*.png', route => {
    const color = new URL(route.request().url()).pathname.slice(1, -4)
    requested.push(color)
    return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900">' +
        '<rect width="1200" height="900" fill="' + color + '"/></svg>'
    })
  })
  return { ...result, requested }
}

async function dragViewer(page, ...points) {
  const layer = page.locator('.overlay')
  const finger = ([clientX, clientY]) => [{ clientX, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: finger(points[0]) })
  for (const point of points.slice(1)) await layer.dispatchEvent('touchmove', { touches: finger(point) })
  await layer.dispatchEvent('touchend', { changedTouches: finger(points.at(-1)) })
}

for (const cancel of [false, true]) {
  test('one-thumb zoom ' + (cancel ? 'releases the next swipe after cancellation' : 'stays on the same post on release'), async t => {
    const { page, open, calls } = await fixture(t, () => rows(60), true)
    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    await page.locator('#card-0 .img').tap()
    const photo = page.locator('[data-photo].visible')
    await photo.waitFor()
    const layer = page.locator('.overlay')
    const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    // Tap once, then hold the second tap. The first move starts the gesture.
    await dragViewer(page, [180, 400])
    await layer.dispatchEvent('touchstart', { touches: point(400) })
    await layer.dispatchEvent('touchmove', { touches: point(425) })
    await layer.dispatchEvent('touchmove', { touches: point(600) })
    assert.match(await photo.evaluate(el => el.style.transform), /scale/)
    if (cancel) {
      await layer.dispatchEvent('touchcancel')
      await afterPaint(page)
      assert.equal(await photo.evaluate(el => el.style.transform), '')
      await dragViewer(page, [180, 620], [180, 160])
      await page.waitForSelector('[data-photo][alt="sky1"].visible')
    } else {
      await layer.dispatchEvent('touchend', { changedTouches: point(600) })
      await page.waitForSelector('.img-wrap.zoomed')
      assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky0')
    }
    assert.equal(calls.length, 1)
  })
}

test('touch journey keeps the home filter, gallery position and feed across Back and Forward', async t => {
  const { page, calls } = await albumFixture(t, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(homeUrl())
  const input = page.locator(homeInput)
  await input.fill('space')
  await page.locator('.go').tap()
  const cover = page.locator('#card-0 .img')
  await cover.tap()
  await page.getByText('图集 1/2').waitFor()
  await dragViewer(page, [330, 400], [80, 400])
  await page.getByText('图集 2/2').waitFor()
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await page.goBack()
  await input.waitFor()
  assert.equal(await input.inputValue(), 'space')
  await page.goForward()
  await page.waitForSelector('#card-0 .shown')
  await page.goForward()
  await page.getByText('图集 2/2').waitFor()
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_lime')
  await dragViewer(page, [180, 650], [180, 150])
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  assert.equal(calls.length, 1)
})

test('collapsed gallery loads one cover, remembers both directions and restores the exact media ID', async t => {
  const { page, open, requested, calls } = await albumFixture(t, false,
    () => [...rows(1, 'moon'), colorsAlbum(), ...rows(40)])
  await open()
  await page.waitForSelector('#card-1 .shown')
  assert.equal(await page.locator('#card-1 .gallery-badge').textContent(), '2')
  await page.waitForSelector('#card-2 .shown[alt="sky0"]')
  assert.ok(requested.includes('red') && !requested.includes('lime'))
  await page.locator('#card-1 .img').click()
  await page.getByText('图集 1/2').waitFor()
  await page.getByRole('button', { name: '下一张' }).click()
  const second = page.getByText('图集 2/2')
  await second.waitFor()
  await page.locator('.counter').filter({ hasText: '帖子 2 / 42+' }).waitFor()
  await page.waitForSelector('[data-photo].visible')
  await checkPixels(page, [{ x: 450, y: 325, rgb: [0, 255, 0] }])
  for (const [away, back, title] of [['下一帖', '上一帖', 'sky0'], ['上一帖', '下一帖', 'moon0']]) {
    await page.getByRole('button', { name: away }).click()
    await page.waitForSelector('[data-photo].visible[alt="' + title + '"]')
    await page.getByRole('button', { name: back }).click()
    await second.waitFor()
  }
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.waitForSelector('#card-1 .shown')
  const box = await page.locator('#card-1 .shown').boundingBox()
  await checkPixels(page, [{ x: box.x + box.width / 2, y: box.y + box.height / 2, rgb: [255, 0, 0] }])
  await page.goForward()
  await second.waitFor()
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_lime')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-1 .img:focus')
  await page.locator('#card-1 .img').click()
  await second.waitFor()
  assert.equal(calls.length, 1)
})

test('gallery settings persist and multi-select copies the group or a single original in grid order', async t => {
  const { page, open } = await albumFixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: value => { window.copied = value } } })
  })
  await open()
  await page.waitForSelector('#card-0 .gallery-badge')
  const select = async (...cards) => {
    await page.getByRole('button', { name: '多选' }).click()
    for (const i of cards) await page.locator('#card-' + i + ' .img').click()
    await page.getByRole('button', { name: '复制链接' }).click()
    return page.evaluate(() => window.copied)
  }
  assert.equal(await select(1, 0), 'https://i.redd.it/red.png\nhttps://i.redd.it/lime.png\nhttps://images.example/sky0.svg')
  await page.locator('[aria-label="回到首页"]').click()
  await page.locator('[aria-label="外观设置"]').click()
  const expanded = page.getByRole('radio', { name: '展开图集' })
  await expanded.click()
  await page.reload()
  await expanded.waitFor()
  assert.equal(await expanded.getAttribute('aria-checked'), 'true')
  await open()
  await page.waitForSelector('#card-1 .shown[alt="Colors"]')
  assert.equal(await page.locator('.gallery-badge').count(), 0)
  assert.equal(await select(1), 'https://i.redd.it/lime.png')
})

test('touch gallery never retries a failed page horizontally and keeps its cover on close', async t => {
  const { page, open, calls } = await albumFixture(t, true, n => n === 1 ? [colorsAlbum()] : n === 2 ? 502 : [])
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.getByText('加载失败', { exact: false }).waitFor()
  await page.locator('#card-0 .img').tap()
  await dragViewer(page, [330, 400], [80, 400])
  await page.getByText('图集 2/2').waitFor()
  await dragViewer(page, [330, 400], [80, 400])
  await dragViewer(page, [80, 400], [330, 400])
  await page.getByText('图集 1/2').waitFor()
  assert.equal(calls.length, 2)
  await dragViewer(page, [180, 650], [180, 150])
  await page.getByText('已经是最后一个帖子').waitFor()
  assert.equal(calls.length, 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_colors')
  await dragViewer(page, [80, 400], [300, 400])
  await page.waitForSelector('#card-0 .img:focus')
})

test('rapid animated swipes commit once each and a slight initial diagonal does not dismiss', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [150, 600], [164, 595], [166, 240])
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky1')
  await dragViewer(page, [150, 600], [150, 240])
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky2')
  await page.waitForSelector('[data-photo][alt="sky2"].visible')
  await page.waitForFunction(() => !document.querySelector('.img-wrap').style.transform)
  await dragViewer(page, [150, 600], [174, 595], [166, 240])
  await page.waitForFunction(() => !document.querySelector('.img-wrap').style.transform)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky2')
})

test('small photos stay native until zoomed and a stalled swipe target has visible loading feedback', async t => {
  const items = rows(40)
  Object.assign(items[0].data, { width: 200, height: 150 })
  const { page, open } = await fixture(t, () => items, true)
  await page.route('**/sky0.svg', route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="150"/>'
  }))
  await page.route('**/sky1.svg', () => {})
  await open()
  await page.locator('#card-0 .img').tap()
  const image = page.locator('[data-photo].visible')
  await image.waitFor()
  assert.equal((await image.boundingBox()).width, 200)
  await image.click()
  assert.ok((await image.boundingBox()).width > 200)
  await page.keyboard.press('Escape')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [150, 550], [150, 150])
  await page.waitForFunction(() => !document.querySelector('.img-wrap').style.transform)
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.overlay .spinner')).opacity === '1')
  await page.keyboard.press('ArrowUp')
  await image.waitFor()
  assert.equal(await page.locator('.overlay .spinner').count(), 0)
})

test('a clip failing before metadata replaces its spinner with retry feedback', async t => {
  const clip = { data: { name: 't3_clip', title: 'clip', url: 'https://images.example/clip.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)])
  await page.route('**/clip.mp4', route => route.abort())
  await open()
  await page.locator('#card-0 .img').click()
  await page.locator('.detail-error').waitFor()
  assert.equal(await page.locator('.clip-spinner').count(), 0)
})

for (const touch of [false, true]) {
  test('timeline shows keyboard focus only on the thumb and clears it on ' + (touch ? 'tap' : 'click'), async t => {
    const clip = { data: { name: 't3_clock', title: 'Clock', width: 1280, height: 720, url: 'https://images.example/clock.mp4' } }
    const { page, open } = await fixture(t, () => [clip, ...rows(40)], touch)
    if (touch) await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/clock.mp4', () => {})
    await open()
    const activate = locator => touch ? locator.tap() : locator.click()
    await activate(page.locator('#card-0 .img'))
    await page.locator('video').evaluate(el => {
      Object.defineProperty(el, 'duration', { value: 60 })
      el.dispatchEvent(new Event('loadedmetadata'))
    })
    const rail = page.getByRole('slider', { name: '播放进度' })
    const outlines = () => rail.evaluate(el => [
      getComputedStyle(el).outlineStyle, getComputedStyle(el.querySelector('.thumb')).outlineStyle
    ])
    assert.equal((await rail.boundingBox()).height, 56)
    await activate(rail)
    assert.deepEqual(await outlines(), ['none', 'none'])
    const before = Number(await rail.getAttribute('aria-valuenow'))
    await page.keyboard.press('ArrowRight')
    assert.ok(Math.abs(Number(await rail.getAttribute('aria-valuenow')) - before - 1) < 0.1)
    assert.deepEqual(await outlines(), ['none', 'solid'])
    // Reusing the same focused element can leave the browser's :focus-visible active.
    await activate(rail)
    assert.deepEqual(await outlines(), ['none', 'none'])
    await page.keyboard.press('Shift+ArrowLeft')
    assert.deepEqual(await outlines(), ['none', 'solid'])
    await page.locator('.close-btn').focus()
    assert.equal(await rail.evaluate(el => el === document.activeElement), false)
    assert.deepEqual(await outlines(), ['none', 'none'])
  })
}

test('a late gallery member joins the original card and an existing selection across intervening posts', async t => {
  const late = colorsAlbum()
  late.data.gallery_data.items.push({ media_id: 'blue' })
  late.data.media_metadata.blue = { ...late.data.media_metadata.red,
    s: { u: 'https://i.redd.it/blue.png', x: 1200, y: 900 } }
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve([]))
  const { page, open, calls } = await albumFixture(t, false, n => n === 1 ? [colorsAlbum(), ...rows(1)] : n === 2 ? gate.promise : [])
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText(value) {
      window.copied = value
      if (!window.finishCopy) return new Promise(resolve => { window.finishCopy = resolve })
      return Promise.resolve()
    } } })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('button', { name: '多选' }).click()
  await page.locator('#card-0 .img').click()
  await page.getByText('整组 2 张').waitFor()
  // The cover and selection count stay the same while the pending copy becomes stale.
  const copy = page.getByRole('button', { name: '复制链接' })
  await copy.click()
  await page.waitForFunction(() => !!window.finishCopy)
  assert.equal(await page.evaluate(() => window.copied), 'https://i.redd.it/red.png\nhttps://i.redd.it/lime.png')
  gate.resolve([late, ...rows(1, 'moon')])
  await page.getByText('整组 3 张').waitFor()
  await page.evaluate(() => window.finishCopy())
  await page.getByText('已复制 2 个链接').waitFor()
  await page.getByText('整组 3 张').waitFor()
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(await page.locator('.masonry .img').count(), 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_moon0')
  await copy.click()
  await copy.waitFor({ state: 'detached' })
  assert.equal(await page.evaluate(() => window.copied), 'https://i.redd.it/red.png\nhttps://i.redd.it/lime.png\nhttps://i.redd.it/blue.png')
  await page.locator('#card-0 .img').click()
  await page.getByText('图集 1/3').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 3/3').waitFor()
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_blue')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await page.keyboard.press('ArrowUp')
  await page.getByText('图集 3/3').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-0[data-returned]')
})

for (const expanded of [false, true]) {
  test('return highlights the ' + (expanded ? 'actual expanded image' : 'collapsed gallery cover') + ' after switching images', async t => {
    const { page, open } = await albumFixture(t)
    if (expanded) await page.addInitScript(() => localStorage.setItem('redditMatrix:gallery-mode', 'expanded'))
    await open()
    await page.locator('#card-0 .img').click()
    await page.getByText('图集 1/2').waitFor()
    await page.keyboard.press('ArrowRight')
    await page.getByText('图集 2/2').waitFor()
    await page.goBack()
    const target = expanded ? '#card-1' : '#card-0'
    await page.waitForSelector(target + '[data-returned] .img:focus')
    assert.equal(await page.locator('[data-returned]').count(), 1)
    assert.notEqual(await page.locator(target).evaluate(el => getComputedStyle(el, '::after').boxShadow), 'none')
    await page.locator(target + ' .img').click()
    await page.getByText('图集 2/2').waitFor()
    assert.equal(await page.locator('[data-returned]').count(), 0)
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo][alt="sky0"].visible')
    await page.keyboard.press('Escape')
    await page.waitForSelector((expanded ? '#card-2' : '#card-1') + '[data-returned]')
    await page.waitForSelector('[data-returned]', { state: 'detached' })
  })
}

test('return to the opening card flashes after the photo transition completes', async t => {
  const { page, open } = await fixture(t)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open()
  await page.waitForSelector('#card-0 img.shown')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.waitForFunction(() => !document.documentElement.classList.contains('rm-morph'))
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-0[data-returned]')
  assert.equal(await page.locator('html.rm-morph').count(), 0)
  assert.notEqual(await page.locator('#card-0').evaluate(el => getComputedStyle(el, '::after').animationName), 'none')
})

test('a vertical swipe with an initial sideways movement cannot dismiss the lightbox', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await dragViewer(page, [138, 640], [160, 632], [208, 400], [240, 220])
  assert.equal(await page.locator('.overlay').count(), 1)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky0')
  await dragViewer(page, [80, 400], [300, 400])
  await page.waitForSelector('#card-0[data-returned]')
})

test('tall native photos and the next slide fit the visible height when browser bars reduce innerHeight', async t => {
  const list = rows(40)
  for (const { data } of list) Object.assign(data, { width: 600, height: 1800 })
  const { page, open } = await fixture(t, () => list, true)
  await page.route('https://images.example/**', r => r.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1800"/>'
  }))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.addStyleTag({ content: '.overlay { bottom: 154px !important; }' })
  await page.evaluate(() => {
    Object.defineProperty(window, 'innerHeight', { get: () => 690, configurable: true })
    window.dispatchEvent(new Event('resize'))
  })
  await afterPaint(page)
  const rect = await page.locator('[data-photo]').boundingBox()
  assert.ok(Math.abs(rect.y) < 1 && Math.abs(rect.height - 690) < 1)
  const overlay = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await overlay.dispatchEvent('touchstart', { touches: point(510) })
  await overlay.dispatchEvent('touchmove', { touches: point(340) })
  await page.waitForSelector('.page img')
  assert.ok(Math.abs((await page.locator('.page img').boundingBox()).height - 690) < 1)
})

test('a video without dimensions displays the poster before metadata', async t => {
  const clip = { data: { name: 't3_clip', title: 'clip', url: 'https://images.example/clip.mp4',
    thumbnail: 'https://images.example/still.svg' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)])
  await page.route('**/clip.mp4', () => {})
  await open()
  await page.waitForSelector('#card-0 img.shown')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('.loading-poster')
  await page.locator('.loading-poster').evaluate(img => img.decode())
  assert.equal(await page.locator('.loading-poster').getAttribute('src'), clip.data.thumbnail)
  await page.waitForSelector('.clip-spinner')
  await afterPaint(page)
  await checkPixels(page, [{ x: 370, y: 260, rgb: [0, 0, 255] }])
})

test('after pointer seeking and idle playback arrows return to the viewer', async t => {
  const clip = { data: { name: 't3_clip', title: 'clip', url: 'https://images.example/clip.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)])
  await page.route('**/clip.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').click()
  await page.locator('video').evaluate(el => {
    Object.defineProperty(el, 'duration', { value: 60 })
    Object.defineProperty(el, 'paused', { get: () => false })
    el.play = async () => el.dispatchEvent(new Event('play'))
    el.dispatchEvent(new Event('loadedmetadata'))
    el.dispatchEvent(new Event('play'))
  })
  await page.getByRole('slider').click()
  await page.mouse.move(100, 200)
  await page.locator('video').evaluate(el => {
    el.dispatchEvent(new Event('seeked'))
    el.dispatchEvent(new Event('play'))
  })
  await page.waitForSelector('.overlay.idle:focus')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
})

test('Escape after mouse zoom leaves the fitted gallery image free of a keyboard outline', async t => {
  const { page, open } = await albumFixture(t)
  await open()
  await page.locator('#card-0 .img').click()
  await page.getByText('图集 1/2').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.locator('[data-photo].visible').click()
  await page.waitForSelector('.img-wrap.zoomed')
  await page.keyboard.press('Escape')
  await page.waitForSelector('[data-photo].fit')
  assert.equal(await page.locator('.photo-box').evaluate(el => getComputedStyle(el).outlineStyle), 'none')
  assert.equal(await page.locator('.overlay:focus').count(), 1)
  await page.keyboard.press('ArrowLeft')
  await page.getByText('图集 1/2').waitFor()
  await page.keyboard.press('Escape')
  await page.waitForSelector('#card-0[data-returned]')
})

test('the viewer warms only the next gallery original and hands off an in-flight request', async t => {
  const album = colorsAlbum()
  for (const media_id of ['blue', 'gold']) {
    album.data.gallery_data.items.push({ media_id })
    album.data.media_metadata[media_id] = { ...album.data.media_metadata.red,
      s: { u: 'https://i.redd.it/' + media_id + '.png', x: 1200, y: 900 } }
  }
  const { page, open, calls } = await fixture(t, () => [album, ...rows(50)])
  const requests = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.host === 'i.redd.it') requests.push(url.pathname.slice(1, -4))
  })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('https://i.redd.it/*.png', async route => {
    const color = new URL(route.request().url()).pathname.slice(1, -4)
    if (color === 'lime') await gate.promise
    await route.fulfill({ contentType: 'image/svg+xml', headers: { 'Access-Control-Allow-Origin': '*' },
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="' + color + '"/></svg>' })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  assert.deepEqual(requests, ['red'])
  const warming = page.waitForRequest('**/lime.png')
  await page.locator('#card-0 .img').click()
  await warming
  assert.deepEqual(requests, ['red', 'lime'])
  const next = page.waitForResponse('**/blue.png')
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/4').waitFor()
  gate.resolve()
  await next
  await afterPaint(page)
  assert.deepEqual(requests, ['red', 'lime', 'blue'])
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo].visible')
  await checkPixels(page, [{ x: 450, y: 325, rgb: [0, 0, 255] }])
  assert.equal(requests.filter(color => color === 'blue').length, 1)
  assert.equal(calls.length, 1)
})

test('data saver prevents speculative album transfers without blocking explicit navigation', async t => {
  const { page, open, requested } = await albumFixture(t)
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }))
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.waitForTimeout(350)
  assert.ok(!requested.includes('lime'))
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo].visible')
  assert.ok(requested.includes('lime'))
})

test('a video keeps the same poster and single delayed spinner until the first frame', async t => {
  const clip = { data: { name: 't3_clock', title: 'Clock', thumbnail: 'https://images.example/still.svg',
    url: 'https://images.example/clock.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)])
  await page.route('**/clock.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('.loading-poster')
  await page.waitForSelector('.overlay .spinner')
  const read = () => page.locator('.overlay .spinner').evaluate(el => {
    const style = getComputedStyle(el)
    return [style.width, style.height, style.borderTopColor]
  })
  const initial = await read()
  await page.locator('video').evaluate(el => {
    window.loadingRing = document.querySelector('.overlay .spinner')
    Object.defineProperty(el, 'videoWidth', { value: 1280 })
    Object.defineProperty(el, 'videoHeight', { value: 720 })
    el.dispatchEvent(new Event('loadedmetadata'))
  })
  await page.waitForSelector('video.sized')
  assert.deepEqual(await read(), initial)
  assert.equal(await page.evaluate(() => window.loadingRing === document.querySelector('.overlay .spinner')), true)
  assert.equal(await page.locator('.loading-poster').count(), 1)
  assert.equal(await page.locator('.overlay .rm-spinner').count(), 0)
  await page.locator('video').evaluate(el => el.dispatchEvent(new Event('loadeddata')))
  await page.waitForSelector('.overlay .spinner, .loading-poster', { state: 'detached' })
})
