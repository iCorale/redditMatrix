import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { test } from 'node:test'
import { png } from '../support/png.mjs'
import { greyJpeg } from '../support/jpeg.mjs'
import { afterPaint, assertSeparated, fixture, homeInput, homeUrl, rows } from './fixture.mjs'
import { serveTone } from './tone.mjs'

test('[A7] failure and repeated pages wait for a gesture, only an empty page ends the feed', async t => {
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

test('[A4 A7] a pending page shows the lightbox spinner only at the edge, then stops on failure', async t => {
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

test('[A3] returning immediately after a tap restores the full card and permits another press', async t => {
  const { page, open } = await fixture(t, () => rows(40), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const card = page.locator('#card-0 .img')
  const before = await card.boundingBox()
  await card.tap()
  await page.waitForSelector('[data-photo].visible')
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await afterPaint(page)
  assert.deepEqual(await card.boundingBox(), before)
  await page.mouse.move(before.x + before.width / 2, before.y + before.height / 2)
  await page.mouse.down()
  assert.deepEqual(await card.boundingBox(), before)
  assert.ok((await card.locator('.shown').boundingBox()).width < before.width)
  await page.mouse.move(0, 0)
  await page.mouse.up()
  assert.deepEqual(await card.boundingBox(), before)
  assert.deepEqual(await card.locator('.shown').boundingBox(), before)
  assert.equal(await page.locator('.overlay').count(), 0)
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

test('[A2 A7] a jump with insufficient local cards never requests or moves on later arrival', async t => {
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

test('[A2 A4] grid offers only direct viewing after a touch hold, including on a gallery', async t => {
  const { page, open, calls } = await albumFixture(t, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  const cover = page.locator('#card-0 .img')
  await page.waitForSelector('#card-0 .shown')
  const finger = { pointerId: 3, pointerType: 'touch', isPrimary: true, button: 0 }
  await cover.dispatchEvent('pointerdown', finger)
  await cover.dispatchEvent('touchstart', { touches: [{ clientX: 100, clientY: 180, identifier: 0 }] })
  await page.waitForTimeout(780)
  await cover.dispatchEvent('pointerup', finger)
  await cover.dispatchEvent('touchend', { changedTouches: [{ clientX: 100, clientY: 180, identifier: 0 }] })
  await cover.dispatchEvent('click', { detail: 1 })
  await afterPaint(page)
  assert.equal(await page.locator('.masonry').getAttribute('aria-busy'), 'false')
  assert.equal(await page.locator('.masonry [aria-pressed], .check, .overlay').count(), 0)
  assert.equal(await page.getByRole('button', { name: /多选|复制链接|取消选择/ }).count(), 0)
  await cover.tap()
  await page.getByText('图集 1/2').waitFor()
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/2').waitFor()
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  assert.equal(await cover.getAttribute('aria-label'), 'Colors，共 2 张')
  assert.equal(calls.length, 1)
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

function colorsAlbum(ids = ['red', 'lime']) {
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
  test('[A2 A4] expanded gallery paints originals in the grid and viewer at ' + width + 'px', async t => {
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

test('[A2] repeated long scrolls keep the grid and live image URLs bounded', async t => {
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

test('[A2] switching sort while preparing a jump leaves the new grid in control', async t => {
  const { page, calls, open } = await fixture(t, (_, url) =>
    rows(80, url.pathname.endsWith('/new.json') ? 'new' : 'sky'))
  await open()
  await page.waitForSelector('#card-0 img.shown[alt="sky0"]')
  const jump = page.locator('.scroll-btn')
  await jump.waitFor()
  // Switch within the same task, before the landing frame of the old grid.
  await page.getByRole('tab', { name: '最新', exact: true }).evaluate(tab => {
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

test('[A2 A3] virtual card hit boxes stay fixed on press and releasing the edge opens that card', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.waitForSelector('#card-2 .shown')
  const card = page.locator('#card-2 .img')
  const rect = await card.boundingBox()
  await page.mouse.move(rect.x + 1, rect.y + rect.height / 2)
  await page.mouse.down()
  await afterPaint(page)
  assert.deepEqual(await card.boundingBox(), rect)
  await page.mouse.up()
  await page.waitForSelector('[data-photo].visible[alt="sky2"]')
  await page.goBack()
  await page.waitForSelector('#card-2 .img:focus')
  assert.deepEqual(await card.boundingBox(), rect)
})

test('[A6] swiping through clips keeps sound and speed, including after a rejected autoplay', async t => {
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
  assert.match(await page.locator('.playback-tools').evaluate(el => getComputedStyle(el, '::before').backdropFilter), /blur/)
  assert.equal(await page.locator('.overlay .dock').evaluate(el => getComputedStyle(el, '::before').backdropFilter), 'none')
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
  // A compatibility click here would hit the newly restored clean button.
  const tapEnd = await page.locator('.video-gestures').evaluateHandle(node => {
    const result = {}
    node.addEventListener('touchend', event => { result.prevented = event.defaultPrevented }, { once: true })
    return result
  })
  await page.touchscreen.tap(button.x + 22, button.y + 22)
  assert.equal(await tapEnd.evaluate(state => state.prevented), true)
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

test('[A6] touch holds work beyond a landscape clip and a locked speed survives navigation', async t => {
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
  await page.locator('video').evaluate(video => {
    window.rateWrites = []
    for (const key of ['defaultPlaybackRate', 'playbackRate']) {
      const { get, set } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, key)
      Object.defineProperty(video, key, {
        get, set(value) {
          window.rateWrites.push([key, value])
          set.call(this, value)
        }
      })
    }
  })
  await speed.selectOption({ label: '1.5×' })
  const speedBox = await speed.boundingBox()
  const labelOutline = () => speed.evaluate(el => getComputedStyle(el.nextElementSibling).outlineStyle)
  await speed.dispatchEvent('pointerdown', { pointerType: 'touch' })
  await speed.focus()
  assert.equal(await labelOutline(), 'none')
  await page.keyboard.press('Shift')
  assert.equal(await labelOutline(), 'solid')
  await speed.blur()
  // Safari plays normal speed at 1.001×.
  const rate = () => page.locator('video').evaluate(el => Math.round(el.playbackRate * 100) / 100)
  const point = (clientY, clientX = 180) => [{ clientX, clientY, identifier: 0 }]
  const move = y => panel.dispatchEvent('touchmove', { touches: point(y) })
  const release = y => panel.dispatchEvent('touchend', { changedTouches: point(y) })
  const unlock = page.getByRole('button', { name: '解锁倍速，恢复 1.5×' })
  const badge = page.locator('.speed-feedback [role="status"]')
  const ring = badge.locator('circle')
  const centered = async width => {
    const bounds = await badge.boundingBox()
    assert.equal(bounds.width, width)
    assert.equal(bounds.height, 36)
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
    await centered(36)
    assert.equal(await ring.getAttribute('stroke-dashoffset'), '100')
    assert.equal(await speed.inputValue(), '2')
    await move(y + 32)
    const offset = Number(await ring.getAttribute('stroke-dashoffset'))
    assert.ok(offset > 0 && offset < 100)
    await move(y + 80)
    await page.getByLabel('2× 松手锁定').waitFor()
    assert.equal(await ring.getAttribute('stroke-dashoffset'), '0')
    await centered(36)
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
  await centered(68)
  assert.equal(await badge.locator('.lock').evaluate(el => getComputedStyle(el).opacity), '1')
  await badge.waitFor({ state: 'detached', timeout: 2000 })
  assert.equal(await rate(), 2)
  // Selecting, releasing, cancelling and locking never write the same rate twice.
  assert.deepEqual(await page.evaluate(() => window.rateWrites),
    [1.5, 2, 1.5, 2, 1.5, 2].map(value => ['playbackRate', value]))
  assert.equal(await page.locator('.dock .locked').innerText(), '2×')
  assert.equal(await unlock.locator('svg').count(), 1)
  assert.deepEqual(await unlock.boundingBox(), speedBox)
  assert.equal(await unlock.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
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
  // A native reload restores the default rate, including after a manual change.
  await page.locator('.rg-player').dispatchEvent('error')
  await page.getByRole('button', { name: '重新加载', exact: true }).tap()
  await speed.waitFor()
  assert.equal(await rate(), 1.25)
  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.locator('#card-0 .img').tap()
  await panel.waitFor()
  assert.equal(await rate(), 1)
  assert.equal(await page.locator('.nav-btn:visible').count(), 0)
})

async function tonePlayer(t, sound, gate, measure = false) {
  const clip = { data: { name: 't3_tone', title: 'Tone', width: 160, height: 90, url: 'https://images.example/tone.mp4' } }
  const { page, open } = await fixture(t, () => [clip, { data: { ...clip.data, name: 't3_again', title: 'Again' } }, ...rows(40)], true)
  // Real decoding is the point: a mocked play() cannot show a rewind.
  await page.route('**/tone.mp4', async route => {
    if (route.request().resourceType() === 'fetch') await gate
    return serveTone(route)
  })
  if (sound) await page.addInitScript(() => localStorage.setItem('redditMatrix:sound', '1'))
  if (measure) await page.addInitScript(() => sessionStorage.setItem('redditMatrix:debug', '1'))
  await page.addInitScript(() => {
    window.readyAudio = 0
    window.contexts = []
    if (!('audioTracks' in HTMLMediaElement.prototype)) return
    window.AudioContext = class extends AudioContext {
      constructor(...args) {
        super(...args)
        window.contexts.push(this)
      }
    }
    window.AudioWorkletNode = class extends AudioWorkletNode {
      constructor(...args) {
        super(...args)
        window.processor = this
        this.port.addEventListener('message', ({ data }) => {
          if (data.type === 'ready') window.readyAudio++
        })
        this.port.start()
        const send = this.port.postMessage.bind(this.port)
        this.port.postMessage = (data, ...rest) => {
          if (data.type === 'sync') window.following = data.playing
          if (data.type === 'dispose') window.disposed = true
          send(data, ...rest)
        }
      }
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  if (measure) await page.getByText('等待换帖', { exact: true }).waitFor()
  return page
}

// The Linux port of WebKit is not Safari: it unmutes a video by itself at
// any speed but 1×, so the app leaves its sound and normal speed alone.
const linux = process.env.MATRIX_BROWSER === 'webkit' && process.platform === 'linux'
const safari = process.env.MATRIX_BROWSER === 'webkit' && !linux

const audioReady = (page, count = 1) => page.waitForFunction(n => window.readyAudio >= n, count)

for (const sound of [false, true]) test('[A6] speed changes never rewind or stall a playing clip, sound=' + sound, async t => {
  const page = await tonePlayer(t, sound)
  const video = page.locator('video')
  const reach = time => page.waitForFunction(time => document.querySelector('video')?.currentTime > time, time)
  await reach(1)
  const prepared = safari && sound
  if (prepared) await audioReady(page)
  assert.equal(await page.evaluate(() => window.contexts.length), prepared ? 1 : 0)
  if (safari) assert.ok(await video.evaluate(node => node.audioTracks.length && node.audioTracks[0].enabled))
  await video.evaluate(node => {
    window.rewind = 0
    window.audibleWrites = 0
    // Keep only the previous frame and the worst pair. A failed assertion
    // should distinguish a time reset, a bad timestamp and a short backstep.
    let last = 0, previous
    node.requestVideoFrameCallback(function frame(now, { mediaTime, presentedFrames, presentationTime }) {
      const current = {
        now, mediaTime, presentedFrames, presentationTime, time: node.currentTime,
        rate: node.playbackRate, muted: node.muted, track: node.audioTracks?.[0]?.enabled, seeking: node.seeking
      }
      if (!Number.isFinite(mediaTime) || last - mediaTime > window.rewind) {
        window.backstep = { previous, current, timestamp: String(mediaTime), write: window.lastRateWrite }
      }
      window.rewind = Math.max(window.rewind, last - mediaTime)
      last = mediaTime
      previous = current
      node.requestVideoFrameCallback(frame)
    })
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'playbackRate')
    Object.defineProperty(node, 'playbackRate', { get, set(value) {
      if (!node.muted && [...node.audioTracks ?? []].some(track => track.enabled)) window.audibleWrites++
      window.lastRateWrite = { at: performance.now(), from: get.call(node), to: value }
      set.call(node, value)
    } })
  })
  const advance = async rate => {
    await page.waitForFunction(rate => Math.abs(document.querySelector('video').playbackRate - rate) < 0.01, rate)
    await reach(await video.evaluate(node => node.currentTime) + 0.6)
    assert.deepEqual(await video.evaluate(node => [node.muted, [...node.audioTracks ?? []].every(track => track.enabled)]),
      [(!sound && !linux) || prepared, !prepared])
    if (prepared) assert.ok(await video.evaluate(node => [...node.audioTracks].every(track => !track.enabled)))
  }
  const panel = page.locator('.video-gestures')
  const touches = [{ clientX: 180, clientY: 300, identifier: 0 }]
  await panel.dispatchEvent('touchstart', { touches })
  await advance(2)
  await panel.dispatchEvent('touchend', { changedTouches: touches })
  await advance(1)
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  await advance(1.5)
  await page.getByLabel('播放速度').selectOption({ label: '1×' })
  await advance(1)
  // A release during the switch wins, and the sound always comes back.
  await panel.dispatchEvent('touchstart', { touches })
  await page.locator('.speed-feedback').waitFor()
  await panel.dispatchEvent('touchend', { changedTouches: touches })
  await advance(1)
  const result = await page.evaluate(() => ({
    rewind: window.rewind, backstep: window.backstep, audibleWrites: window.audibleWrites
  }))
  assert.ok(result.rewind < 0.05, 'frames only move forward ' + JSON.stringify(result))
  assert.equal(await page.evaluate(() => window.audibleWrites), 0, 'Safari changes speed with the audio track off')
})

test('[A6] Safari keeps the soundtrack through pause, a scrub and a loop, and resets it on mute and a locked swipe',
  { skip: !safari }, async t => {
    const page = await tonePlayer(t, true, undefined, true)
    const video = page.locator('video')
    const rate = page.getByLabel('播放速度')
    await audioReady(page)
    const native = () => page.waitForFunction(() => {
      const v = document.querySelector('video')
      return v && !v.paused && !v.muted && v.audioTracks[0]?.enabled && v.currentTime > 0
    })
    await native()
    await rate.selectOption({ label: '1.5×' })
    await page.waitForFunction(() => document.querySelector('video').playbackRate === 1.5)
    await page.getByRole('button', { name: '暂停' }).tap()
    await page.waitForFunction(() => window.following === false)
    assert.equal(await video.evaluate(v => v.muted && v.paused && !v.audioTracks[0].enabled), true)
    await page.getByRole('button', { name: '播放', exact: true }).tap()
    await page.waitForFunction(() => window.following)
    const rail = await page.getByRole('slider', { name: '播放进度' }).boundingBox()
    await page.mouse.move(rail.x + 30, rail.y + 28)
    await page.mouse.down()
    await page.mouse.move(rail.x + rail.width / 2, rail.y + 28)
    await page.waitForFunction(() => !window.following)
    await page.mouse.up()
    await page.waitForFunction(() => {
      const v = document.querySelector('video')
      return window.following && !v.seeking && v.currentTime > v.duration * 0.45
    })
    await video.evaluate(v => { v.currentTime = v.duration - 0.35 })
    await page.waitForFunction(() => window.following && document.querySelector('video').currentTime < 1)
    assert.equal(await video.evaluate(v => v.muted && !v.audioTracks[0].enabled), true)
    await page.getByRole('button', { name: '静音' }).tap()
    await page.waitForFunction(() => window.disposed && window.contexts[0].state === 'suspended')
    assert.equal(await video.evaluate(v => v.muted && v.audioTracks[0].enabled), true)
    await page.getByRole('button', { name: '打开声音' }).tap()
    await native()
    await audioReady(page, 2)
    const panel = page.locator('.video-gestures')
    const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    await panel.dispatchEvent('touchstart', { touches: point(300) })
    await page.waitForFunction(() => document.querySelector('video').playbackRate === 2)
    await panel.dispatchEvent('touchmove', { touches: point(380) })
    await panel.dispatchEvent('touchend', { changedTouches: point(380) })
    await page.getByLabel('已锁定 2×').waitFor()
    assert.equal(await video.evaluate(v => v.muted && !v.audioTracks[0].enabled), true)
    await page.keyboard.press('ArrowDown')
    await native()
    assert.equal(await video.evaluate(v => v.playbackRate), 2)
    await audioReady(page, 3)
    await page.getByLabel('解锁倍速，恢复 1.5×').tap()
    await page.waitForFunction(() => document.querySelector('video').playbackRate === 1.5)
    assert.equal(await video.evaluate(v => v.muted && !v.audioTracks[0].enabled), true)
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo].visible')
    await page.waitForFunction(() => window.contexts[0].state === 'suspended')
    await page.keyboard.press('ArrowUp')
    await native()
    await audioReady(page, 4)
    assert.equal(await page.evaluate(() => window.contexts.length), 1)
    await page.locator('.brief').tap()
    await page.getByText('查看报告').tap()
    const report = page.getByRole('dialog', { name: '换帖测量' })
    await report.locator('details').filter({ hasText: /声音 \d+ 降级 0\/1 硬跳/ }).locator('summary').tap()
    await report.getByRole('button', { name: '关闭报告' }).tap()
    await page.keyboard.press('Escape')
    await page.waitForFunction(() => window.contexts[0].state === 'closed')
  })

test('[A6] on a slow network every swipe finds the next clips requested before the soundtrack',
  { skip: !safari }, async t => {
    const clips = Array.from({ length: 6 }, (_, i) => ({ data: { name: 't3_slow' + i, title: 'Slow ' + i, width: 160, height: 90, url: `https://images.example/slow${i}.mp4` } }))
    const { page, open } = await fixture(t, () => [...clips, ...rows(40)], true)
    await page.addInitScript(() => localStorage.setItem('redditMatrix:sound', '1'))
    const log = []
    await page.route('**/slow*.mp4', async route => {
      const request = route.request()
      const id = request.url().match(/slow(\d)/)[1]
      // The soundtrack never arrives. It must not hold back any video.
      if (request.resourceType() === 'fetch') return log.push('sound ' + id)
      log.push('video ' + id)
      await new Promise(resolve => { setTimeout(resolve, 400) })
      await serveTone(route).catch(() => {})
      // WebKit first asks for two bytes.
      if (!request.headers().range?.endsWith('0-1')) log.push('loaded ' + id)
    })
    const logged = async entry => {
      for (let i = 0; i < 100 && !log.includes(entry); i++) await page.waitForTimeout(50)
      assert.ok(log.includes(entry), entry + ' missing in ' + log.join(', '))
    }
    await open()
    await page.locator('#card-0 .img').tap()
    for (let i = 0; i < 3; i++) {
      await page.waitForFunction(i => {
        const v = document.querySelector('.player video')
        return v?.src.endsWith(`slow${i}.mp4`) && v.currentTime > 0.1
      }, i)
      await logged('sound ' + i)
      await logged('video ' + (i + 2))
      assert.ok(log.indexOf('loaded ' + (i + 1)) >= 0 && log.indexOf('loaded ' + (i + 1)) < log.indexOf('sound ' + i),
        'the soundtrack went first: ' + log.join(', '))
      await page.keyboard.press('ArrowDown')
    }
  })

test('Safari returns to audible native playback on processor failure',
  { skip: !safari }, async t => {
    const page = await tonePlayer(t, true)
    await audioReady(page)
    await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
    await page.waitForFunction(() => document.querySelector('video').playbackRate === 1.5)
    const time = await page.locator('video').evaluate(v => {
      if (v.muted && !v.audioTracks[0].enabled) window.processor.dispatchEvent(new Event('processorerror'))
      return v.currentTime
    })
    await page.waitForFunction(time => {
      const v = document.querySelector('video')
      return window.disposed && v.currentTime > time + 0.3 && !v.muted && v.audioTracks[0].enabled
    }, time)
  })

test('Safari falls back during a slow download and can take over on release',
  { skip: !safari }, async t => {
    const { promise, resolve } = Promise.withResolvers()
    const page = await tonePlayer(t, true, promise)
    const video = page.locator('video')
    await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.5)
    const panel = page.locator('.video-gestures')
    const touches = [{ clientX: 180, clientY: 300, identifier: 0 }]
    await panel.dispatchEvent('touchstart', { touches })
    await page.waitForFunction(() => document.querySelector('video').playbackRate === 2)
    assert.equal(await video.evaluate(v => !v.muted && v.audioTracks[0].enabled), true)
    resolve()
    await audioReady(page)
    await panel.dispatchEvent('touchend', { changedTouches: touches })
    await page.waitForFunction(() => Math.abs(document.querySelector('video').playbackRate - 1) < 0.01)
    assert.deepEqual(await video.evaluate(v => [v.muted, v.audioTracks[0].enabled]), [true, false])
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

for (const motion of ['reduce', 'no-preference']) {
  test('[A3 A4 A5] releasing a zoom button cannot affect a later selection ' + motion, async t => {
    const { page, open, calls } = await albumFixture(t)
    await open()
    await page.locator('#card-0 .img').click()
    const original = page.getByRole('button', { name: '1:1 原始大小' })
    const photo = page.locator('[data-photo].visible')
    const settled = id => page.waitForFunction(id =>
      history.state.rmLightbox === id && !document.querySelector('.img-wrap.moving') &&
      document.querySelector('[data-photo].visible') && document.querySelector('.original-size:enabled'), id)
    await settled('t3_colors_red')
    await page.emulateMedia({ reducedMotion: motion })
    const length = await page.evaluate(() => history.length)
    for (const [name, keyboard, next, back] of [
      ['1:1 原始大小', false, 'ArrowDown', false],
      ['放大', true, 'ArrowUp', true],
      ['1:1 原始大小', true, 'ArrowUp', false],
      ['放大', false, 'ArrowRight', false],
      ['1:1 原始大小', true, 'ArrowLeft', true]
    ]) {
      const button = page.getByRole('button', { name, exact: true })
      const start = await page.evaluate(() => history.state.rmLightbox)
      if (keyboard) {
        await button.focus()
        await page.keyboard.down('Space')
      } else {
        await button.hover()
        await page.mouse.down()
      }
      const target = { ArrowDown: 't3_sky0', ArrowUp: 't3_colors_red',
        ArrowRight: 't3_colors_lime', ArrowLeft: 't3_colors_red' }[next]
      await page.keyboard.press(next)
      await settled(target)
      if (back) {
        await page.keyboard.press(next === 'ArrowUp' ? 'ArrowDown' : 'ArrowRight')
        await settled(start)
      }
      const fit = await photo.boundingBox()
      if (keyboard) await page.keyboard.up('Space')
      else await page.mouse.up()
      await afterPaint(page)
      assert.equal(await original.getAttribute('aria-pressed'), 'false')
      if (keyboard) assert.equal(await page.locator('.overlay:focus').count(), 1)
      assert.deepEqual(await photo.boundingBox(), fit)
      assert.equal(await page.evaluate(() => history.state.rmLightbox), back ? start : target)
      // A new activation at the same spot works immediately and exactly once.
      if (keyboard) await button.press('Space')
      else await button.click()
      await page.waitForSelector('.img-wrap.zoomed')
      assert.ok((await photo.boundingBox()).width > fit.width)
      await page.keyboard.press('Escape')
      await page.waitForSelector('.img-wrap:not(.zoomed)')
    }
    assert.equal(await page.evaluate(() => history.length), length)
    await page.keyboard.press('Escape')
    await page.waitForSelector('#card-0[data-returned] .img:focus')
    assert.equal(calls.length, 1)
  })
}

async function dragViewer(page, ...points) {
  const layer = page.locator('.overlay')
  const finger = ([clientX, clientY]) => [{ clientX, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: finger(points[0]) })
  for (const point of points.slice(1)) await layer.dispatchEvent('touchmove', { touches: finger(point) })
  await layer.dispatchEvent('touchend', { changedTouches: finger(points.at(-1)) })
}

test('[A4 A5] a horizontal stroke immediately after a tap still turns the album', async t => {
  const { page, open, calls } = await albumFixture(t, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  const photo = page.locator('[data-photo].visible')
  await photo.waitFor()
  // Dispatch each pair together. A slow driver should not turn the two
  // strokes into unrelated gestures by exceeding the double-tap interval.
  for (const dir of [-1, 1]) {
    await photo.evaluate((el, dir) => {
      const send = (type, dx = 0) => {
        const point = { identifier: 0, clientX: 195 + dx, clientY: 410 }
        const event = new Event('touch' + type, { bubbles: true, cancelable: true })
        Object.assign(event, { touches: type === 'end' ? [] : [point], changedTouches: [point] })
        el.dispatchEvent(event)
      }
      send('start')
      send('end')
      send('start')
      for (const distance of [12, 30, 155]) send('move', dir * distance)
      send('end', dir * 155)
    }, dir)
    await afterPaint(page)
    assert.equal(await page.evaluate(() => history.state.rmLightbox), dir < 0 ? 't3_colors_lime' : 't3_colors_red')
    assert.equal(await page.locator('.img-wrap.zoomed, .overlay.chrome-off').count(), 0)
    await photo.waitFor()
  }
  assert.equal(calls.length, 1)
})

test('[A4 A5] zoom during a post animation centres the selected photo in local coordinates', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 600, height: 500 })
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  // Hold the track at its actual release geometry. Exercise both directions
  // before finishing the animation, independently of the runner's speed.
  await page.evaluate(() => {
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args)
      if (this.matches('.img-wrap')) {
        animation.pause()
        animation.currentTime = 0
        window.entry = animation
      }
      return animation
    }
  })
  for (const [key, title] of [['ArrowDown', 'sky1'], ['ArrowUp', 'sky0']]) {
    await page.keyboard.press(key)
    await page.waitForSelector('[data-photo].visible[alt="' + title + '"]')
    const offset = await page.evaluate(key => {
      const top = document.querySelector('.img-wrap').getBoundingClientRect().top
      if (key === 'ArrowDown') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z' }))
      else document.querySelector('.original-size').click()
      window.entry.finish()
      return Math.round(top)
    }, key)
    assert.equal(offset, key === 'ArrowDown' ? 500 : -500)
    await page.waitForSelector('.img-wrap.zoomed:not(.moving)')
    const centre = await page.locator('[data-photo]').evaluate(img => {
      const r = img.getBoundingClientRect()
      return [r.left + r.width / 2, r.top + r.height / 2]
    })
    assert.deepEqual(centre, [300, 250])
    await page.keyboard.press('Escape')
    await page.waitForSelector('.img-wrap:not(.zoomed)')
  }
})

for (const cancel of [false, true]) {
  test('[A5] one-thumb zoom ' + (cancel ? 'releases the next swipe after cancellation' : 'stays on the same post on release'), async t => {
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

test('[A1 A8] touch journey keeps the home filter, gallery position and feed across Back and Forward', async t => {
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

test('[A4] collapsed gallery loads one cover, remembers both directions and restores the exact media ID', async t => {
  const { page, open, requested, calls } = await albumFixture(t, false,
    () => [...rows(1, 'moon'), colorsAlbum(), ...rows(40)])
  await open()
  await page.waitForSelector('#card-1 .shown')
  const count = page.locator('#card-1 .gallery-badge')
  assert.equal(await count.textContent(), '2')
  const card = await page.locator('#card-1').boundingBox()
  assert.ok((await count.boundingBox()).x < card.x + card.width / 2)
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

test('[A4] gallery settings persist and open the original at the tapped position', async t => {
  const { page, open, requested } = await albumFixture(t)
  await open()
  await page.waitForSelector('#card-0 .gallery-badge')
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('#card-0 .gallery-badge').textContent(), '2')
  assert.ok(requested.includes('red') && !requested.includes('lime'))
  await page.waitForSelector('#card-1 .shown[alt="sky0"]')
  await page.locator('[aria-label="回到首页"]').click()
  await page.locator('[aria-label="外观与浏览设置"]').click()
  const expanded = page.getByRole('radio', { name: '展开图集' })
  await expanded.click()
  await page.reload()
  await expanded.waitFor()
  assert.equal(await expanded.getAttribute('aria-checked'), 'true')
  await open()
  await page.waitForSelector('#card-1 .shown[alt="Colors"]')
  assert.equal(await page.locator('.gallery-badge').count(), 0)
  assert.ok(requested.includes('lime'))
  await page.locator('#card-1 .img').click()
  await page.getByText('图集 2/2').waitFor()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_lime')
  await checkPixels(page, [{ x: 450, y: 325, rgb: [0, 255, 0] }])
})

test('[A4 A7] touch gallery never retries a failed page horizontally and keeps its cover on close', async t => {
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

test('[A4] rapid animated swipes commit once each and a slight initial diagonal does not dismiss', async t => {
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
  await page.waitForSelector('.overlay .spinner')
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

test('[A4] a late gallery member joins the original card across intervening posts without rebuilding its cover', async t => {
  const late = colorsAlbum()
  late.data.gallery_data.items.push({ media_id: 'blue' })
  late.data.media_metadata.blue = { ...late.data.media_metadata.red,
    s: { u: 'https://i.redd.it/blue.png', x: 1200, y: 900 } }
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve([]))
  const { page, open, calls } = await albumFixture(t, false, n => n === 1 ? [colorsAlbum(), ...rows(1)] : n === 2 ? gate.promise : [])
  await open()
  const cover = await page.waitForSelector('#card-0 .shown')
  const card = page.locator('#card-0 .img')
  assert.equal(await card.getAttribute('aria-label'), 'Colors，共 2 张')
  gate.resolve([late, ...rows(1, 'moon')])
  await page.waitForSelector('#card-0 [aria-label="Colors，共 3 张"]')
  assert.equal(await page.locator('#card-0 .gallery-badge').textContent(), '3')
  assert.ok(await cover.evaluate(node => node.isConnected && node.closest('#card-0') !== null))
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(await page.locator('.masonry .img').count(), 3)
  assert.equal(calls[2].searchParams.get('after'), 't3_moon0')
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

test('[A3] a touch viewer keeps the page scrolled, so Safari has no reason to reopen its address bar', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 700 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 1200))
  await page.waitForFunction(() => scrollY === 1200)
  await afterPaint(page)
  const index = await page.evaluate(() => [...document.querySelectorAll('[id^="card-"]')].find(card => {
    const { top, bottom } = card.getBoundingClientRect()
    return top >= 80 && bottom <= innerHeight
  }).id)
  await page.locator('#' + index + ' .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  assert.deepEqual(await page.evaluate(() => [scrollY, getComputedStyle(document.body).position]), [1200, 'static'])

  // Tapping the iPhone status bar scrolls the page itself to the top.
  await page.evaluate(() => scrollTo(0, 0))
  await page.waitForFunction(() => scrollY === 1200)

  // A zoomed photo pans on its own, also along an axis with nothing to scroll.
  if (page.context().browser().browserType().name() === 'chromium') {
    await page.locator('.zoom-btn').tap()
    await page.waitForSelector('.img-wrap.zoomed')
    await page.evaluate(() => {
      window.pageScrolls = 0
      addEventListener('scroll', () => window.pageScrolls++)
    })
    const cdp = await page.context().newCDPSession(page)
    for (const yDistance of [-300, 300, 300, -300]) {
      await cdp.send('Input.synthesizeScrollGesture', { x: 195, y: 350, yDistance, gestureSourceType: 'touch' })
    }
    await afterPaint(page)
    assert.equal(await page.evaluate(() => window.pageScrolls), 0)
  }

  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 1200)
  // The page belongs to the reader again.
  await page.evaluate(() => scrollTo(0, 1500))
  await afterPaint(page)
  assert.equal(await page.evaluate(() => scrollY), 1500)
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

test('[A6] after pointer seeking and idle playback arrows return to the viewer', async t => {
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

test('[A4] touch gallery downloads five ahead, decodes two and reverses without duplicate transfers', async t => {
  const ids = ['red', 'lime', 'blue', 'gold', 'orange', 'purple', 'pink', 'cyan', 'navy']
  const { page, open, calls } = await fixture(t, () => [colorsAlbum(ids), ...rows(50)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const requests = []
  await page.addInitScript(() => {
    window.decoded = []
    window.preparedImages = new Map()
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      if (this.naturalWidth >= 40 && this.naturalWidth < 49) {
        window.decoded.push(this.naturalWidth - 40)
        window.preparedImages.set(this.naturalWidth - 40, this)
      }
    }
  })
  await page.route('https://i.redd.it/*.png', route => {
    const index = ids.indexOf(new URL(route.request().url()).pathname.slice(1, -4))
    requests.push(index)
    const width = 40 + index
    return route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' },
      body: png(width, 1, 2, Buffer.alloc(1 + width * 3)) })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  assert.deepEqual(requests, [0])
  const fifth = page.waitForResponse('**/purple.png')
  await page.locator('#card-0 .img').tap()
  await fifth
  await page.waitForFunction(() => window.decoded.includes(1) && window.decoded.includes(2))
  assert.deepEqual(requests, [0, 1, 2, 3, 4, 5])
  assert.deepEqual(await page.evaluate(() => [...window.decoded].sort()), [1, 2])
  const sixth = page.waitForResponse('**/pink.png')
  await dragViewer(page, [320, 400], [60, 400])
  await sixth
  assert.ok(await page.locator('[data-photo]').evaluate(node => node === window.preparedImages.get(1)))
  await page.waitForFunction(() => window.decoded.includes(0) && window.decoded.includes(3))
  await dragViewer(page, [320, 400], [60, 400])
  await dragViewer(page, [60, 400], [320, 400])
  await page.getByText('图集 2/9').waitFor()
  await page.waitForTimeout(300)
  // Five ahead of the third photo is one more, if the reverse swipe comes late.
  assert.deepEqual(requests, [0, 1, 2, 3, 4, 5, 6, 7].slice(0, Math.max(7, requests.length)))
  assert.equal(calls.length, 1)
})

async function jpegGallery(t, sizesMiB) {
  const ids = Object.keys(sizesMiB)
  const album = colorsAlbum(ids)
  const sizes = {}
  for (const id of ids) {
    const item = album.data.media_metadata[id]
    item.m = 'image/jpeg'
    item.s = { u: 'https://i.redd.it/' + id + '.jpg', x: 8000, y: 6000 }
    sizes[item.s.u] = sizesMiB[id] * 1024 * 1024
  }
  const { page, open } = await fixture(t, () => [album, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  // Send only the JPEG over Playwright. Append the zeros after EOI in the
  // browser so the reader and cache still receive the full padded file.
  const jpeg = greyJpeg(8000, 6000)
  const reads = {}
  await page.route('https://i.redd.it/*.jpg', route => {
    const id = new URL(route.request().url()).pathname.slice(1, -4)
    reads[id] = (reads[id] ?? 0) + 1
    return route.fulfill({ contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }, body: jpeg })
  })
  await page.addInitScript(sizes => {
    const fetch = window.fetch
    window.fetch = async (...args) => {
      const response = await fetch(...args)
      const size = sizes[response.url]
      if (!size || !response.ok || !response.body) return response
      const headers = new Headers(response.headers)
      headers.set('Content-Length', String(size))
      const body = new Uint8Array(size)
      body.set(new Uint8Array(await response.arrayBuffer()))
      return new Response(body, { headers })
    }
    // A file only becomes available for zoom once its overview has decoded.
    window.overviews = []
    window.Worker = class extends Worker {
      postMessage(data, ...args) {
        if (!data.region && data.rawWidth === 8000) {
          const size = data.file.size / (1024 * 1024)
          this.addEventListener('message', event => {
            if (event.data?.image instanceof Blob) window.overviews.push(size)
          }, { once: true })
        }
        super.postMessage(data, ...args)
      }
    }
  }, sizes)
  return { page, open, reads }
}

test('[A4] a promoted gallery neighbour retains its original across consecutive swipes', async t => {
  // Three warmed originals no longer fit in 24 MiB. D starts second in
  // line, then becomes the next photo while B and E compete for space.
  const { page, open, reads } = await jpegGallery(t, { a: 9, b: 9, c: 9, d: 9, e: 9 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').tap()
  for (let n = 2; n <= 4; n++) {
    await page.waitForFunction(count => window.overviews.filter(size => size === 9).length >= count, n + 1)
    await afterPaint(page)
    await dragViewer(page, [320, 400], [60, 400])
    await page.getByText('图集 ' + n + '/5').waitFor()
  }
  // A speculative attempt can exceed the 8 MiB limit. Only count rereads
  // after the overview has already handed off to the viewer.
  const zoom = async id => {
    const before = reads[id]
    assert.ok(before > 0)
    await page.getByRole('button', { name: '1:1 原始大小' }).tap()
    await page.waitForSelector('canvas.detail:visible')
    assert.equal(reads[id], before)
  }
  await zoom('d')
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  await dragViewer(page, [60, 400], [320, 400])
  await page.getByText('图集 3/5').waitFor()
  await zoom('c')
})

test('the gallery hands off a stalled original while the rest of the window advances', async t => {
  const album = colorsAlbum(['red', 'lime', 'blue', 'gold'])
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
  const next = page.waitForResponse('**/blue.png')
  const far = page.waitForResponse('**/gold.png')
  await page.locator('#card-0 .img').click()
  await Promise.all([warming, next, far])
  assert.deepEqual(requests, ['red', 'lime', 'blue', 'gold'])
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/4').waitFor()
  gate.resolve()
  await page.waitForSelector('[data-photo].visible')
  await checkPixels(page, [{ x: 450, y: 325, rgb: [0, 255, 0] }])
  assert.deepEqual(requests, ['red', 'lime', 'blue', 'gold'])
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo].visible')
  await checkPixels(page, [{ x: 450, y: 325, rgb: [0, 0, 255] }])
  assert.equal(requests.filter(color => color === 'blue').length, 1)
  assert.equal(calls.length, 1)
})

test('album prefetch works independently of browser connection preferences', async t => {
  const { page, open, requested } = await albumFixture(t)
  await page.addInitScript(() => Object.defineProperty(navigator, 'connection', { value: { saveData: true } }))
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.waitForTimeout(350)
  assert.ok(requested.includes('lime'))
  await page.keyboard.press('ArrowRight')
  await page.waitForSelector('[data-photo].visible')
  assert.equal(requested.filter(id => id === 'lime').length, 1)
})

test('a video keeps the same poster and single delayed spinner until the first frame', async t => {
  const clip = { data: { name: 't3_clock', title: 'Clock', thumbnail: 'https://images.example/still.svg',
    url: 'https://images.example/clock.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)])
  await page.route('**/clock.mp4', () => {})
  // Exercise the loadeddata fallback on browsers without frame callbacks.
  await page.addInitScript(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = undefined })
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

function phoneClip(id) {
  return { data: { name: 't3_' + id, title: id, width: 160, height: 90,
    url: 'https://images.example/' + id + '.mp4', thumbnail: 'https://images.example/still.svg' } }
}

test('touch viewer starts the next clip while a gallery original is stalled', async t => {
  const { page, open } = await albumFixture(t, true, () => [colorsAlbum(), phoneClip('next'), ...rows(40)])
  await page.route('**/lime.png', () => {})
  await page.route('**/next.mp4', () => {})
  await open()
  const lime = page.waitForRequest('**/lime.png')
  const next = page.waitForRequest('**/next.mp4')
  await page.locator('#card-0 .img').tap()
  await Promise.all([lime, next])
  assert.equal(await page.locator('video').count(), 0)
  await dragViewer(page, [180, 550], [180, 120])
  await page.waitForSelector('video[src$="next.mp4"]')
})

test('[A4 A6] a left swipe with no gallery keeps the poster and playing video on screen', async t => {
  const { page, open, calls } = await fixture(t, () => [phoneClip('white'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const clip = Promise.withResolvers()
  t.after(() => clip.resolve())
  let requests = 0
  await page.route('**/white.mp4', async route => {
    requests++
    await clip.promise
    await route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('.loading-poster.painted')
  const layer = page.locator('.video-gestures')
  const at = clientX => [{ clientX, clientY: 422, identifier: 0 }]
  const left = async () => {
    await layer.dispatchEvent('touchstart', { touches: at(330) })
    await layer.dispatchEvent('touchmove', { touches: at(70) })
    await afterPaint(page)
  }
  await left()
  await checkPixels(page, [{ x: 370, y: 422, rgb: [0, 0, 255] }])
  // The first frame can arrive with the same finger still down.
  clip.resolve()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  await page.locator('.loading-poster').waitFor({ state: 'detached' })
  const frame = [{ x: 195, y: 422, rgb: [255, 255, 255] }]
  await checkPixels(page, frame)
  const before = requests
  const video = page.locator('.player video')
  await video.evaluate(node => {
    window.playingClip = node
    window.reloads = []
    for (const event of ['emptied', 'loadstart', 'pause']) node.addEventListener(event, () => window.reloads.push(event))
  })
  await layer.dispatchEvent('touchcancel', { changedTouches: at(70) })
  await left()
  await checkPixels(page, frame)
  await layer.dispatchEvent('touchend', { changedTouches: at(70) })
  await page.waitForSelector('.img-wrap:not(.moving)')
  await checkPixels(page, frame)
  assert.ok(await video.evaluate(node => node === window.playingClip && !node.paused))
  assert.deepEqual(await page.evaluate(() => window.reloads), [])
  assert.equal(requests, before)
  assert.equal(calls.length, 1)
  await dragViewer(page, [80, 422], [310, 422])
  await page.waitForSelector('#card-0 .img:focus')
})

test('[A4 A6] a second finger interrupts a left video swipe before the next post swipe', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('white'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/white.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0)
  const layer = page.locator('.video-gestures')
  const finger = { clientX: 70, clientY: 422, identifier: 0 }
  const second = { clientX: 180, clientY: 380, identifier: 1 }
  await layer.dispatchEvent('touchstart', { touches: [{ ...finger, clientX: 330 }] })
  await layer.dispatchEvent('touchmove', { touches: [finger] })
  await layer.dispatchEvent('touchstart', { touches: [finger, second] })
  await layer.dispatchEvent('touchend', { touches: [finger], changedTouches: [second] })
  await layer.dispatchEvent('touchend', { changedTouches: [finger] })
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_white')
  await dragViewer(page, [180, 620], [180, 160])
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
})

test('[A6] touch video follows the finger, survives cancellation and leaves with its own frame', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('white'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/white.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  const video = page.locator('video')
  const start = await video.boundingBox()
  await video.evaluate(el => { window.leavingVideo = el; window.leavingHost = el.parentNode })
  await layer.dispatchEvent('touchstart', { touches: point(560) })
  await layer.dispatchEvent('touchmove', { touches: point(380) })
  assert.equal(await video.evaluate(el => getComputedStyle(el).visibility), 'visible')
  assert.ok(Math.abs((await video.boundingBox()).y - start.y + 180) < 1)
  await layer.dispatchEvent('touchcancel', {})
  assert.deepEqual(await video.boundingBox(), start)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [180, 560], [180, 380])
  assert.equal(await page.locator('.departing video').evaluate(el =>
    el === window.leavingVideo && el.parentNode === window.leavingHost && el.paused && el.readyState >= 2), true)
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await page.waitForSelector('.departing', { state: 'detached' })
  assert.equal(await page.evaluate(() => window.leavingVideo.hasAttribute('src')), false)
})

test('[A3] right drag returns directly from release without parking at the right edge', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [80, 400], [220, 400])
  await afterPaint(page)
  assert.equal(await page.locator('.img-wrap.settling').count(), 0)
  await page.waitForSelector('#card-0[data-returned] .img:focus')
})

for (const middle of ['a trackless video', 'a photo']) {
  test('[A4 A6] the player unmuted by touch survives ' + middle + ' and repeated autoplay denials', async t => {
    const photo = middle === 'a photo'
    const posts = [phoneClip('first'), photo ? rows(1)[0] : phoneClip('silent'),
      phoneClip('next'), phoneClip('again'), phoneClip('muted'), phoneClip('resumed'), ...rows(40, 'lake')]
    const { page, open, calls } = await fixture(t, () => posts, true)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/*.mp4', route => route.request().url().endsWith('/silent.mp4')
      ? route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
      : serveTone(route))
    await page.addInitScript(() => {
      // A trackless clip can play on any element without unlocking audio on it.
      window.addEventListener('click', event => {
        if (event.target.closest('[data-playback-action=sound][aria-label="打开声音"]'))
          window.authorized = document.querySelector('.player video')
      }, true)
      window.denied = []
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        if (!this.muted && this !== window.authorized && !this.src.endsWith('/silent.mp4')) {
          window.denied.push(this.src)
          return Promise.reject(new DOMException('permission bound to element', 'NotAllowedError'))
        }
        return play.call(this)
      }
    })
    const playing = name => page.waitForFunction(name => {
      const node = document.querySelector('.player video')
      return node?.src.endsWith('/' + name + '.mp4') && !node.paused && node.currentTime > 0.1 &&
        !document.querySelector('.loading-poster, .img-wrap > canvas.slide')
    }, name)
    const swipe = async video => {
      const panel = page.locator('.overlay')
      const at = clientY => [{ clientX: 180, clientY, identifier: 0 }]
      await panel.dispatchEvent('touchstart', { touches: at(560) })
      await panel.dispatchEvent('touchmove', { touches: at(250) })
      if (video) await page.waitForSelector('.page canvas.slide')
      await panel.dispatchEvent('touchend', { changedTouches: at(250) })
    }
    await open()
    await page.locator('#card-0 .img').tap()
    await playing('first')
    await page.getByRole('button', { name: '打开声音' }).tap()
    await swipe(!photo)
    if (photo) await page.waitForSelector('[data-photo].visible[alt="sky0"]')
    else await playing('silent')
    assert.ok(await page.evaluate(() => !window.authorized.isConnected && window.authorized.paused &&
      !window.authorized.hasAttribute('src')))
    for (const name of ['next', 'again']) {
      await swipe(true)
      await playing(name)
      assert.equal(await page.locator('.player video').evaluate(node => node.muted), false)
      assert.ok(await page.locator('.player video').evaluate(node => node === window.authorized &&
        (!node.audioTracks || node.audioTracks[0]?.enabled)))
      assert.equal(await page.getByRole('button', { name: '静音' }).count(), 1)
      assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '1')
    }
    assert.deepEqual(await page.evaluate(() => window.denied.map(url => url.split('/').pop())), ['next.mp4', 'again.mp4'])
    await page.getByRole('button', { name: '静音' }).tap()
    await swipe(true)
    await playing('muted')
    assert.ok(await page.locator('.player video').evaluate(node => node.muted && node !== window.authorized))
    assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '0')
    await page.getByRole('button', { name: '打开声音' }).tap()
    await swipe(true)
    await playing('resumed')
    assert.ok(await page.locator('.player video').evaluate(node => !node.muted && node === window.authorized))
    assert.equal(calls.length, 1)
  })
}

test('a warmed video frame stays visible through handoff until the active player is ready', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('first'), phoneClip('white'), ...rows(40, 'lake')], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/first.mp4', route => route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' }))
  // Simulate sound permission bound to the original element.
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:sound', '1')
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      window.authorized ??= this
      if (!this.muted && this !== window.authorized)
        return Promise.reject(new DOMException('permission bound to element', 'NotAllowedError'))
      return play.call(this)
    }
  })
  let stall = false
  const authorized = Promise.withResolvers()
  t.after(() => authorized.resolve())
  await page.route('**/white.mp4', async route => {
    if (stall) await authorized.promise
    return route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const overlay = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  await overlay.dispatchEvent('touchstart', { touches: point(560) })
  await overlay.dispatchEvent('touchmove', { touches: point(300) })
  await page.waitForSelector('.page canvas.slide')
  stall = true
  await overlay.dispatchEvent('touchend', { changedTouches: point(300) })
  await page.waitForSelector('.img-wrap > canvas.slide')
  await checkPixels(page, [{ x: 80, y: 422, rgb: [255, 255, 255] }])
  assert.equal(await page.locator('video[src$="white.mp4"]').evaluate(el => el === window.authorized && !el.muted), true)
  await page.locator('video[src$="white.mp4"]').evaluate(el => el.dispatchEvent(new Event('loadeddata')))
  await afterPaint(page)
  assert.equal(await page.locator('.img-wrap > canvas.slide').count(), 1)
  authorized.resolve()
  await page.waitForSelector('canvas.slide', { state: 'detached' })
  await page.waitForSelector('video')
})

function redgifsClip(slug) {
  return { data: { name: 't3_' + slug, title: slug, width: 160, height: 90,
    url: 'https://www.redgifs.com/watch/' + slug, thumbnail: 'https://images.example/still.svg' } }
}

test('[A6] video taps pause and resume once without hiding the toolbar or the play button', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('first'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2)
  const check = async paused => {
    await page.getByRole('button', { name: paused ? '播放' : '暂停', exact: true }).waitFor()
    // Wait past the photo single-tap delay to catch a second handler.
    await page.waitForTimeout(400)
    assert.equal(await page.locator('.overlay.chrome-off, .dock.quiet').count(), 0)
    assert.equal(await page.locator('.player video').evaluate(node => node.paused), paused)
  }
  const tap = () => page.touchscreen.tap(195, 422)
  await check(false)
  await tap()
  await check(true)
  await tap()
  await check(false)
  await tap()
  await check(true)
  await page.getByRole('button', { name: '播放', exact: true }).tap()
  await check(false)
  await tap()
  await check(true)
  await page.touchscreen.tap(195, 180)
  await page.waitForTimeout(400)
  assert.equal(await page.locator('.overlay.chrome-off').count(), 1)
  await tap()
  await check(true)
  // If the user hides the toolbar while paused, the visible play button
  // should also bring it back instead of leaving just the rail.
  await page.touchscreen.tap(195, 180)
  await page.waitForSelector('.overlay.chrome-off')
  await page.getByRole('button', { name: '播放', exact: true }).tap()
  await check(false)
  await tap()
  await check(true)
  await tap()
  await tap()
  await check(true)
  await dragViewer(page, [195, 600], [195, 200])
  await page.waitForSelector('[data-photo].visible')
  await dragViewer(page, [195, 200], [195, 600])
  await check(false)
  await tap()
  await check(true)
})

test('[A4 A6] a resolved poster stays with an unstarted clip on departure, cancelled drag and return',
  t => checkPosterReturn(t, false))

test('[A4 A6] a visible error cover survives departure and return after playback has started',
  t => checkPosterReturn(t, true))

async function checkPosterReturn(t, afterError) {
  const clip = redgifsClip('colors')
  delete clip.data.thumbnail
  const poster = 'https://images.example/blue.svg'
  const { page, open, calls } = await fixture(t, () => [clip, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  let lookups = 0
  await page.route('**/redgifs-poster.json?*', route => {
    lookups++
    return route.fulfill({ json: { url: poster, video: 'https://media.redgifs.com/colors.mp4' } })
  })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let allowPlayback = afterError
  await page.route('**/colors.mp4', async route => {
    if (!allowPlayback) await gate.promise
    await route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const blue = { x: 80, y: 422, rgb: [0, 0, 255] }
  if (afterError) {
    await page.waitForFunction(() => {
      const video = document.querySelector('.player video')
      return video && !video.paused && video.currentTime > 0.12 && !document.querySelector('.loading-poster, .img-wrap.covering')
    })
    await checkPixels(page, [{ ...blue, rgb: [255, 255, 255] }])
    allowPlayback = false
    await page.locator('.player video').dispatchEvent('error')
    await page.waitForSelector('.detail-error[role="alert"]')
  }
  await page.waitForSelector('.loading-poster.painted')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await checkPixels(page, [blue])
  await page.evaluate(() => {
    const old = document.querySelector('.loading-poster')
    const animate = Element.prototype.animate
    Element.prototype.animate = function (...args) {
      if (this.matches('.img-wrap')) window.departure ??= old === this.querySelector('.video-cover img.painted')
      return animate.apply(this, args)
    }
  })
  await dragViewer(page, [180, 600], [180, 200])
  const settled = () => page.waitForFunction(() => !document.querySelector('.img-wrap').style.transform)
  await page.waitForSelector('[data-photo].visible')
  await settled()
  const overlay = page.locator('.overlay')
  const points = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  for (const cancel of [true, false]) {
    await overlay.dispatchEvent('touchstart', { touches: points(150) })
    await overlay.dispatchEvent('touchmove', { touches: points(700) })
    await page.evaluate(() => document.querySelector('.video-cover img')?.decode())
    await afterPaint(page)
    await checkPixels(page, [{ ...blue, y: 150 }])
    await page.locator('.video-cover img.painted').evaluate(node => { window.preview = node })
    await overlay.dispatchEvent(cancel ? 'touchcancel' : 'touchend', { changedTouches: points(700) })
    await settled()
    if (cancel) assert.equal(await page.locator('[data-photo].visible').count(), 1)
  }
  assert.equal(await page.evaluate(() => window.departure), true)
  assert.ok(await page.locator('.loading-poster').evaluate((node, src) => node === window.preview && node.src === src, poster))
  await checkPixels(page, [blue])
  gate.resolve()
  await page.waitForSelector('.img-wrap.covering, .loading-poster', { state: 'detached' })
  await checkPixels(page, [{ ...blue, rgb: [255, 255, 255] }])
  assert.equal(lookups, 1)
  assert.equal(calls.length, 1)
}

test('a Redgifs swipe preloads the next resolved file and promotes it without a second transfer', async t => {
  const { page, open } = await fixture(t, () => [redgifsClip('firstgif'), redgifsClip('whitegif'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(url => url.href.includes('redgifs-poster.json'), route => {
    const slug = new URL(route.request().url()).searchParams.get('slug')
    return route.fulfill({ json: { url: 'https://images.example/' + slug + '.svg', video: `https://media.redgifs.com/${slug}.mp4` } })
  })
  let requests = 0
  await page.route('https://media.redgifs.com/firstgif.mp4', route => route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' }))
  await page.route('https://media.redgifs.com/whitegif.mp4', route => {
    requests++
    return route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  const next = page.waitForRequest('https://media.redgifs.com/whitegif.mp4')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2)
  await next
  const overlay = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await overlay.dispatchEvent('touchstart', { touches: point(560) })
  await overlay.dispatchEvent('touchmove', { touches: point(300) })
  await page.waitForSelector('.page canvas.slide')
  const before = requests
  await overlay.dispatchEvent('touchend', { changedTouches: point(300) })
  await page.waitForFunction(() => {
    const el = document.querySelector('.player video')
    return el?.src.endsWith('whitegif.mp4') && el.readyState >= 2 && !el.paused
  })
  assert.equal(requests, before)
  // Reverse onto the first clip, whose file is already known.
  await dragViewer(page, [180, 300], [180, 560])
  await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('firstgif.mp4'))
})

test('[A6] a failed Redgifs lookup retries quietly, offers a reload and never embeds the swipe-blocking page', async t => {
  const { page, open } = await fixture(t, () => [redgifsClip('failgif'), redgifsClip('nextgif'), redgifsClip('gonegif'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  let failing = true
  const asked = []
  await page.route(url => url.href.includes('redgifs-poster.json'), route => {
    const slug = new URL(route.request().url()).searchParams.get('slug')
    asked.push(slug)
    if (slug === 'failgif' && failing) return route.fulfill({ status: 502, json: { error: true } })
    if (slug === 'gonegif') return route.fulfill({ status: 404, json: { error: 'gone' } })
    return route.fulfill({ json: { url: 'https://images.example/' + slug + '.svg', video: `https://media.redgifs.com/${slug}.mp4` } })
  })
  await page.route('https://media.redgifs.com/**', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await open()
  await page.locator('#card-0 .img').tap()
  const lookups = asked.length
  await page.getByText('视频加载失败').waitFor()
  assert.ok(asked.slice(lookups).filter(slug => slug === 'failgif').length >= 2, 'retried before giving up')
  assert.equal(await page.locator('iframe').count(), 0)
  assert.equal(await page.locator('.loading-poster').count(), 1)

  failing = false
  await page.getByRole('button', { name: '重新加载' }).tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('failgif.mp4'))
  await page.waitForFunction(() => document.querySelector('.player video').readyState >= 2)

  await dragViewer(page, [180, 550], [180, 150])
  await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('nextgif.mp4'))
  await dragViewer(page, [180, 550], [180, 150])
  await page.getByText('视频不可用，可能已被删除').waitFor()
  assert.equal(await page.getByRole('button', { name: '重新加载' }).count(), 0)
  assert.equal(await page.getByRole('link', { name: '在 Redgifs 打开' }).getAttribute('href'), 'https://www.redgifs.com/watch/gonegif')
  assert.equal(await page.locator('iframe').count(), 0)
  await dragViewer(page, [180, 150], [180, 550])
  await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('nextgif.mp4'))
})

test('a muted swipe promotes the preloaded clip without a second transfer', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('first'), phoneClip('white'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  let requests = 0
  await page.route('**/first.mp4', route => route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' }))
  await page.route('**/white.mp4', route => {
    requests++
    return route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  // Only a presented frame can be retained on the outgoing slide.
  await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2 &&
    document.querySelector('.img-wrap:not(.covering)'))
  const overlay = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await overlay.dispatchEvent('touchstart', { touches: point(560) })
  await overlay.dispatchEvent('touchmove', { touches: point(300) })
  await page.waitForSelector('.page canvas.slide')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const before = requests
  // Observe both videos in the same frame. A second round trip to the
  // browser can outlast the entire swipe animation on a busy runner.
  await Promise.all([
    page.waitForFunction(() => {
      const el = document.querySelector('.player video')
      const leaving = document.querySelector('.departing video')
      if (!leaving?.checkVisibility({ visibilityProperty: true })) return false
      const { width, height } = leaving.getBoundingClientRect()
      return width > 0 && height > 0 && el?.src.endsWith('white.mp4') && el.readyState >= 2 && !el.paused
    }),
    overlay.dispatchEvent('touchend', { changedTouches: point(300) })
  ])
  await page.waitForSelector('.departing', { state: 'detached' })
  assert.equal(requests, before)
  await checkPixels(page, [{ x: 80, y: 422, rgb: [255, 255, 255] }])
})

test('a released photo moves towards its card without browser view transitions', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(document, 'startViewTransition', { value: undefined }))
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [40, 420], [200, 420])
  // Two animation frames can still land on the release pose on a busy runner.
  // Read geometry in the same frame as the first observed in-flight progress.
  const sample = await page.waitForFunction(() => {
    const photo = document.querySelector('[data-photo].visible')
    const animation = photo?.closest('.img-wrap')?.getAnimations()[0]
    const progress = animation?.effect?.getComputedTiming().progress
    if (progress > 0 && progress < 1) return photo.getBoundingClientRect().toJSON()
  })
  const rect = await sample.jsonValue()
  assert.ok(rect.x + rect.width / 2 < 355 && rect.y + rect.height / 2 < 422)
  await page.waitForSelector('#card-0[data-returned] .img:focus')
})

test('[A3 A8] Forward during a right drag return cancels the old animation and keeps the new viewer', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(document, 'startViewTransition', { value: undefined }))
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [40, 420], [200, 420])
  await page.waitForFunction(() => !history.state?.rmLightbox && document.querySelector('.img-wrap')?.getAnimations().length)
  await page.goForward()
  await page.waitForFunction(() => history.state?.rmLightbox === 't3_sky0' &&
    document.querySelector('.img-wrap')?.style.transform === '')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await dragViewer(page, [160, 580], [160, 120])
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  await page.waitForSelector('.img-wrap.settling', { state: 'detached' })
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky1')
  assert.equal(calls.length, 1)
})

test('a touch album uses a second idle slot only after the next clip has a frame', async t => {
  const album = colorsAlbum(['red', 'lime', 'blue', 'gold', 'orange', 'purple'])
  const { page, open, calls } = await fixture(t, () => [album, phoneClip('white'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const clip = Promise.withResolvers()
  const distant = Promise.withResolvers()
  t.after(() => { clip.resolve(); distant.resolve() })
  const started = []
  await page.route('**/white.mp4', async route => {
    await clip.promise
    await route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await page.route('https://i.redd.it/*.png', async route => {
    const color = new URL(route.request().url()).pathname.slice(1, -4)
    if (['gold', 'orange', 'purple'].includes(color)) {
      started.push(color)
      await distant.promise
    }
    await route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' },
      body: png(40, 30, 2, Buffer.alloc(121 * 30)) })
  })
  await open()
  const first = page.waitForRequest('**/gold.png')
  const video = page.waitForRequest('**/white.mp4')
  await page.locator('#card-0 .img').tap()
  await Promise.all([first, video])
  await afterPaint(page)
  assert.deepEqual(started, ['gold'])
  const second = page.waitForRequest('**/orange.png')
  clip.resolve()
  await second
  await afterPaint(page)
  assert.deepEqual(started, ['gold', 'orange'])
  const last = page.waitForResponse('**/purple.png')
  distant.resolve()
  await last
  assert.deepEqual(started, ['gold', 'orange', 'purple'])
  assert.equal(calls.length, 1)
})

test('fast album transfers expand to eight files with at most four concurrent requests', async t => {
  const ids = Array.from({ length: 11 }, (_, i) => 'fast' + i)
  const { page, open, calls } = await fixture(t, () => [colorsAlbum(ids), ...rows(50)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const pixels = randomBytes(1537 * 192)
  for (let y = 0; y < 192; y++) pixels[y * 1537] = 0
  const body = png(512, 192, 2, pixels)
  const requests = []
  let active = 0, peak = 0, start = 0
  await page.route('https://i.redd.it/*.png', async route => {
    const index = ids.indexOf(new URL(route.request().url()).pathname.slice(1, -4))
    if (index) requests.push([index, Math.round(performance.now() - start)])
    peak = Math.max(peak, ++active)
    await new Promise(resolve => void setTimeout(resolve, index < 3 ? 50 : 220))
    await route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body })
    active--
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const firstFive = Promise.all(ids.slice(1, 6).map(id => page.waitForResponse('**/' + id + '.png')))
  start = performance.now()
  await page.locator('#card-0 .img').tap()
  await firstFive
  t.diagnostic(JSON.stringify({ firstFiveMs: Math.round(performance.now() - start), peak, requests }))
  await page.waitForFunction(() => performance.getEntriesByType('resource').some(e => e.name.endsWith('/fast8.png')))
  assert.deepEqual(requests.map(([index]) => index).sort(), [1, 2, 3, 4, 5, 6, 7, 8])
  assert.equal(peak, 4)
  assert.equal(calls.length, 1)
})

// Linux WebKit can report empty ranges even for a fully delivered local MP4.
// Model a complete short loop only in scenarios that require spare bandwidth.
function bufferedLoop() {
  const proto = HTMLMediaElement.prototype
  const ranges = Object.getOwnPropertyDescriptor(proto, 'buffered')
  Object.defineProperty(proto, 'buffered', {
    configurable: true,
    get() {
      const actual = ranges.get.call(this)
      if (actual.length || this.readyState < 2 || !Number.isFinite(this.duration)) return actual
      return { length: 1, start: () => 0, end: () => this.duration }
    }
  })
}

async function clipSequence(t, setup, names = ['one', 'two', 'three', 'four']) {
  const clips = names.map(phoneClip)
  const { page, open } = await fixture(t, () => [...clips, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const requests = []
  await page.route('**/*.mp4', async route => {
    const name = route.request().url().split('/').pop()
    requests.push(name)
    await new Promise(resolve => { setTimeout(resolve, 160) })
    // Serve whole files. A decoder range read would otherwise look like a second transfer.
    await route.fulfill({
      headers: { 'Accept-Ranges': 'none' },
      path: 'tests/browser/' + (name === 'two.mp4' ? 'white' : 'green') + '.mp4',
      contentType: 'video/mp4'
    })
  })
  const playing = name => page.waitForFunction(name => {
    const node = document.querySelector('.player video')
    return node?.src.endsWith(name + '.mp4') && !node.paused && node.readyState >= 2
  }, name)
  if (setup) await page.addInitScript(setup)
  await open()
  await page.locator('#card-0 .img').tap()
  await playing('one')
  return { page, requests, playing }
}

test('video predictions ignore browser connection preferences and transfer on swipe', async t => {
  const { page, requests, playing } = await clipSequence(t, () => {
    Object.defineProperty(navigator, 'connection', { value: { saveData: true } })
    const load = HTMLMediaElement.prototype.load
    HTMLMediaElement.prototype.load = function () {
      if (this.src.endsWith('two.mp4')) window.predicted = this
      return load.call(this)
    }
  })
  await page.waitForFunction(() => window.predicted?.readyState >= 2)
  await dragViewer(page, [180, 560], [180, 180])
  await playing('two')
  assert.ok(await page.locator('.player video').evaluate(node => node === window.predicted))
  assert.equal(requests.filter(name => name === 'two.mp4').length, 1)
})

for (const paused of [false, true]) test('[A4 A6] capture the last video frame before changing its play state, paused=' + paused, async t => {
  const { page, open } = await fixture(t, () => [phoneClip('one'), phoneClip('two'), ...rows(40)], true)
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:sound', '1')
    const proto = HTMLMediaElement.prototype, load = proto.load
    proto.load = function () {
      if (this.src.endsWith('two.mp4')) window.nextClip = this
      return load.call(this)
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => window.nextClip?.readyState >= 2 && document.querySelector('.player video')?.currentTime > 0.2)
  if (paused) await page.getByRole('button', { name: '暂停', exact: true }).tap()
  await page.evaluate(() => {
    const previous = document.querySelector('.player video')
    const trace = window.transfer = []
    const ctx = CanvasRenderingContext2D.prototype, draw = ctx.drawImage
    ctx.drawImage = function (node, ...args) {
      if (node === previous) trace.push(['capture', node.paused])
      return draw.call(this, node, ...args)
    }
    // The old host still owns the video when the handoff releases its
    // source. Waiting for reactive unmount can block the next preview.
    const remove = previous.removeAttribute
    previous.removeAttribute = function (name) {
      if (name === 'src') trace.push(['release', this.paused, this.isConnected])
      return remove.call(this, name)
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (this === window.nextClip) trace.push(['play', previous.paused, previous.hasAttribute('src')])
      if (this === previous) trace.push(['restarted'])
      return play.call(this)
    }
  })
  await dragViewer(page, [180, 560], [180, 180])
  await page.waitForFunction(() => window.nextClip === document.querySelector('.player video') && window.nextClip.currentTime > 0.1)
  assert.deepEqual(await page.evaluate(() => window.transfer),
    [['capture', paused], ['release', true, true], ['play', true, false]])
})

test('continuous video swipes reuse the second prediction and keep a reverse preview', async t => {
  const { page, requests, playing } = await clipSequence(t, bufferedLoop, ['one', 'two', 'three', 'four', 'five'])
  await page.waitForTimeout(800)
  const before = requests.slice()
  await dragViewer(page, [180, 560], [180, 180])
  await playing('two')
  const start = performance.now()
  await dragViewer(page, [180, 560], [180, 180])
  await playing('three')
  t.diagnostic(JSON.stringify({ before, requests, thirdSwipeMs: Math.round(performance.now() - start) }))
  assert.ok(before.includes('three.mp4'))
  assert.ok(before.includes('four.mp4'))
  assert.ok(!before.includes('five.mp4'))
  assert.equal(requests.filter(name => name === 'three.mp4').length, before.filter(name => name === 'three.mp4').length)
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(200) })
  await layer.dispatchEvent('touchmove', { touches: point(520) })
  await page.waitForSelector('.page canvas.slide')
  await layer.dispatchEvent('touchend', { changedTouches: point(520) })
  await playing('two')
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
})

test('advancing playback with no reported ranges prepares one playable neighbour before the swipe', async t => {
  const { page, requests, playing } = await clipSequence(t, () => {
    const proto = HTMLMediaElement.prototype
    const ranges = Object.getOwnPropertyDescriptor(proto, 'buffered')
    Object.defineProperty(proto, 'buffered', {
      configurable: true,
      get() { return this.src.endsWith('one.mp4') ? { length: 0 } : ranges.get.call(this) }
    })
    const load = proto.load
    proto.load = function () {
      if (this.src.endsWith('two.mp4')) window.predicted = this
      return load.call(this)
    }
  })
  await page.waitForFunction(() => window.predicted?.readyState >= 2)
  assert.deepEqual(requests, ['one.mp4', 'two.mp4'])
  await dragViewer(page, [180, 560], [180, 180])
  await playing('two')
  assert.ok(await page.locator('.player video').evaluate(node => node === window.predicted))
  assert.equal(requests.filter(name => name === 'two.mp4').length, 1)
})

test('[A6] a starved current video defers predictions until playback recovers', async t => {
  const { page, requests } = await clipSequence(t, () => {
    const original = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'buffered')
    Object.defineProperty(HTMLMediaElement.prototype, 'buffered', {
      configurable: true,
      get() { return this.src.endsWith('one.mp4') ? { length: 0 } : original.get.call(this) }
    })
    // Stall after the player handles its first playing event, before another
    // frame can authorize a prediction while the test runner regains control.
    document.addEventListener('loadeddata', ({ target }) => {
      if (!target.src.endsWith('one.mp4')) return
      target.addEventListener('playing', () => {
        target.dispatchEvent(new Event('waiting'))
        window.starved = true
      }, { once: true })
    }, true)
    window.recover = () => Object.defineProperty(HTMLMediaElement.prototype, 'buffered', original)
  })
  await page.waitForFunction(() => window.starved)
  await page.waitForTimeout(500)
  assert.deepEqual(requests, ['one.mp4'])
  const next = page.waitForRequest('**/two.mp4')
  await page.locator('.player video').evaluate(node => {
    window.recover()
    node.dispatchEvent(new Event('playing'))
  })
  await next
})

test('a waiting event releases an unfinished prediction and a late response cannot reopen the viewer', async t => {
  const { page, requests } = await clipSequence(t, () => {
    // Stall as soon as the prediction starts. A later stall may find the
    // prediction finished and the third clip already requested.
    let playing = false
    const stall = () => queueMicrotask(() => {
      if (playing && window.predicted) document.querySelector('.player video').dispatchEvent(new Event('waiting'))
    })
    document.addEventListener('playing', () => { playing = true; stall() }, true)
    const load = HTMLMediaElement.prototype.load
    HTMLMediaElement.prototype.load = function () {
      if (this.src.endsWith('two.mp4')) {
        window.predicted = this
        stall()
      }
      return load.call(this)
    }
  })
  await page.waitForFunction(() => window.predicted && !window.predicted.hasAttribute('src'))
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForTimeout(350)
  assert.equal(await page.locator('.player, .overlay').count(), 0)
  assert.ok(!requests.includes('three.mp4'))
})

test('[A4 A6] a mixed album and video round trip preserves the selected image and the returning clip frame', async t => {
  const { page, open, calls } = await albumFixture(t, true, () => [colorsAlbum(), phoneClip('white'), ...rows(40)])
  await page.setViewportSize({ width: 390, height: 844 })
  let loads = 0
  await page.route('**/white.mp4', route => {
    loads++
    return route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.getByText('图集 1/2').waitFor()
  await dragViewer(page, [320, 410], [70, 410])
  await page.getByText('图集 2/2').waitFor()
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(550) })
  await layer.dispatchEvent('touchmove', { touches: point(150) })
  await page.waitForSelector('.page canvas.slide')
  const before = loads
  await layer.dispatchEvent('touchend', { changedTouches: point(150) })
  const playing = () => page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2)
  await playing()
  assert.equal(loads, before)
  await dragViewer(page, [180, 550], [180, 150])
  await page.waitForSelector('[data-photo].visible')
  await layer.dispatchEvent('touchstart', { touches: point(150) })
  await layer.dispatchEvent('touchmove', { touches: point(550) })
  await page.waitForSelector('.page canvas.slide')
  await layer.dispatchEvent('touchend', { changedTouches: point(550) })
  await playing()
  await dragViewer(page, [180, 150], [180, 550])
  await page.getByText('图集 2/2').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await checkPixels(page, [{ x: 80, y: 422, rgb: [0, 255, 0] }])
  assert.equal(calls.length, 1)
})

for (const sound of [false, true]) {
  test('rapid swipe starts the next clip before the current response and reuses it, sound=' + sound, async t => {
    const { page, open } = await fixture(t, () => [phoneClip('one'), phoneClip('two'), phoneClip('three'), ...rows(40)], true)
    await page.setViewportSize({ width: 390, height: 844 })
    if (sound) await page.addInitScript(() => localStorage.setItem('redditMatrix:sound', '1'))
    const gate = Promise.withResolvers()
    t.after(() => gate.resolve())
    const requests = []
    await page.route('**/*.mp4', async route => {
      const file = route.request().url().split('/').pop()
      requests.push(file)
      if (file === 'one.mp4') await gate.promise
      await route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' })
    })
    await open()
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('video[src$="one.mp4"]', { state: 'attached' })
    const layer = page.locator('.overlay')
    const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    for (const name of ['two.mp4', 'three.mp4']) {
      await layer.dispatchEvent('touchstart', { touches: point(550) })
      await layer.dispatchEvent('touchmove', { touches: point(240) })
      await page.waitForSelector('.page canvas.slide')
      const before = requests.filter(file => file === name).length
      assert.ok(before > 0)
      await layer.dispatchEvent('touchend', { changedTouches: point(240) })
      await page.waitForFunction(name => {
        const node = document.querySelector('.player video')
        return node?.src.endsWith(name) && !node.paused && node.readyState >= 2
      }, name)
      assert.equal(requests.filter(file => file === name).length, before)
      assert.equal(await page.locator('.player video').evaluate(node => node.muted), !sound)
    }
    gate.resolve()
    await afterPaint(page)
    assert.equal(await page.locator('.player video[src$="three.mp4"]').count(), 1)
  })
}

test('a failed neighbour retries while viewing and is ready before release', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('one'), phoneClip('two'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/one.mp4', route => route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' }))
  let failed = true
  let successfulRequests = 0
  await page.route('**/two.mp4', route => {
    if (failed) return route.abort()
    successfulRequests++
    return route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  const first = page.waitForRequest('**/two.mp4')
  await page.locator('#card-0 .img').tap()
  await first
  await page.waitForTimeout(150)
  failed = false
  await page.waitForResponse('**/two.mp4')
  // Response headers do not mean the neighbour has a decoded frame.
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(550) })
  await layer.dispatchEvent('touchmove', { touches: point(150) })
  await page.waitForSelector('.page canvas.slide')
  const before = successfulRequests
  await layer.dispatchEvent('touchend', { changedTouches: point(150) })
  await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('two.mp4'))
  await checkPixels(page, [{ x: 80, y: 422, rgb: [255, 255, 255] }])
  assert.equal(successfulRequests, before)
})

test('[A6] a second swipe takes over a pending prediction even when the middle clip hangs', async t => {
  const clips = ['one', 'two', 'three'].map(phoneClip)
  const { page, open } = await fixture(t, () => [...clips, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  let third = 0
  await page.route('**/*.mp4', async route => {
    const url = route.request().url()
    if (url.endsWith('two.mp4')) return
    if (url.endsWith('three.mp4')) {
      third++
      await gate.promise
    }
    await route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' })
  })
  await page.addInitScript(bufferedLoop)
  await open()
  const predicted = page.waitForRequest('**/three.mp4')
  const second = page.waitForRequest('**/two.mp4')
  await page.locator('#card-0 .img').tap()
  await second
  await dragViewer(page, [180, 550], [180, 150])
  await predicted
  await page.waitForSelector('.player video[src$="two.mp4"]', { state: 'attached' })
  await dragViewer(page, [180, 550], [180, 150])
  gate.resolve()
  await page.waitForFunction(() => {
    const video = document.querySelector('.player video')
    return video?.src.endsWith('three.mp4') && video.readyState >= 2 && !video.paused
  })
  assert.equal(third, 1)
})

test('[A6] an animated video swipe counts visible waiting only after settling and drops stale feedback', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('one'), phoneClip('two'), phoneClip('three'), ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/*.mp4', async route => {
    const path = route.request().url()
    if (path.endsWith('two.mp4')) await gate.promise
    if (path.endsWith('three.mp4')) return
    await route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.evaluate(() => {
    // How long the slide had been still when each spinner appeared.
    window.rings = []
    let still
    new MutationObserver(changes => {
      const moving = document.querySelector('.img-wrap').style.transform
      if (moving) still = undefined
      else still ??= performance.now()
      for (const change of changes) for (const node of change.addedNodes)
        if (node.classList?.contains('clip-spinner')) window.rings.push(still ? performance.now() - still : 0)
    }).observe(document.querySelector('.overlay'), { childList: true, subtree: true, attributeFilter: ['style'] })
  })
  const swipe = async name => {
    await dragViewer(page, [180, 560], [180, 160])
    await page.waitForFunction(name => document.querySelector('.player video')?.src.endsWith(name) &&
      !document.querySelector('.img-wrap').style.transform, name)
  }
  await swipe('two.mp4')
  await afterPaint(page)
  gate.resolve()
  await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2)
  // A slow machine may keep the clip waiting long enough to deserve one.
  const early = await page.evaluate(() => window.rings.splice(0))
  assert.ok(early.length <= 1 && early.every(wait => wait >= 200), early.join())
  await swipe('three.mp4')
  await page.waitForSelector('.clip-spinner')
  const late = await page.evaluate(() => window.rings)
  assert.ok(late.length === 1 && late[0] >= 200, late.join())
  await dragViewer(page, [180, 160], [180, 560])
  await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('two.mp4') &&
    document.querySelector('.player video').readyState >= 2 && !document.querySelector('.img-wrap').style.transform)
  assert.equal(await page.locator('.clip-spinner').count(), 0)
})

test('[A4 A6] cancelling a reverse drag preserves the prepared forward player and its request', async t => {
  const { page, requests, playing } = await clipSequence(t, () => {
    const load = HTMLMediaElement.prototype.load
    HTMLMediaElement.prototype.load = function () {
      if (this.src.endsWith('three.mp4')) window.third = this
      return load.call(this)
    }
  })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await dragViewer(page, [180, 560], [180, 170])
  await playing('two')
  await page.waitForFunction(() => window.third?.readyState >= 2 && !document.querySelector('.img-wrap').style.transform)
  await page.evaluate(() => { window.saved = window.third })
  const count = () => requests.filter(file => file === 'three.mp4').length
  const before = count()
  assert.ok(before > 0)
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(350) })
  await layer.dispatchEvent('touchmove', { touches: point(435) })
  await afterPaint(page)
  await layer.dispatchEvent('touchcancel', {})
  await dragViewer(page, [180, 560], [180, 170])
  await playing('three')
  assert.equal(count(), before)
  assert.ok(await page.evaluate(() => document.querySelector('.player video') === window.saved))
})

test('photo surfaces survive preview, promotion and a cancelled return', async t => {
  const { page, open } = await albumFixture(t, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const overlay = page.locator('.overlay')
  const finger = clientX => [{ clientX, clientY: 400, identifier: 0 }]
  await overlay.dispatchEvent('touchstart', { touches: finger(330) })
  await overlay.dispatchEvent('touchmove', { touches: finger(80) })
  await page.waitForSelector('.page img')
  const preview = await page.locator('.page img').elementHandle()
  await overlay.dispatchEvent('touchend', { changedTouches: finger(80) })
  await page.getByText('图集 2/2').waitFor()
  await page.waitForSelector('[data-photo].visible')
  assert.ok(await preview.evaluate(node => node === document.querySelector('[data-photo]')))
  await overlay.dispatchEvent('touchstart', { touches: finger(80) })
  await overlay.dispatchEvent('touchmove', { touches: finger(140) })
  await overlay.dispatchEvent('touchcancel', { changedTouches: finger(140) })
  await page.waitForSelector('.page', { state: 'detached' })
  assert.ok(await preview.evaluate(node => node === document.querySelector('[data-photo]')))
})

test('[A4 A6] mixed feed prepares a video across two photos and promotes it without a second request', async t => {
  const { page, open, calls } = await fixture(t, () => [phoneClip('start'), ...rows(2), phoneClip('target'), ...rows(40, 'end')], true)
  const requests = []
  await page.addInitScript(() => {
    const load = HTMLMediaElement.prototype.load
    HTMLMediaElement.prototype.load = function () {
      if (this.src.endsWith('target.mp4')) window.mixedTarget ??= this
      return load.call(this)
    }
  })
  await page.route('**/*.mp4', route => {
    requests.push(route.request().url().split('/').pop())
    return route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' })
  })
  await page.addInitScript(bufferedLoop)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => window.mixedTarget?.readyState >= 2)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  for (const title of ['sky0', 'sky1']) {
    await dragViewer(page, [180, 560], [180, 170])
    await page.waitForSelector('[data-photo].visible[alt="' + title + '"]')
  }
  await dragViewer(page, [180, 560], [180, 170])
  await page.waitForFunction(() => document.querySelector('.player video') === window.mixedTarget && !window.mixedTarget.paused)
  assert.deepEqual(requests, ['start.mp4', 'target.mp4'])
  assert.equal(calls.length, 1)
})

test('[A6] a delayed video cover survives release and stays above decoded data until presentation', async t => {
  const next = phoneClip('next')
  next.data.thumbnail = 'https://images.example/delayed.svg'
  const { page, open } = await fixture(t, () => [phoneClip('first'), next, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const cover = Promise.withResolvers()
  const clip = Promise.withResolvers()
  t.after(() => { cover.resolve(); clip.resolve() })
  await page.addInitScript(() => {
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    window.framesHeld = []
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      return request.call(this, (...args) => {
        if (this.src.endsWith('next.mp4') && !window.released) window.framesHeld.push(() => callback(...args))
        else callback(...args)
      })
    }
  })
  await page.route('**/delayed.svg', async route => {
    await cover.promise
    await route.fulfill({ contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="160" height="90"><rect width="160" height="90" fill="blue"/></svg>' })
  })
  await page.route('**/*.mp4', async route => {
    if (route.request().url().endsWith('next.mp4')) await clip.promise
    await route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2 && !document.querySelector('.loading-poster'))
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const layer = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(560) })
  await layer.dispatchEvent('touchmove', { touches: point(200) })
  await page.locator('.page img').evaluate(img => { window.previewCover = img })
  await layer.dispatchEvent('touchend', { changedTouches: point(200) })
  await page.waitForFunction(() => !document.querySelector('.img-wrap').style.transform)
  assert.ok(await page.locator('.loading-poster').evaluate(img => img === window.previewCover))
  await checkPixels(page, [{ x: 80, y: 422, rgb: [26, 28, 32] }])
  cover.resolve()
  await page.locator('.loading-poster').evaluate(img => img.decode())
  clip.resolve()
  await page.waitForFunction(() => window.framesHeld.length && document.querySelector('.player video').readyState >= 2)
  await checkPixels(page, [{ x: 80, y: 422, rgb: [0, 0, 255] }])
  // The first presented frame lifts the player, but the cover stays beneath
  // it until the player presents again on top.
  await page.evaluate(() => window.framesHeld.splice(0).forEach(run => run()))
  await page.waitForFunction(() => !document.querySelector('.img-wrap').classList.contains('covering'))
  await afterPaint(page)
  assert.ok(await page.locator('.loading-poster').evaluate(img => img === window.previewCover))
  await page.evaluate(() => { window.released = true; window.framesHeld.forEach(run => run()) })
  await page.waitForSelector('.loading-poster', { state: 'detached' })
  await checkPixels(page, [{ x: 80, y: 422, rgb: [255, 255, 255] }])
})

test('[A6] late frames cannot clear a newer cover or block a healthy prediction', async t => {
  const clips = [phoneClip('first'), phoneClip('next'), ...rows(40)]
  const { page, open } = await fixture(t, () => clips, true)
  await page.addInitScript(() => {
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    window.lateFrames = []
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      return request.call(this, (...args) => { window.lateFrames.push(() => callback(...args)) })
    }
  })
  const requested = []
  await page.route('**/*.mp4', route => {
    requested.push(route.request().url().split('/').pop())
    if (requested.at(-1) === 'first.mp4')
      return route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' })
  })
  await page.addInitScript(bufferedLoop)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => window.lateFrames.length > 0)
  await page.waitForSelector('.clip-spinner')
  assert.ok(requested.includes('next.mp4'))
  await dragViewer(page, [180, 550], [180, 150])
  await page.waitForSelector('.player video[src$="next.mp4"]', { state: 'attached' })
  await page.evaluate(() => window.lateFrames.forEach(run => run()))
  await afterPaint(page)
  assert.equal(await page.locator('.loading-poster').count(), 1)
  await page.waitForSelector('.clip-spinner')
})

test('?debug=1 counts a painted poster as visible at release before the video arrives', async t => {
  const { page, open } = await fixture(t, () => [...rows(1), phoneClip('next'), ...rows(40, 'other')], true)
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  await page.route('**/*.mp4', async route => {
    await pending
    await route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' })
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  const overlay = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await overlay.dispatchEvent('touchstart', { touches: point(560) })
  await overlay.dispatchEvent('touchmove', { touches: point(200) })
  await page.waitForSelector('.video-cover img.painted')
  await overlay.dispatchEvent('touchend', { changedTouches: point(200) })
  await page.waitForSelector('.loading-poster.painted')
  await page.locator('.brief').tap()
  const live = page.locator('.diagnostics .live')
  const before = await live.getAttribute('title')
  finish()
  assert.match(before, /见 0/)
  await page.getByTitle(/见 0 帧 [0-9]+/).waitFor()
})

test('?debug=1 distinguishes a failed photo switch from an interrupted load', async t => {
  const { page, open } = await fixture(t, () => rows(40), true)
  await page.route('**/sky1.svg', route => route.fulfill({ status: 502, body: '' }))
  let release
  const pending = new Promise(resolve => { release = resolve })
  await page.route('**/sky2.svg', async route => {
    await pending
    await route.fulfill({ status: 502, body: '' })
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('.photo-error')
  await page.locator('.brief').tap()
  assert.match(await page.locator('.brief').innerText(), /失败/)
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('.diagnostics .live')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky3"].visible')
  release()
  await afterPaint(page)
  await page.getByText('查看报告').tap()
  const sheet = page.locator('dialog')
  await sheet.locator('summary').first().waitFor()
  assert.equal(await sheet.locator('details').count(), 3)
  assert.equal(await sheet.locator('summary').filter({ hasText: '失败' }).count(), 1)
  assert.equal(await sheet.locator('summary').filter({ hasText: '已中断' }).count(), 1)
  await sheet.getByText('只看异常').tap()
  // A slow machine also records a wait or a long frame on the other switches,
  // and the filter must keep those. Only unflagged records may disappear.
  await sheet.locator('[aria-pressed=true]').waitFor()
  assert.equal(await sheet.locator('summary').filter({ hasText: '失败' }).count(), 1)
  assert.equal(await sheet.locator('summary:not(:has(.flagged))').count(), 0)
  await page.keyboard.press('Escape')
  assert.doesNotMatch(await page.locator('.diagnostics .live').innerText(), /失败/)
})

test('?debug=1 measures a video switch for the tab without media identifiers', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('first'), phoneClip('next'), ...rows(40)], true)
  await page.route('**/*.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  const viewClip = async () => {
    await open()
    await page.locator('#card-0 .img').tap()
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  }
  await viewClip()
  assert.equal(await page.locator('.diagnostics').count(), 0)
  // A later route without the query keeps measuring in the same tab.
  await page.goto(homeUrl() + 'r/space?debug=1')
  await viewClip()
  const panel = page.locator('.diagnostics')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.getByRole('button', { name: '清屏' }).tap()
  await panel.waitFor({ state: 'hidden' })
  await page.keyboard.press('Escape')
  await panel.getByText('等待换帖').tap()
  await dragViewer(page, [180, 550], [180, 150])
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  await dragViewer(page, [180, 150], [180, 550])
  await panel.getByText('直链 · #2').waitFor()
  await panel.getByText('查看报告').tap()
  await page.locator('dialog').getByText('直链首帧').waitFor()
  assert.equal(await page.locator('dialog details').count(), 2)
  await page.keyboard.press('Escape')
  const text = await panel.innerText() + await panel.locator('.live').getAttribute('title')
  for (const secret of ['first', 'next', 'still', 'images.example', 't3_']) assert.ok(!text.includes(secret), secret)
  await page.goto(homeUrl() + 'r/space?debug=0')
  await viewClip()
  assert.equal(await page.locator('.diagnostics').count(), 0)
})

test('[A1] the feed controls measurement for the current tab across navigation and reload', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('first'), phoneClip('next'), ...rows(40)], true)
  await page.route('**/*.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  const launch = page.getByRole('button', { name: '换帖测量' })
  const toggle = page.getByRole('switch')
  const viewClip = async () => {
    await page.locator('#card-0 .img').tap()
    await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  }
  await open()
  await viewClip()
  assert.equal(await page.locator('.diagnostics').count(), 0)
  await page.keyboard.press('Escape')
  await launch.tap()
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
  await toggle.tap()
  await toggle.tap()
  await toggle.tap()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '回到首页' }).tap()
  await page.fill(homeInput, 'earth')
  await page.press(homeInput, 'Enter')
  await launch.waitFor()
  assert.equal(await launch.getAttribute('aria-label'), '换帖测量，已开启')
  assert.equal(await launch.evaluate(el => getComputedStyle(el, '::after').content), '""')
  await viewClip()
  await page.locator('.diagnostics').getByText('等待换帖').waitFor()
  const other = await page.context().newPage()
  other.setDefaultTimeout(5000)
  await other.goto(homeUrl() + 'r/space')
  await other.getByRole('button', { name: '换帖测量' }).click()
  await other.getByRole('switch', { checked: false }).waitFor()
  await other.close()
  await page.keyboard.press('Escape')
  await page.reload()
  await launch.tap()
  assert.equal(await toggle.getAttribute('aria-checked'), 'true')
  await toggle.tap()
  await page.keyboard.press('Escape')
  assert.equal(await launch.getAttribute('aria-label'), '换帖测量，已关闭')
  assert.equal(await launch.evaluate(el => getComputedStyle(el, '::after').content), 'none')
  await viewClip()
  assert.equal(await page.locator('.diagnostics').count(), 0)
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.goto(homeUrl() + 'r/earth')
  await launch.tap()
  await page.getByRole('switch', { checked: true }).waitFor()
})

test('?debug=1 shows how far an image got before the switch and where its time went', async t => {
  const pic = { data: { name: 't3_pic', title: 'pic', width: 4000, height: 3000, url: 'https://images.example/pic.jpg' } }
  const { page } = await fixture(t, () => [phoneClip('first'), pic, ...rows(40)], true)
  await page.route('**/*.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  const body = greyJpeg(4000, 3000)
  const held = []
  await page.route('https://images.example/pic.jpg', route => { held.push(route) })
  const requested = page.waitForRequest('https://images.example/pic.jpg')
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  await requested
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await dragViewer(page, [180, 550], [180, 150])
  const panel = page.locator('.diagnostics')
  await panel.locator('.brief').tap()
  await page.getByTitle(/^图片 未备 下载中·\d+/).waitFor()
  for (const route of held.splice(0)) await route.fulfill({ contentType: 'image/jpeg', body,
    headers: { 'Access-Control-Allow-Origin': '*', 'Content-Length': String(body.length) } })
  await page.getByTitle(/图 \d+ 原文件 [\d.]+MB·12MP·jpg 下 \d+ 解 \d+（等 \d+ 载 \d+ 算 \d+ 编 \d+）/).waitFor()
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  // Fit detail can finish before the tap. Check the actual 1:1 patch in either case.
  await page.getByTitle(/细节 分块 (首 )?\d+/).waitFor()
  await panel.getByText('查看报告').tap()
  await page.locator('dialog summary').first().tap()
  await page.locator('dialog details p').filter({ hasText: /分块 1:1 .*总 \d+/ }).first().waitFor()
  await page.keyboard.press('Escape')
  const text = await panel.innerText() + await panel.locator('.live').getAttribute('title')
  for (const secret of ['pic', 'images.example', 't3_']) assert.ok(!text.includes(secret), secret)
})

test('?debug=1 reports each completed JPEG patch and excludes a cancelled pan', async t => {
  const width = 12600, height = 12008
  const pic = { data: { name: 't3_pic', title: 'pic', width, height, url: 'https://images.example/pic.jpg' } }
  const { page } = await fixture(t, () => [...rows(1, 'first'), pic, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 699 })
  await page.route(pic.data.url, route => route.fulfill({ contentType: 'image/jpeg', body: greyJpeg(width, height),
    headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.addInitScript(() => {
    window.patchMessages = []
    window.Worker = class extends Worker {
      postMessage(data, ...args) {
        if (data.region) window.patchMessages.push(Object.keys(data).sort())
        if (data.region && window.patchMessages.length === 5) {
          window.pendingPan = true
          window.pendingStrips = data.region.strips
          return
        }
        super.postMessage(data, ...args)
      }
    }
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await dragViewer(page, [180, 550], [180, 150])
  await page.waitForSelector('img[data-region-photo].visible')
  const panel = page.locator('.diagnostics')
  await panel.locator('.brief').tap()
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.getByTitle(/细节 分块 \d+/).waitFor()
  const viewport = page.locator('.img-wrap.zoomed')
  await viewport.evaluate(node => { node.scrollLeft += 300 })
  await page.getByTitle(/共 2/).waitFor()
  await viewport.evaluate(node => { node.scrollTop = node.scrollHeight })
  await page.getByTitle(/共 3/).waitFor()
  await viewport.evaluate(node => { node.scrollTop = 0 })
  await page.getByTitle(/共 4/).waitFor()
  const visible = page.locator('canvas.detail')
  const previous = await visible.getAttribute('style')
  await viewport.evaluate(node => { node.scrollLeft -= 300 })
  await page.waitForFunction(() => window.pendingPan)
  assert.equal(await page.evaluate(() => window.pendingStrips[0].width), 300)
  assert.equal(await visible.getAttribute('style'), previous)
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  await dragViewer(page, [180, 550], [180, 150])
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await page.evaluate(() => {
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined })
    document.execCommand = () => false
  })
  await panel.getByText('复制').tap()
  const report = await page.locator('.manual-copy textarea').inputValue()
  const patches = report.split('\n').filter(line => line.startsWith('  #'))
  assert.equal(patches.length, 4, patches.join('\n'))
  const [first, ...pans] = await page.evaluate(() => window.patchMessages)
  assert.ok(first.includes('file') && first.includes('module'))
  assert.deepEqual(pans, Array(4).fill(['measure', 'region']))
  for (const line of patches) {
    const [, total, out, back] = line.match(/调度 (\d+)（去程 (\d+) 回程 (\d+)）/) ?? []
    assert.ok(Math.abs(Number(total) - Number(out) - Number(back)) <= 1, line)
    assert.match(line, /像素 \d+ 绘制 \d+/)
  }
  assert.match(patches[0], /#1 分块 1:1 中心 50%,50% 总 \d+ 原文件 复用 \d+ .*载入 \d+ .*跳行 \d+ .*解码 \d+ .*绘制 \d+ .*索引未命中/)
  assert.match(patches[1], /#2 分块 1:1 .*复用解码器.*索引命中 55\d{2} 行/)
  // A 300 px shift leaves 218 of 390 + 2 * 64 physical columns.
  assert.match(patches[1], /沿用 42%/)
  assert.doesNotMatch(patches[2], /沿用/)
  assert.match(patches[2], /#3 分块 1:1 中心 [\d.]+%,97.1% .*起行 11\d{3} 索引命中 64\d{2} 行/)
  assert.match(patches[3], /#4 分块 1:1 中心 [\d.]+%,2.9% .*起行 0 无需跳行/)
  for (const secret of ['pic.jpg', 'images.example', 't3_']) assert.ok(!report.includes(secret), secret)
  // The cancelled Worker is gone. Reopening the same file needs its source again.
  await page.locator('.manual-copy button').tap()
  await dragViewer(page, [180, 150], [180, 550])
  await page.waitForSelector('img[data-region-photo].visible')
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.getByTitle(/细节 分块 \d+/).waitFor()
  assert.deepEqual(await page.evaluate(() => window.patchMessages.at(-1)), first)
})

test('?debug=1 names why an image could not be read before the browser loaded it', async t => {
  const pic = { data: { name: 't3_pic', title: 'pic', width: 4000, height: 3000, url: 'https://images.example/pic.jpg' } }
  const { page } = await fixture(t, () => [phoneClip('first'), pic, ...rows(40)], true)
  await page.route('**/*.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  const body = greyJpeg(4000, 3000)
  // A host can refuse scripted reads while an <img> still displays the file.
  await page.route('https://images.example/pic.jpg', route => route.request().resourceType() === 'fetch'
    ? route.fulfill({ status: 403 })
    : route.fulfill({ contentType: 'image/jpeg', body }))
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await dragViewer(page, [180, 550], [180, 150])
  await page.locator('.brief').tap()
  await page.getByTitle(/^图片 .*图 \d+ 直读失败 http 403·other 浏览器 \d+/).waitFor()
})

test('measurements copy on a LAN address without the Clipboard API', async t => {
  const { page } = await fixture(t, () => [phoneClip('first'), phoneClip('next'), ...rows(40)], true)
  await page.route('**/*.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await page.addInitScript(() => {
    Object.defineProperty(window, 'isSecureContext', { get: () => false })
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined })
    window.copied = []
    document.addEventListener('copy', () => {
      const field = document.activeElement
      window.copied.push(field.value.slice(field.selectionStart, field.selectionEnd))
    })
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('video')?.readyState >= 2)
  await page.locator('.brief').tap()
  const copy = page.locator('.diagnostics button', { hasText: '复制' })
  await copy.tap()
  await page.getByText('已复制测量结果').waitFor()
  const [report] = await page.evaluate(() => window.copied)
  assert.match(report, /^redditMatrix 换帖测量/)

  // Without a working copy command the report opens for a manual copy,
  // outside the viewer that blocks text selection.
  await page.evaluate(() => { document.execCommand = () => false })
  await copy.tap()
  const field = page.locator('.manual-copy textarea')
  assert.equal(await field.inputValue(), report)
  assert.equal(await page.locator('.overlay .manual-copy').count(), 0)
  assert.deepEqual(await field.evaluate(node => [node.selectionStart, node.selectionEnd]), [0, report.length])
  await page.locator('.manual-copy button').tap()
  assert.equal(await page.locator('.manual-copy').count(), 0)
})

test('photo hint never describes a gallery on a single image or leaks across posts', async t => {
  const { page, open } = await albumFixture(t, true)
  await page.setViewportSize({ width: 320, height: 568 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.locator('.hint').filter({ hasText: '图集' }).waitFor()
  await dragViewer(page, [160, 420], [160, 120])
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  assert.equal(await page.locator('.hint').filter({ hasText: '图集' }).count(), 0)
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
})

test('single photos omit gallery instructions on touch and desktop', async t => {
  for (const touch of [true, false]) {
    const { page, open } = await fixture(t, undefined, touch)
    await open()
    await page.locator('#card-0 .img').click()
    await page.waitForSelector('[data-photo].visible')
    assert.doesNotMatch(await page.locator('.hint').innerText(), /图集/)
  }
})

test('video hints describe playback instead of gallery swipes', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('first'), ...rows(40)], true)
  await page.route('**/*.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').tap()
  await page.locator('.hint').filter({ hasText: '轻点播放或暂停' }).waitFor()
  assert.doesNotMatch(await page.locator('.hint').innerText(), /图集/)
})

test('lightbox more menu keeps copy and the original post reachable', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: value => { window.copied = value } } })
  })
  await open()
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await page.getByRole('button', { name: '更多' }).click()
  await page.getByRole('menuitem', { name: '复制链接' }).click()
  await page.getByText('已复制链接').waitFor()
  assert.equal(await page.evaluate(() => window.copied), 'https://images.example/sky0.svg')
  await page.keyboard.press('c')
  await page.getByRole('button', { name: '更多' }).click()
  const post = page.getByRole('menuitem', { name: '在 Reddit 打开原帖' })
  assert.match(await post.getAttribute('href'), /^https:\/\/www\.reddit\.com\//)
  await page.keyboard.press('Escape')
  assert.equal(await page.locator('.more-menu').count(), 0)
  await page.waitForSelector('[data-photo].visible')
})

test('a second touch on More closes the lightbox menu', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  const more = page.getByRole('button', { name: '更多' })
  await more.tap()
  await page.locator('.more-menu').waitFor()
  assert.equal(await page.locator('.hint:visible').count(), 0)
  assert.equal(await more.getAttribute('aria-expanded'), 'true')
  await more.tap()
  await page.locator('.more-menu').waitFor({ state: 'detached' })
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  await more.tap()
  await page.locator('.more-menu').waitFor()
  await page.locator('[data-photo].visible').tap()
  await page.locator('.more-menu').waitFor({ state: 'detached' })
  // Dismissal consumes the first tap, including its delayed single-tap
  // action. The next tap still hides the controls and another restores them.
  await page.waitForTimeout(410)
  assert.equal(await page.locator('.overlay:not(.chrome-off)').count(), 1)
  await page.locator('[data-photo].visible').tap()
  await page.waitForSelector('.overlay.chrome-off')
  await page.locator('[data-photo].visible').tap()
  await page.waitForSelector('.overlay:not(.chrome-off)')
  await more.tap()
  await page.locator('.more-menu').waitFor()
  assert.equal(await more.getAttribute('aria-expanded'), 'true')
})

test('long album captions show a numeric position without duplicate dots', async t => {
  const { page, open } = await albumFixture(t, true, () => [
    colorsAlbum(['red', 'lime', 'blue', 'pink', 'green', 'orange']), ...rows(40)
  ])
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.getByText('图集 1/6').waitFor()
  assert.equal(await page.locator('.caption .dots').count(), 0)
  assert.equal(await page.locator('.caption .counter').innerText(), '帖子 1 / 41+')
})

test('photo caption anchors survive different titles, metadata, album sizes and reversal', async t => {
  const album = (name, colors) => {
    const { data } = colorsAlbum(colors)
    return { data: { ...data, name: 't3_' + name, url: 'https://www.reddit.com/gallery/' + name } }
  }
  const wide = album('lake', ['blue', 'cyan', 'teal'])
  Object.assign(wide.data, {
    title: 'NorthernLights'.repeat(16), author: 'mountains'.repeat(8),
    score: 34567, num_comments: 128, created_utc: 1700000000
  })
  const items = [colorsAlbum(), ...rows(1), wide,
    album('sun', ['red', 'orange', 'gold', 'pink', 'coral', 'brown']), ...rows(40, 'hill')]
  const { page, open } = await albumFixture(t, true, () => items)
  await page.setViewportSize({ width: 320, height: 568 })
  await open()
  await page.locator('#card-0 .img').tap()
  const measure = async n => {
    await page.locator('.caption .counter').filter({ hasText: '帖子 ' + n + ' /' }).waitFor()
    return page.locator('.overlay .caption').evaluate(el => {
      const rect = selector => el.querySelector(selector)?.getBoundingClientRect()
      const album = rect('.album'), counter = rect('.counter'), dots = rect('.dots')
      const meta = rect('.meta')
      const sameRow = box => !box || (box.top < counter.bottom && box.bottom > counter.top && box.right <= counter.left)
      return {
        post: [counter.right, counter.bottom],
        album: album && [album.left, album.bottom],
        dots: dots && [dots.x + dots.width / 2, dots.y + dots.height / 2],
        titleAbove: !rect('.title') || rect('.title').bottom <= counter.top + 1,
        metadataFits: sameRow(meta) && sameRow(album),
        dotsAbove: !dots || dots.bottom <= rect('.title').top + 1,
        overflow: el.scrollWidth > el.clientWidth
      }
    })
  }
  for (const [width, height] of [[320, 568], [667, 320], [900, 650]]) {
    await page.setViewportSize({ width, height })
    const first = await measure(1)
    await page.keyboard.press('ArrowRight')
    await page.getByText('图集 2/2').waitFor()
    assert.deepEqual(await measure(1), first)
    await page.keyboard.press('ArrowLeft')
    await page.getByText('图集 1/2').waitFor()
    const samples = []
    for (const n of [2, 3, 4, 3, 2, 1]) {
      await page.keyboard.press(samples.length >= 3 ? 'ArrowUp' : 'ArrowDown')
      samples.push(await measure(n))
    }
    for (const sample of samples) {
      assert.deepEqual(sample.post, first.post)
      assert.equal(sample.overflow, false)
      assert.equal(sample.titleAbove, true)
      if (sample.album) assert.deepEqual(sample.album, first.album)
      if (sample.dots) {
        assert.ok(Math.abs(sample.dots[0] - width / 2) < 2, String(sample.dots[0]))
        assert.equal(sample.dotsAbove, true)
      }
      assert.ok(sample.metadataFits)
    }
    assert.equal(samples[0].album, undefined)
    assert.equal(samples[1].dots[0], width / 2)
    assert.equal(samples[2].dots, undefined)
  }
  const before = await measure(1)
  await page.touchscreen.tap(450, 325)
  await page.waitForSelector('.overlay.chrome-off .caption.concealed')
  assert.equal(await page.locator('.overlay .caption').evaluate(el => getComputedStyle(el).opacity), '0')
  await page.touchscreen.tap(450, 325)
  await page.waitForSelector('.overlay:not(.chrome-off) .caption:not(.concealed)')
  assert.deepEqual(await measure(1), before)
})

test('photo and video lightboxes keep the same post information layout', async t => {
  const photo = rows(1)[0]
  Object.assign(photo.data, {
    title: 'NorthernLightsFromTheArcticCircle'.repeat(4),
    author: 'ada', score: 1200, num_comments: 34, created_utc: 1700000000
  })
  const clip = { data: { ...photo.data, name: 't3_clip', title: photo.data.title, url: 'https://images.example/clip.mp4' } }
  const { page, open } = await fixture(t, () => [photo, clip, ...rows(20)], true)
  await page.route('**/clip.mp4', route => route.fulfill({ path: 'tests/browser/green.mp4', contentType: 'video/mp4' }))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.locator('.caption .counter').filter({ hasText: '帖子 1 /' }).waitFor()
  const photoInfo = await page.locator('.overlay .caption').evaluate(el => {
    const title = el.querySelector('.title').getBoundingClientRect()
    const counter = el.querySelector('.counter').getBoundingClientRect()
    const meta = el.querySelector('.meta').getBoundingClientRect()
    return {
      title: el.querySelector('.title').textContent,
      meta: el.querySelector('.meta').textContent.replace(/\s+/g, ' ').trim(),
      counter: el.querySelector('.counter').textContent,
      lines: getComputedStyle(el.querySelector('.title')).webkitLineClamp,
      left: title.left, right: counter.right,
      stacked: meta.bottom <= counter.top,
      height: el.getBoundingClientRect().height
    }
  })
  assert.equal(photoInfo.lines, '2')
  assert.match(photoInfo.meta, /u\/ada/)
  assert.match(photoInfo.meta, /1200/)
  assert.match(photoInfo.meta, /34/)
  await page.keyboard.press('ArrowDown')
  await page.locator('.dock .counter').filter({ hasText: '帖子 2 /' }).waitFor()
  await page.waitForFunction(() => document.querySelector('video')?.duration > 0)
  assert.equal(await page.locator('.overlay .caption').count(), 0)
  const videoInfo = await page.locator('.dock .story').evaluate(el => {
    const title = el.querySelector('.title').getBoundingClientRect()
    const counter = el.querySelector('.counter').getBoundingClientRect()
    const meta = el.querySelector('.meta').getBoundingClientRect()
    return {
      title: el.querySelector('.title').textContent,
      meta: el.querySelector('.meta').textContent.replace(/\s+/g, ' ').trim(),
      counter: el.querySelector('.counter').textContent,
      lines: getComputedStyle(el.querySelector('.title')).webkitLineClamp,
      left: title.left, right: counter.right,
      stacked: meta.bottom <= counter.top,
      height: el.getBoundingClientRect().height,
      overflow: el.scrollWidth > el.clientWidth + 1
    }
  })
  assert.equal(videoInfo.title, photoInfo.title)
  assert.equal(videoInfo.meta, photoInfo.meta)
  assert.equal(videoInfo.counter, photoInfo.counter.replace('帖子 1 /', '帖子 2 /'))
  assert.equal(videoInfo.lines, '2')
  assert.equal(photoInfo.stacked, false)
  assert.equal(videoInfo.stacked, false)
  assert.ok(photoInfo.height < 120, String(photoInfo.height))
  assert.ok(videoInfo.height < 80, String(videoInfo.height))
  assert.equal(videoInfo.overflow, false)
  assert.ok(Math.abs(videoInfo.left - photoInfo.left) < 2, videoInfo.left + ' vs ' + photoInfo.left)
  assert.ok(Math.abs(videoInfo.right - photoInfo.right) < 2, videoInfo.right + ' vs ' + photoInfo.right)
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.locator('.dock .counter').filter({ hasText: '帖子 2 /' }).waitFor()
  const wide = await page.evaluate(() => {
    const photo = document.querySelector('.overlay .caption .counter')
    const video = [...document.querySelectorAll('.overlay .story')].find(node => node.getBoundingClientRect().height > 0)
    return {
      photo: photo?.getBoundingClientRect().right,
      video: video.querySelector('.counter').getBoundingClientRect().right,
      left: video.querySelector('.title').getBoundingClientRect().left
    }
  })
  assert.equal(wide.photo, undefined)
  assert.ok(Math.abs(wide.video - (1280 - 16)) < 2, String(wide.video))
  assert.ok(Math.abs(wide.left - 16) < 2, String(wide.left))
  await page.setViewportSize({ width: 844, height: 390 })
  await page.locator('.dock .counter').filter({ hasText: '帖子 2 /' }).waitFor()
  const land = await page.locator('.dock .story').evaluate(el => ({
    left: el.querySelector('.title').getBoundingClientRect().left,
    right: el.querySelector('.counter').getBoundingClientRect().right
  }))
  assert.ok(Math.abs(land.left - 16) < 2, String(land.left))
  assert.ok(Math.abs(land.right - (844 - 16)) < 2, String(land.right))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.dock .counter').filter({ hasText: '帖子 2 /' }).waitFor()
  const rail = await page.locator('.dock .scrub').boundingBox()
  await page.mouse.move(rail.x + 40, rail.y + rail.height / 2)
  await page.mouse.down()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.dock .story')).opacity === '0')
  await page.mouse.up()
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.dock .story')).opacity === '1')
  await page.locator('.overlay').focus()
  await page.keyboard.press('ArrowUp')
  await page.locator('.caption .counter').filter({ hasText: '帖子 1 /' }).waitFor()
  assert.equal(await page.locator('.caption .counter').innerText(), photoInfo.counter)
})

test('[A1] measurement stays compact, isolates report input and survives closing the viewer', async t => {
  const { page, calls, open } = await fixture(t, () => rows(60), true)
  await page.setViewportSize({ width: 320, height: 568 })
  await open()
  const launch = page.getByRole('button', { name: '换帖测量' })
  const report = page.getByRole('dialog', { name: '换帖测量' })
  await launch.tap()
  await report.getByRole('switch').tap()
  await report.getByRole('button', { name: '关闭报告' }).tap()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  const brief = page.locator('.brief')
  const checkFit = async () => {
    const box = await brief.boundingBox()
    const actions = await page.locator('.top-actions').boundingBox()
    const close = await page.locator('.close-btn').boundingBox()
    assert.equal(box.height, 44)
    assert.ok(box.x >= close.x + close.width && box.x + box.width <= actions.x)
  }
  await brief.waitFor()
  await checkFit()
  await brief.tap()
  await dragViewer(page, [160, 490], [160, 160])
  await page.getByText('图片 · #1').waitFor()
  await dragViewer(page, [160, 490], [160, 160])
  await page.getByText('图片 · #2').waitFor()
  await page.getByText('查看报告').tap()
  await report.getByText('有效 2 / 2').waitFor()
  await page.keyboard.press('ArrowDown')
  await page.mouse.wheel(0, 550)
  await report.getByText('清空记录').tap()
  await report.getByText(/撤销清空/).tap()
  assert.equal(await report.locator('details').count(), 2)
  await page.keyboard.press('Escape')
  await report.waitFor({ state: 'detached' })
  await page.waitForSelector('[data-photo][alt="sky2"].visible')
  await page.getByText('查看报告').tap()
  await report.getByText('有效 2 / 2').waitFor()
  await page.goBack()
  await report.waitFor({ state: 'detached' })
  await page.waitForFunction(() => history.state?.rmLightbox)
  await page.waitForSelector('[data-photo][alt="sky2"].visible')
  await brief.tap()
  await page.setViewportSize({ width: 844, height: 390 })
  await afterPaint(page)
  await checkFit()
  await page.keyboard.press('Escape')
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForSelector('#card-2[data-returned] .img:focus')
  await page.keyboard.press('Home')
  await page.evaluate(() => scrollTo(0, 0))
  await afterPaint(page)
  await launch.tap()
  await report.getByText('有效 2 / 2').waitFor()
  await page.evaluate(() => {
    Object.defineProperty(Navigator.prototype, 'clipboard', { get: () => undefined })
    document.execCommand = () => false
  })
  await report.getByText('复制完整报告').tap()
  const text = await page.locator('.manual-copy textarea').inputValue()
  assert.match(text, /图片 2 次/)
  assert.doesNotMatch(text, /sky[012]|images\.example|t3_/)
  await page.keyboard.press('Escape')
  await report.getByRole('switch').tap()
  await page.keyboard.press('Escape')
  await launch.tap()
  await report.getByRole('switch', { checked: false }).waitFor()
  await report.getByText('有效 2 / 2').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await brief.count(), 0)
  assert.equal(calls.length, 1)
})

test('a late report import cannot reopen a dismissed sheet or replace search', async t => {
  const { page, open } = await fixture(t)
  let release
  const pending = new Promise(resolve => { release = resolve })
  const module = /\/MeasurementReport-[^/]+\.js$/
  await page.route(module, async route => {
    await pending
    await route.continue()
  })
  await open()
  const requested = page.waitForRequest(module)
  await page.getByRole('button', { name: '换帖测量' }).click()
  await requested
  await page.getByText('正在加载… 取消').click()
  await page.getByRole('button', { name: '在版块内搜索' }).click()
  await page.fill('#searchbar', 'moon')
  const loaded = page.waitForResponse(module)
  release()
  await loaded
  await afterPaint(page)
  assert.equal(await page.getByRole('dialog', { name: '换帖测量' }).count(), 0)
  assert.equal(await page.inputValue('#searchbar'), 'moon')
})

test('measurement records a video file error before the first frame without failing the next clip', async t => {
  const { page } = await fixture(t, () => [...rows(1), phoneClip('broken'), phoneClip('working'), ...rows(40, 'more')], true)
  await page.route('**/broken.mp4', route => route.fulfill({ status: 404, body: '' }))
  await page.route('**/working.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await dragViewer(page, [180, 550], [180, 150])
  await page.getByText('视频加载失败').waitFor()
  const brief = page.locator('.diagnostics .brief')
  assert.equal(await brief.innerText(), '加载失败')
  await dragViewer(page, [180, 550], [180, 150])
  await brief.filter({ hasText: /首帧 \d+ ms/ }).tap()
  await page.getByText('查看报告').tap()
  const report = page.getByRole('dialog', { name: '换帖测量' })
  await report.getByText('有效 1 / 2').waitFor()
  assert.match(await report.locator('summary').first().innerText(), /\d+ ms/)
  assert.match(await report.locator('summary').last().innerText(), /失败/)
})

test('[A1] ordinary lightbox skips measurement code and the first measured switch precedes report loading', async t => {
  const { page, open } = await fixture(t, undefined, true)
  const scripts = []
  page.on('request', request => {
    if (request.resourceType() === 'script') scripts.push(new URL(request.url()).pathname)
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  assert.doesNotMatch(scripts.join(' '), /diagnosticTools-|measurement\.svelte-|CopyReport-|MeasurementReport-/)
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.locator('.brief').filter({ hasText: /图片 \d+ ms/ }).waitFor()
  assert.match(scripts.join(' '), /diagnosticTools-/)
  assert.doesNotMatch(scripts.join(' '), /CopyReport-|MeasurementReport-/)
  await page.locator('.brief').tap()
  await page.getByText('图片 · #1').waitFor()
  await page.locator('.diagnostics').getByText('复制').waitFor()
  assert.match(scripts.join(' '), /CopyReport-/)
  assert.doesNotMatch(scripts.join(' '), /MeasurementReport-/)
})

const measurementChunk = /\/diagnosticTools-[^/]+\.js$/

test('Escape cancels a measured tap while the optional chunk is in flight', async t => {
  const { page } = await fixture(t, undefined, true)
  const pending = Promise.withResolvers()
  await page.route(measurementChunk, async route => {
    await pending.promise
    await route.continue()
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  const requested = page.waitForRequest(measurementChunk)
  await page.locator('#card-0 .img').tap()
  await requested
  await page.keyboard.press('Escape')
  const loaded = page.waitForResponse(measurementChunk)
  pending.resolve()
  await (await loaded).finished()
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  assert.equal(await page.evaluate(() => !!history.state?.rmLightbox), false)
  await page.locator('#card-1 .img').tap()
  await page.waitForSelector('.brief')
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky1')
})

test('missing measurement code leaves browsing available', async t => {
  const { page } = await fixture(t, undefined, true)
  await page.route(measurementChunk, route => route.abort())
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.getByText('测量加载失败，本次浏览不计时').waitFor()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('.brief').count(), 0)
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => history.state.rmLightbox === 't3_sky1')
})

for (const timing of ['before', 'after', 'reverse']) test('[A6] releasing the rail at its preview position keeps the pending frame, ' + timing, async t => {
  const page = await tonePlayer(t, false)
  const video = page.locator('.player video')
  const rail = page.getByRole('slider', { name: '播放进度' })
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  await page.getByRole('button', { name: '暂停', exact: true }).tap()
  const reverse = timing === 'reverse'
  const start = await video.evaluate((v, reverse) => {
    const from = v.currentTime, writes = window.positions = []
    let pending = false
    Object.defineProperty(v, 'seeking', { configurable: true, get: () => pending })
    Object.defineProperty(v, 'currentTime', {
      configurable: true, get: () => writes.at(-1) ?? from,
      set(time) {
        writes.push(time)
        pending = true
        v.dispatchEvent(new Event('seeking'))
      }
    })
    window.clockOnly = () => {
      pending = false
      v.dispatchEvent(new Event('seeked'))
    }
    if (reverse) {
      const request = v.requestVideoFrameCallback.bind(v)
      v.requestVideoFrameCallback = fn => {
        const id = request(fn)
        window.previousPicture = () => {
          v.cancelVideoFrameCallback(id)
          fn(performance.now(), { mediaTime: from, presentationTime: performance.now() })
        }
        return id
      }
    }
    window.decodePosition = () => {
      delete v.seeking
      delete v.currentTime
      v.currentTime = writes.at(-1)
    }
    return from
  }, reverse)
  if (reverse) {
    await rail.focus()
    await page.keyboard.press('Shift+ArrowRight')
  }
  const { x, y, width, height } = await rail.boundingBox()
  await page.mouse.move(x + (reverse ? (start + 0.4) / 14 : 0.4) * width, y + height / 2)
  await page.mouse.down()
  await rail.getByText('上移精调').waitFor()
  // WebKit can report seeked on either side of pointerup without
  // changing the picture. Other engines exercise an in-flight preview.
  if (safari && timing === 'before') await page.evaluate(() => window.clockOnly())
  await page.mouse.up()
  await page.mouse.move(2, 150)
  if (safari && timing !== 'before') await page.evaluate(() => window.clockOnly())
  if (reverse) await page.evaluate(() => window.previousPicture())
  await page.locator('.details').getByText('正在定位').waitFor()
  const writes = await page.evaluate(() => window.positions)
  assert.equal(writes.length, reverse ? 2 : 1)
  assert.ok(writes[0] > 5 && writes[0] < 6)
  if (reverse) assert.ok(Math.abs(writes[1] - start - 0.4) < 0.08)
  await page.evaluate(() => window.decodePosition())
  await rail.locator('.preview').waitFor({ state: 'detached' })
  assert.ok(await video.evaluate((v, time) => v.paused && !v.seeking && Math.abs(v.currentTime - time) < 0.08, writes.at(-1)))
})

test('[A6] a playing seek does not rewind after landing while its next frame is delayed', async t => {
  const page = await tonePlayer(t, false, undefined, true)
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => history.state.rmLightbox === 't3_again' &&
    document.querySelector('.player video')?.currentTime > 0.1)
  await page.locator('.brief').tap()
  const result = await page.locator('.player video').evaluate(async v => {
    const writes = []
    let frame, clock = v.currentTime, pending = false
    Object.defineProperty(v, 'currentTime', {
      get: () => clock, set: position => { writes.push(position); clock = position; pending = true }
    })
    Object.defineProperty(v, 'seeking', { get: () => pending })
    v.requestVideoFrameCallback = fn => { frame = fn; return 0 }
    const rail = document.querySelector('.scrub')
    rail.focus()
    rail.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    const target = clock
    pending = false
    v.dispatchEvent(new Event('seeked'))
    // The next frame of a sparse clip arrives after normal forward playback.
    clock += 0.75
    frame(performance.now(), { mediaTime: clock, presentationTime: performance.now() })
    await Promise.resolve()
    return { target, writes, clock, paused: v.paused, seeking: !!rail.querySelector('.preview') }
  })
  assert.deepEqual(result.writes, [result.target])
  assert.equal(result.clock, result.target + 0.75)
  assert.equal(result.seeking, false)
  assert.equal(result.paused, false)
  assert.match(await page.locator('.diagnostics .live').getAttribute('title'), /定位 1 次/)
})

test('[A6] keyboard seeks keep the last play or pause intent until the target frame arrives', async t => {
  const page = await tonePlayer(t, false)
  const video = page.locator('.player video')
  const rail = page.getByRole('slider', { name: '播放进度' })
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  await rail.focus()
  async function keys(...keys) {
    // Run in one turn to keep even a cached frame from arriving between keys.
    const pending = await rail.evaluate(async (node, keys) => {
      for (const key of keys) {
        node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        await Promise.resolve()
      }
      return !!node.querySelector('.preview')
    }, keys)
    assert.ok(pending)
    await rail.locator('.preview').waitFor({ state: 'detached' })
    return video.evaluate(node => node.paused)
  }
  assert.equal(await keys('ArrowRight', ' '), true)
  await page.getByRole('button', { name: '播放', exact: true }).waitFor()
  assert.equal(await keys('ArrowRight', ' ', 'ArrowRight'), false)
  assert.equal(await keys('ArrowLeft', ' ', ' '), false)
  await page.keyboard.press('Space')
  await page.waitForSelector('.paused-mark')
  assert.equal(await keys('ArrowLeft'), true)
})

test('[A6] a missed playing event only restores predictions on buffered progress, ahead of audio', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('tone'), phoneClip('next'), ...rows(40)], true)
  await page.route('**/tone.mp4', serveTone)
  await page.route('**/next.mp4', () => {})
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:sound', '1')
    const proto = HTMLMediaElement.prototype
    const buffered = Object.getOwnPropertyDescriptor(proto, 'buffered')
    Object.defineProperty(proto, 'buffered', {
      get() {
        if (!this.src.endsWith('tone.mp4')) return buffered.get.call(this)
        return { length: 1, start: () => 0, end: () => window.refilled ? this.duration : this.currentTime + 0.1 }
      }
    })
    window.order = []
    const load = proto.load
    proto.load = function () {
      if (this.src.endsWith('next.mp4')) {
        window.order.push('video')
        window.predicted = this
      }
      return load.call(this)
    }
    const fetch = window.fetch
    window.fetch = (...args) => {
      if (String(args[0]).endsWith('tone.mp4')) window.order.push('audio')
      return fetch(...args)
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  const order = await page.locator('.player video').evaluate(async node => {
    const tick = () => new Promise(resolve => { setTimeout(resolve, 0) })
    let position = node.currentTime
    Object.defineProperty(node, 'currentTime', { get: () => position })
    node.dispatchEvent(new Event('waiting'))
    window.refilled = true
    node.dispatchEvent(new Event('timeupdate'))
    await tick()
    const stalled = window.order.slice()
    position += 0.25
    node.dispatchEvent(new Event('timeupdate'))
    await tick()
    const recovered = window.order.slice()
    if (window.predicted) {
      Object.defineProperty(window.predicted, 'readyState', { value: 4 })
      node.dispatchEvent(new Event('progress'))
      await tick()
    }
    return [stalled, recovered, window.order]
  })
  assert.deepEqual(order, [[], ['video'], safari ? ['video', 'audio'] : ['video']])
})

test('[A6] cancelling a drag restores playback and committing the loop tail holds the final frame', async t => {
  const page = await tonePlayer(t, false)
  const video = page.locator('.player video')
  const rail = page.getByRole('slider', { name: '播放进度' })
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  const { x, y, width, height } = await rail.boundingBox()
  const drag = async () => {
    await page.mouse.move(x + width / 2, y + height / 2)
    await page.mouse.down()
    await page.mouse.move(x + width + 2, y + height / 2)
    assert.ok(await video.evaluate(v => v.paused))
  }
  await drag()
  await page.keyboard.press('Escape')
  await page.mouse.up()
  await page.waitForFunction(() => {
    const v = document.querySelector('.player video')
    return v && !v.paused && !v.seeking && v.currentTime < v.duration / 2
  })
  await drag()
  await page.mouse.up()
  await page.mouse.move(100, 100)
  await rail.locator('.preview').waitFor({ state: 'detached' })
  await page.waitForSelector('.paused-mark')
  assert.ok(await video.evaluate(v => v.paused && !v.seeking && v.currentTime >= v.duration - 0.1))
})

for (const paused of [false, true]) {
  test('[A6] cancelling a drag started in the loop tail restores the original intent, paused ' + paused, async t => {
    const page = await tonePlayer(t, false)
    const video = page.locator('.player video')
    const rail = page.getByRole('slider', { name: '播放进度' })
    await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
    if (paused) await page.getByRole('button', { name: '暂停', exact: true }).click()
    const { x, y, width, height } = await rail.boundingBox()
    await page.mouse.move(x + width / 2, y + height / 2)
    // Set the real playback position in the same turn as the press so a slow
    // runner cannot wrap to the next loop before the drag begins.
    await video.evaluate(v => {
      document.addEventListener('pointerdown', () => { v.currentTime = v.duration - 0.09 },
        { capture: true, once: true })
    })
    assert.equal(await video.evaluate(v => v.paused), paused)
    await page.mouse.down()
    await page.mouse.move(x + width / 3, y + height / 2)
    await page.waitForFunction(() => {
      const v = document.querySelector('.player video')
      return v.paused && !v.seeking && v.currentTime < v.duration * 0.8
    })
    await page.keyboard.press('Escape')
    await page.mouse.up()
    await page.mouse.move(100, 100)
    await rail.locator('.preview').waitFor({ state: 'detached' })
    assert.equal(await video.evaluate(v => v.paused), paused)
    if (paused) assert.ok(await video.evaluate(v => v.currentTime >= v.duration - 0.1))
  })
}

test('[A1 A3 A6 A7] short landscape keeps video controls and concurrent feedback separate', async t => {
  const tone = phoneClip('tone')
  Object.assign(tone.data, {
    title: 'Moonrise above the mountain range just before sunset, as seen from the edge of the lake',
    author: 'sky_observer', score: 34567, num_comments: 128, created_utc: Date.now() / 1000 - 2800
  })
  const { page, calls } = await fixture(t, n => n === 1 ? [rows(1)[0], tone] : 502, true)
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['moon']))
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw Error('blocked') } } })
  })
  await page.setViewportSize({ width: 568, height: 320 })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  await page.keyboard.press('/')
  await page.getByRole('button', { name: '清除全部' }).tap()
  await page.keyboard.press('Escape')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('.hint.edge-notice')
  await page.locator('.brief').tap()
  await page.waitForSelector('.diagnostics .live')
  await page.waitForSelector('.scrub[tabindex="0"]')
  await page.keyboard.press('c')
  await page.getByText('复制失败', { exact: false }).waitFor()
  const active = ['.diagnostics section', '.hint.edge-notice', '.toast.viewer', '.story .info', '.details .playback-tools']
  await assertSeparated(page, active)
  await page.setViewportSize({ width: 320, height: 568 })
  await assertSeparated(page, active)
  await page.getByRole('button', { name: '撤销' }).tap()
  await page.getByRole('button', { name: '查看报告' }).tap()
  await page.getByRole('button', { name: '关闭报告' }).waitFor()
  assert.equal(calls.length, 2)
})

test('[A6 A7] the paging ring paints over a held video cover and survives clean mode', async t => {
  const pending = Promise.withResolvers()
  const firstFrame = Promise.withResolvers()
  t.after(() => { firstFrame.resolve(); pending.resolve([]) })
  const { page, open, calls } = await fixture(t, n => n === 1 ? [phoneClip('tone')] : pending.promise, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/tone.mp4', async route => {
    await firstFrame.promise
    await serveTone(route)
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('.clip-spinner')
  async function checkRing() {
    const ring = page.locator('.edge-spinner .btn-spinner')
    await ring.waitFor()
    assert.equal(await ring.count(), 1)
    const clip = await ring.boundingBox()
    assert.ok(clip.y > 420 && clip.y + clip.height <= 844)
    const shown = await page.screenshot({ clip })
    await ring.evaluate(el => { el.style.visibility = 'hidden' })
    const hidden = await page.screenshot({ clip })
    await ring.evaluate(el => el.style.removeProperty('visibility'))
    assert.ok(!shown.equals(hidden), 'the cover or clean toolbar hid the pagination feedback')
  }
  await checkRing()
  await page.keyboard.press('f')
  await page.waitForSelector('.overlay .dock[inert]', { state: 'attached' })
  await checkRing()
  firstFrame.resolve()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  await page.waitForSelector('.clip-spinner', { state: 'detached' })
  await checkRing()
  await page.keyboard.press('f')
  await page.waitForSelector('.dock:not([inert]) .edge-spinner')
  await checkRing()
  pending.resolve([])
  await page.locator('.edge-spinner').waitFor({ state: 'detached' })
  assert.equal(calls.length, 2)
})

// Simulate callbacks already queued for delivery before cancellation.
// Pausing delivery, rather than playback, keeps the actual decoded surfaces.
function holdWhiteFrames() {
  const request = HTMLVideoElement.prototype.requestVideoFrameCallback
  window.held = []
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
    if (!this.src.endsWith('white.mp4') || window.presentWhite) return request.call(this, callback)
    window.held.push({ node: this, deliver: () => callback(performance.now(), { mediaTime: this.currentTime }) })
    return 0
  }
}

for (const fallback of [true, false]) {
  test('[A1 A4 A6] an obsolete frame cannot finish a measurement after ' + (fallback ? 'sound fallback' : 'returning to the same post'), async t => {
    const { page } = await fixture(t, () => [phoneClip('first'), phoneClip('white'), ...rows(40)], true)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.route('**/*.mp4', route => route.fulfill({
      path: 'tests/browser/' + (route.request().url().endsWith('white.mp4') ? 'white' : 'green') + '.mp4',
      contentType: 'video/mp4'
    }))
    await page.addInitScript(holdWhiteFrames)
    if (fallback) await page.addInitScript(() => {
      localStorage.setItem('redditMatrix:sound', '1')
      const play = HTMLMediaElement.prototype.play
      HTMLMediaElement.prototype.play = function () {
        window.authorized ??= this
        if (!this.muted && this !== window.authorized) return new Promise((_, reject) => {
          window.deny = () => reject(new DOMException('denied', 'NotAllowedError'))
        })
        return play.call(this)
      }
    })
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').tap()
    await page.getByText('等待换帖').waitFor()
    await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
    const panel = page.locator('.overlay')
    const at = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    await panel.dispatchEvent('touchstart', { touches: at(560) })
    await panel.dispatchEvent('touchmove', { touches: at(250) })
    await page.waitForSelector('.page canvas.slide')
    await panel.dispatchEvent('touchend', { changedTouches: at(250) })
    await page.waitForFunction(() => window.held.some(h => h.node === document.querySelector('.player video')))
    assert.equal(await page.evaluate(() => window.held.length), 1)
    await page.evaluate(() => { window.old = window.held.splice(0) })
    if (fallback) {
      await page.evaluate(() => window.deny())
      await page.waitForFunction(() => document.querySelector('.player video') === window.authorized)
    } else {
      await page.keyboard.press('ArrowUp')
      await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('first.mp4'))
      await page.keyboard.press('ArrowDown')
    }
    await page.waitForFunction(() => window.held.some(h =>
      h.node === document.querySelector('.player video') && h.node.readyState >= 2))
    assert.equal(await page.evaluate(() => window.held.filter(h => h.node === document.querySelector('.player video')).length), 1)
    await page.evaluate(() => window.old.forEach(frame => frame.deliver()))
    await afterPaint(page)
    assert.equal(await page.locator('.brief').innerText(), '等待首帧')
    assert.equal(await page.locator('.img-wrap.covering').count(), 1)
    await page.evaluate(() => {
      window.presentWhite = true
      window.held.forEach(frame => frame.deliver())
    })
    await page.locator('.brief').filter({ hasText: /首帧 \d+ ms/ }).tap()
    await page.getByText('直链 · #' + (fallback ? 1 : 3)).waitFor()
    await page.goBack()
    await page.waitForSelector('#card-1 .img:focus')
    await page.goForward()
    await page.getByText('等待换帖').tap()
    await page.keyboard.press('ArrowUp')
    await page.getByText('直链 · #' + (fallback ? 2 : 4)).waitFor()
  })
}

for (const size of [[320, 568], [568, 320]]) {
  test('[A4 A6] a refused muted start before data offers a reachable play button at ' + size.join('x'), async t => {
    const { page, open, calls } = await fixture(t, () => [phoneClip('tone'), ...rows(50)], true)
    await page.setViewportSize({ width: size[0], height: size[1] })
    const gate = Promise.withResolvers()
    t.after(() => gate.resolve())
    await page.route('**/tone.mp4', async route => { await gate.promise; await serveTone(route) })
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      window.starts = 0
      HTMLMediaElement.prototype.play = function () {
        window.starts++
        if (window.starts < 3) return Promise.reject(new DOMException('denied', 'NotAllowedError'))
        return play.call(this)
      }
    })
    await open()
    await page.locator('#card-0 .img').tap()
    const play = page.getByRole('button', { name: '点按播放', exact: true })
    await page.waitForFunction(() => window.starts > 0)
    await afterPaint(page)
    assert.equal(await play.count(), 1)
    assert.equal(await page.locator('.img-wrap.covering').count(), 1)
    assert.ok(await play.evaluate(button => {
      const { x, y, width, height } = button.getBoundingClientRect()
      return height >= 44 && width >= 44 && button.contains(document.elementFromPoint(x + width / 2, y + height / 2))
    }))
    await play.tap()
    await page.waitForFunction(() => window.starts === 2)
    await play.waitFor()
    assert.equal(await page.locator('.clip-spinner').count(), 0)
    await play.tap()
    await page.waitForSelector('.clip-spinner')
    assert.equal(await play.count(), 0)
    gate.resolve()
    await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.25)
    await page.waitForSelector('.loading-poster, .clip-spinner', { state: 'detached' })
    assert.equal(await page.evaluate(() => window.starts), 3)
    assert.equal(calls.length, 1)
  })
}

test('[A6] a stall after reveal keeps the frame, then a real advance or user pause clears the wait', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('tone'), ...rows(50)], true)
  await page.route('**/tone.mp4', serveTone)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2 && !document.querySelector('.loading-poster'))
  const video = page.locator('.player video')
  await video.evaluate(v => {
    // Stop the native clock, then expose a deterministic, still-playing stalled element.
    v.pause()
    Object.defineProperties(v, {
      currentTime: { configurable: true, writable: true, value: 1 },
      readyState: { configurable: true, writable: true, value: 2 },
      paused: { configurable: true, value: false }
    })
    v.dispatchEvent(new Event('waiting'))
  })
  const ring = page.getByRole('status', { name: '正在缓冲' })
  await ring.waitFor()
  assert.equal(await page.locator('.loading-poster, .paused-mark').count(), 0)
  await video.evaluate(v => {
    v.readyState = 4
    v.dispatchEvent(new Event('progress'))
    v.dispatchEvent(new Event('timeupdate'))
  })
  await afterPaint(page)
  assert.equal(await ring.count(), 1)
  await video.evaluate(v => { v.currentTime += 0.25; v.dispatchEvent(new Event('timeupdate')) })
  await ring.waitFor({ state: 'detached' })
  await video.evaluate(v => v.dispatchEvent(new Event('waiting')))
  await ring.waitFor()
  await page.keyboard.press('Space')
  await ring.waitFor({ state: 'detached' })
  await video.evaluate(v => { delete v.paused; delete v.readyState; delete v.currentTime })
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('.clip-spinner').count(), 0)
})

test('[A3 A6] the waiting cover cannot hide active playback buttons or the seek bar', async t => {
  const { page, open, calls } = await fixture(t, () => [phoneClip('tone'), ...rows(40)], true)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/tone.mp4', async route => { await gate.promise; await serveTone(route) })
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      HTMLMediaElement.prototype.play = play
      return Promise.reject(new DOMException('blocked', 'NotAllowedError'))
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const resume = page.getByRole('button', { name: '点按播放' })
  await resume.waitFor()
  await page.waitForSelector('.img-wrap.covering .loading-poster.painted')
  // The poster ignores pointer events. Hit testing alone passes even if it
  // paints over the buttons. Compare each surface against the static poster.
  for (const selector of ['.details > button', '.playback-tools .speed span', '[data-playback-action="sound"] svg', '.scrub .line']) {
    const control = page.locator(selector)
    const clip = await control.boundingBox()
    assert.ok(clip && clip.height > 0)
    const shown = await page.screenshot({ clip })
    await control.evaluate(el => { el.style.visibility = 'hidden' })
    const hidden = await page.screenshot({ clip })
    await control.evaluate(el => el.style.removeProperty('visibility'))
    assert.ok(!shown.equals(hidden), 'poster obscured ' + selector)
  }
  const layer = page.locator('.video-gestures')
  const point = clientX => [{ clientX, clientY: 422, identifier: 0 }]
  await layer.dispatchEvent('touchstart', { touches: point(60) })
  await layer.dispatchEvent('touchmove', { touches: point(220) })
  await page.locator('.overlay .dock').waitFor({ state: 'hidden' })
  await layer.dispatchEvent('touchcancel', { changedTouches: point(220) })
  await resume.waitFor()
  await page.locator('.overlay .dock').waitFor()
  assert.equal(await page.locator('.img-wrap.covering .loading-poster.painted').count(), 1)
  await page.setViewportSize({ width: 568, height: 320 })
  await assertSeparated(page, ['.resume-video', '.story .info', '.details .playback-tools'])
  await page.getByRole('button', { name: '打开声音' }).tap()
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  await page.getByRole('button', { name: '播放', exact: true }).tap()
  await resume.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '暂停', exact: true }).tap()
  await resume.waitFor()
  await resume.tap()
  gate.resolve()
  await page.waitForFunction(() => {
    const video = document.querySelector('.player video')
    return video && !video.paused && video.currentTime > 0.2 && video.playbackRate === 1.5 &&
      !document.querySelector('.img-wrap.covering,.clip-spinner,.resume-video')
  })
  assert.equal(await page.getByRole('button', { name: '静音' }).count(), 1)
  assert.equal(calls.length, 1)
})

test('[A1 A3 A6 A7] a blocked clip leaves space for pagination, readings and large captions', async t => {
  const next = Promise.withResolvers()
  const media = Promise.withResolvers()
  t.after(() => { next.resolve([]); media.resolve() })
  const clip = phoneClip('tone')
  Object.assign(clip.data, {
    title: 'Moonrise above the mountain range just before sunset, as seen from the edge of the lake',
    author: 'sky_observer', score: 34567, num_comments: 128, created_utc: Date.now() / 1000 - 2800
  })
  const { page, calls } = await fixture(t, n => n === 1 ? [rows(1)[0], clip] : next.promise, true)
  await page.route('**/tone.mp4', async route => { await media.promise; await serveTone(route) })
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:sound', '1')
    HTMLMediaElement.prototype.play = () => Promise.reject(new DOMException('blocked', 'NotAllowedError'))
  })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.locator('.brief').tap()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('.resume-video button')
  await page.waitForSelector('.img-wrap.covering .loading-poster.painted')
  const items = ['.resume-video button', '.edge-spinner .btn-spinner', '.story .title',
    '.story .meta', '.story .counter', '.details .playback-tools']
  for (const [width, height] of [[568, 320], [320, 568]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(() => { document.documentElement.style.fontSize = '32px' })
    await assertSeparated(page, [...items, '.diagnostics section'])
    await page.locator('.brief').tap()
    await assertSeparated(page, items)
    await page.locator('.brief').tap()
  }
  next.resolve([])
  await page.waitForSelector('.edge-spinner', { state: 'detached' })
  assert.equal(await page.locator('.resume-video button').count(), 1)
  assert.equal(calls.length, 2)
})

test('[A6] pausing before data supersedes a pending play and keeps a one-tap route back', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('tone'), ...rows(50)], true)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/tone.mp4', async route => { await gate.promise; await serveTone(route) })
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (window.rejectOld) return play.call(this)
      window.initial = this
      return new Promise((_, reject) => {
        window.rejectOld = () => reject(new DOMException('late', 'NotAllowedError'))
      })
    }
  })
  await open()
  await page.locator('#card-0 .img').tap()
  const resume = page.getByRole('button', { name: '点按播放' })
  await page.waitForSelector('.clip-spinner')
  await page.keyboard.press('Space')
  await resume.waitFor()
  assert.equal(await page.locator('.clip-spinner').count(), 0)
  await page.keyboard.press('f')
  await resume.waitFor({ state: 'detached' })
  await page.touchscreen.tap(450, 325)
  await resume.waitFor()
  await resume.tap()
  gate.resolve()
  await page.waitForFunction(() => window.initial.currentTime > 0.25)
  const before = await page.evaluate(() => { window.rejectOld(); return window.initial.currentTime })
  await page.waitForFunction(time => window.initial.currentTime > time + 0.25, before)
  assert.equal(await resume.count(), 0)
  assert.ok(await page.locator('.player video').evaluate(v => v === window.initial && !v.paused))
})

for (const error of ['AbortError', 'UnknownError', 'NotSupportedError']) {
  test('[A6] a current play failure can recover without automatic reload: ' + error, async t => {
    const { page, open } = await fixture(t, () => [phoneClip('tone'), ...rows(50)], true)
    await page.route('**/tone.mp4', serveTone)
    await page.addInitScript(name => {
      const play = HTMLMediaElement.prototype.play
      window.commands = 0
      HTMLMediaElement.prototype.play = function () {
        if (window.commands++ === 0) {
          window.original = this
          return Promise.reject(new DOMException('test failure', name))
        }
        return play.call(this)
      }
    }, error)
    await open()
    await page.locator('#card-0 .img').tap()
    const reload = error === 'NotSupportedError'
    const action = page.getByRole('button', { name: reload ? '重新加载' : '点按播放', exact: true })
    await action.waitFor()
    assert.equal(await page.locator('.clip-spinner').count(), 0)
    assert.equal(await page.locator('.detail-error').count(), +reload)
    assert.equal(await page.evaluate(() => window.commands), 1)
    await action.tap()
    await page.waitForFunction(() => window.original.currentTime > 0.2)
    assert.equal(await page.evaluate(() => window.commands), 2)
    assert.equal(await page.locator('.detail-error, .resume-video').count(), 0)
  })
}

test('[A4 A6] a new selection cannot inherit a press on a blocked video', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('a'), phoneClip('b'), ...rows(40)])
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(() => {
    window.commands = []
    HTMLMediaElement.prototype.play = function () {
      window.commands.push(this.src.split('/').at(-1))
      return Promise.reject(new DOMException('denied', 'NotAllowedError'))
    }
  })
  await open()
  await page.locator('#card-0 .img').click()
  const play = page.getByRole('button', { name: '点按播放' })
  await play.hover()
  await page.mouse.down()
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => window.commands.includes('b.mp4'))
  await play.waitFor()
  await page.mouse.up()
  await afterPaint(page)
  assert.deepEqual(await page.evaluate(() => window.commands), ['a.mp4', 'b.mp4'])
  await play.focus()
  await page.keyboard.press('Enter')
  await page.waitForFunction(() => window.commands.length === 3)
  await play.waitFor()
  assert.deepEqual(await page.evaluate(() => window.commands), ['a.mp4', 'b.mp4', 'b.mp4'])
})

test('[A6] three natural returns through the loop keep the same preloaded neighbours', async t => {
  const clips = ['loop', 'next', 'third', 'fourth'].map(phoneClip)
  const { page, open } = await fixture(t, () => [...clips, ...rows(40)], true)
  const requests = []
  await page.route('**/*.mp4', r => {
    requests.push(new URL(r.request().url()).pathname)
    return serveTone(r)
  })
  await page.addInitScript(() => {
    const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')
    window.assigned = []
    window.wraps = 0
    window.events = []
    Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...src, set(value) {
      if (value.endsWith('.mp4')) window.assigned.push(this)
      src.set.call(this, value)
    } })
    for (const name of ['seeking', 'seeked', 'waiting', 'playing']) document.addEventListener(name, event => {
      const v = event.target
      if (!v.matches?.('.player video')) return
      window.events.push([name, v.readyState, v.seeking, Math.round(v.currentTime * 100)])
      if (name === 'seeked' && v.currentTime < 1) window.wraps++
    }, true)
  })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => {
    const v = document.querySelector('.player video')
    return v?.currentTime > 0.2 && v.buffered.length === 1 && v.buffered.end(0) >= v.duration - 0.05 &&
      ['next', 'third', 'fourth'].every(id => window.assigned.some(n => n.src.endsWith(id + '.mp4')))
  })
  const snapshot = () => page.evaluate(() => ({
    count: window.assigned.length, active: window.assigned.filter(v => v.hasAttribute('src')).length,
    events: window.events
  }))
  const before = await snapshot()
  for (let i = 1; i <= 3; i++) {
    await page.locator('.player video').evaluate(node => { node.currentTime = node.duration - 0.3 })
    await page.waitForFunction(n => window.wraps >= n, i)
    await afterPaint(page)
  }
  const after = await snapshot()
  const evidence = JSON.stringify({ before, after, requests })
  t.diagnostic(`Assignments ${before.count} → ${after.count}, ${requests.length} requests for ${new Set(requests).size} URLs`)
  assert.equal(after.active, 4, evidence)
  assert.equal(after.count, before.count, evidence)
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await page.waitForFunction(() => window.assigned.every(node => !node.hasAttribute('src') && node.paused))
})

for (const last of ['play', 'pause', 'mute', 'pending']) {
  test('[A6] keyboard seek during autoplay recovery respects the latest command, last=' + last, async t => {
    const { page } = await fixture(t, () => [...rows(1), phoneClip('seek'), ...rows(40, 'later')])
    await page.route('**/*.mp4', serveTone)
    await page.addInitScript(pending => {
      localStorage.setItem('redditMatrix:sound', '1')
      const play = HTMLMediaElement.prototype.play
      window.mutes = []
      HTMLMediaElement.prototype.play = function () {
        window.mutes.push(this.muted)
        if (pending && window.mutes.length === 1)
          return new Promise((_, reject) => { window.rejectOld = () => reject(new DOMException('late', 'NotAllowedError')) })
        if (!pending && window.mutes.length <= 2) return Promise.reject(new DOMException('denied', 'NotAllowedError'))
        return play.call(this)
      }
    }, last === 'pending')
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').click()
    await page.locator('.brief').click()
    await page.keyboard.press('ArrowDown')
    if (last !== 'pending') await page.locator('.resume-video button').waitFor()
    const rail = page.getByRole('slider', { name: '播放进度' })
    await page.waitForFunction(() => document.querySelector('.player video')?.readyState >= 2)
    await rail.focus()
    const keys = ['ArrowRight', ...last === 'pending' ? [] : [' '], ...last === 'pause' ? [' '] : [],
      ...last === 'mute' ? ['m', 'm'] : []]
    const seeking = await rail.evaluate(async (node, keys) => {
      for (const key of keys) {
        node.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
        await Promise.resolve()
      }
      return { pending: !!node.querySelector('.preview'), plays: window.mutes.slice() }
    }, keys)
    assert.equal(seeking.pending, true)
    assert.deepEqual(seeking.plays, last === 'pending' ? [false] : [false, true])
    await rail.locator('.preview').waitFor({ state: 'detached' })
    if (last === 'pending') await page.evaluate(() => window.rejectOld())
    await afterPaint(page)
    const result = await page.locator('.player video').evaluate(v => ({
      mutes: window.mutes, paused: v.paused, pref: localStorage.getItem('redditMatrix:sound'), time: v.currentTime
    }))
    assert.equal(result.paused, last === 'pause', JSON.stringify(result))
    assert.ok(result.time >= 0.9)
    assert.equal(result.pref, last === 'mute' ? '0' : '1')
    assert.deepEqual(result.mutes, last === 'pending' ? [false, false] : last === 'pause' ? [false, true] : [false, true, last === 'mute'])
    const text = await page.locator('.diagnostics .live').getAttribute('title')
    if (last === 'play' || last === 'mute') assert.match(text, /手动恢复 1 次/)
    else assert.doesNotMatch(text, /手动恢复/)
  })
}

test('[A4 A6] a short video drag that springs back never toggles play', async t => {
  const page = await tonePlayer(t, false)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  const surface = page.locator('.video-gestures')
  const video = page.locator('.player video')
  const point = dy => [{ identifier: 0, clientX: 195, clientY: 422 - dy }]
  for (const paused of [false, true]) {
    for (const distance of [16, 17, 18, 19]) {
      await surface.dispatchEvent('touchstart', { touches: point(0) })
      await surface.dispatchEvent('touchmove', { touches: point(distance) })
      assert.equal(await video.evaluate(v => v.parentElement.style.top), -distance + 'px')
      await surface.dispatchEvent('touchend', { changedTouches: point(distance) })
      await page.waitForSelector('.img-wrap:not(.moving)')
      assert.equal(await video.evaluate(v => v.paused), paused)
      assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_tone')
    }
    await page.touchscreen.tap(195, 422)
    await page.waitForFunction(paused => document.querySelector('.player video').paused !== paused, paused)
  }
  await dragViewer(page, [195, 422], [195, 334])
  await page.waitForFunction(() => history.state.rmLightbox === 't3_again')
})

for (const touch of [true, false]) {
  test('[A6] a failed video can be muted before retry without a timeline, touch=' + touch, async t => {
    const { page, open, calls } = await fixture(t, () => [phoneClip('broken'), phoneClip('next'), ...rows(40)], touch)
    await page.setViewportSize({ width: touch ? 390 : 650, height: 844 })
    let fail = true
    await page.route('**/*.mp4', route => fail && route.request().url().endsWith('/broken.mp4')
      ? route.fulfill({ status: 502, body: '' }) : serveTone(route))
    await page.addInitScript(() => {
      localStorage.setItem('redditMatrix:sound', '1')
      const play = HTMLMediaElement.prototype.play
      window.starts = []
      HTMLMediaElement.prototype.play = function () { window.starts.push(this.muted); return play.call(this) }
    })
    await open()
    const activate = touch ? 'tap' : 'click'
    await page.locator('#card-0 .img')[activate]()
    const retry = page.getByRole('button', { name: '重新加载', exact: true })
    await retry.waitFor()
    const mute = page.getByRole('button', { name: '静音', exact: true })
    assert.ok(await mute.isVisible())
    if (!touch) await page.setViewportSize({ width: 900, height: 650 })
    await afterPaint(page)
    assert.equal(await page.getByRole('button', { name: '清屏' }).count(), 0)
    await mute[activate]()
    assert.deepEqual(await page.evaluate(() => window.starts), [false])
    assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '0')
    fail = false
    await retry[activate]()
    await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
    assert.deepEqual(await page.evaluate(() => window.starts), [false, true])
    await page.keyboard.press('ArrowDown')
    await page.waitForFunction(() => history.state.rmLightbox === 't3_next' &&
      document.querySelector('.player video')?.currentTime > 0.1)
    assert.deepEqual(await page.evaluate(() => window.starts), [false, true, true])
    assert.equal(calls.length, 1)
  })
}

for (const lookup of [false, true]) {
  test('[A1 A6 A7] video retry and sound stay clear of measurement and pagination, lookup=' + lookup, async t => {
    const next = Promise.withResolvers()
    t.after(() => next.resolve([]))
    const clip = phoneClip('tone')
    if (lookup) clip.data.url = 'https://www.redgifs.com/watch/landscape'
    const { page, calls } = await fixture(t, n => n === 1 ? [...rows(1), clip] : next.promise, true)
    let fail = true
    await page.addInitScript(() => localStorage.setItem('redditMatrix:sound', '1'))
    await page.route('**/redgifs-poster.json*', r => r.fulfill({
      json: { url: '', video: fail ? '' : 'https://media.redgifs.com/tone.mp4' }
    }))
    await page.route('**/tone.mp4', r => fail ? r.fulfill({ status: 502, body: '' }) : serveTone(r))
    await page.setViewportSize({ width: 568, height: 320 })
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').tap()
    await page.getByText('等待换帖', { exact: true }).tap()
    await page.keyboard.press('ArrowDown')
    const retry = page.getByRole('button', { name: '重新加载', exact: true })
    await retry.waitFor()
    await page.waitForSelector('.edge-spinner')
    await page.evaluate(() => { document.documentElement.style.fontSize = '24px' })
    for (const [width, height] of [[568, 320], [320, 568]]) {
      await page.setViewportSize({ width, height })
      await assertSeparated(page, ['.diagnostics section', '.detail-error', '.edge-spinner .btn-spinner'])
      assert.ok(await page.getByRole('button', { name: '静音', exact: true }).isVisible())
    }
    await page.getByRole('button', { name: '静音', exact: true }).tap()
    assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '0')
    fail = false
    await retry.tap()
    await page.waitForFunction(() => {
      const v = document.querySelector('.player video')
      return v?.muted && v.currentTime > 0.1
    })
    assert.equal(calls.length, 2)
  })
}

for (const choice of ['retry', 'next']) {
  test('[A6] sound preference changed after a resource failure applies to ' + choice, async t => {
    const { page, open } = await fixture(t, () => [phoneClip('error'), phoneClip('next'), ...rows(40)])
    await page.route('**/*.mp4', serveTone)
    await page.addInitScript(() => {
      localStorage.setItem('redditMatrix:sound', '1')
      const play = HTMLMediaElement.prototype.play
      window.starts = []
      HTMLMediaElement.prototype.play = function () {
        window.starts.push(this.muted)
        if (window.starts.length === 1) return Promise.reject(new DOMException('failed', 'NotSupportedError'))
        return play.call(this)
      }
    })
    await open()
    await page.locator('#card-0 .img').click()
    const retry = page.getByRole('button', { name: '重新加载', exact: true })
    await retry.waitFor()
    if (choice === 'retry') await page.getByRole('button', { name: '静音', exact: true }).click()
    else await page.keyboard.press('m')
    assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '0')
    assert.deepEqual(await page.evaluate(() => window.starts), [false])
    if (choice === 'retry') await retry.click()
    else await page.keyboard.press('ArrowDown')
    await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
    assert.deepEqual(await page.evaluate(() => window.starts), [false, true])
  })
}

test('[A6] turning on sound after a muted load failure cannot authorize the failed element', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('error'), ...rows(1), phoneClip('next'), ...rows(40, 'later')])
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(() => {
    window.starts = []
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      window.original ??= this
      window.starts.push([this.src.split('/').pop(), this === window.original, this.muted])
      if (this.src.endsWith('error.mp4')) return Promise.reject(new DOMException('failed', 'NotSupportedError'))
      if (!this.muted) return Promise.reject(new DOMException('denied', 'NotAllowedError'))
      return play.call(this)
    }
    const load = HTMLMediaElement.prototype.load
    HTMLMediaElement.prototype.load = function () {
      if (!this.isConnected && this.src.endsWith('next.mp4')) window.predicted = this
      return load.call(this)
    }
  })
  await open()
  await page.locator('#card-0 .img').click()
  await page.getByRole('button', { name: '重新加载', exact: true }).waitFor()
  await page.keyboard.press('m')
  assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '1')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.waitForFunction(() => window.predicted?.readyState >= 2)
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  assert.deepEqual(await page.evaluate(() => window.starts), [
    ['error.mp4', true, true], ['next.mp4', false, false], ['next.mp4', false, true]
  ])
  assert.equal(await page.locator('.player video').evaluate(v => v === window.predicted), true)
})

for (const expanded of [false, true]) {
  test('[A2 A3 A4 A8] picker and recent photos return to the ' + (expanded ? 'chosen card' : 'original cover'), async t => {
    const { page, open, calls } = await albumFixture(t, true)
    if (expanded) await page.addInitScript(() => localStorage.setItem('redditMatrix:gallery-mode', 'expanded'))
    await page.setViewportSize({ width: 390, height: 844 })
    await open()
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible')
    await page.getByRole('button', { name: /图集速览/ }).tap()
    const sheet = page.getByRole('dialog', { name: '图集速览' })
    await sheet.getByRole('button', { name: '第 2 张' }).tap()
    await page.getByText('图集 2/2').waitFor()
    await page.waitForSelector('[data-photo].visible')
    await afterPaint(page)
    await checkPixels(page, [{ x: 190, y: 422, rgb: [0, 255, 0] }])
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo][alt="sky0"].visible')
    await afterPaint(page)
    const recent = page.getByRole('button', { name: /本次回看/ })
    const earlier = page.getByRole('dialog', { name: '本次回看' }).getByRole('button', { name: '第 1 帖，第 2 张' })
    await recent.tap()
    await earlier.tap()
    await page.getByText('图集 2/2').waitFor()
    assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_lime')
    const resume = page.getByRole('button', { name: '回到第 2 帖' })
    await resume.tap()
    await page.waitForSelector('[data-photo][alt="sky0"].visible')
    assert.equal(await resume.count(), 0)
    await recent.tap()
    await earlier.tap()
    await page.getByText('图集 2/2').waitFor()
    await page.goBack()
    await page.waitForSelector('#card-' + (expanded ? 1 : 0) + '[data-returned] .img:focus')
    if (expanded) assert.equal(await page.locator('.gallery-badge').count(), 0)
    else await page.getByText('续看 2/2', { exact: false }).waitFor()
    assert.equal(calls.length, 1)
  })
}

test('[A4 A7 A8] album picker back, wheel and selection leave a failed page alone', async t => {
  const { page, open, calls } = await albumFixture(t, false, n => n === 1 ? [colorsAlbum()] : 502)
  await open()
  await page.getByText('加载失败', { exact: false }).waitFor()
  await page.locator('#card-0 .img').press('Enter')
  const button = page.getByRole('button', { name: /图集速览/ })
  await button.press('Enter')
  const sheet = page.getByRole('dialog', { name: '图集速览' })
  await sheet.waitFor()
  await page.mouse.wheel(0, 800)
  await page.goBack()
  await sheet.waitFor({ state: 'detached' })
  await page.waitForFunction(() => history.state?.rmLightbox === 't3_colors_red')
  assert.ok(await button.evaluate(el => document.activeElement === el))
  await button.press('Enter')
  await sheet.getByRole('button', { name: '第 2 张' }).press('Enter')
  await page.getByText('图集 2/2').waitFor()
  await afterPaint(page)
  assert.equal(calls.length, 2)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_lime')
})

test('[A1 A5] photo backdrop preference paints transparent pixels and resets to black', async t => {
  const { page, open } = await fixture(t)
  await page.route('https://images.example/sky0.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="600" height="900" fill="red"/></svg>'
  }))
  const settings = async () => {
    await page.goto(homeUrl())
    await page.getByRole('button', { name: '外观与浏览设置' }).click()
  }
  const inspect = async color => {
    await open()
    await page.locator('#card-0 .img').click()
    await page.waitForSelector('[data-photo].visible')
    await checkPixels(page, [{ x: 160, y: 345, rgb: [255, 0, 0] }, { x: 620, y: 345, rgb: color }])
  }
  await settings()
  const group = page.getByRole('radiogroup', { name: '图片背景' })
  await group.getByRole('radio', { name: '纯白' }).click()
  await page.reload()
  await group.getByRole('radio', { name: '纯白', checked: true }).waitFor()
  await inspect([255, 255, 255])
  await settings()
  await page.getByRole('button', { name: '恢复默认' }).click()
  await group.getByRole('radio', { name: '纯黑', checked: true }).waitFor()
  await inspect([0, 0, 0])
})

for (const button of ['.album', '.counter']) {
  test('[A3 A4] a held picker button belongs only to the original photo ' + button, async t => {
    const second = colorsAlbum(['blue', 'yellow'])
    second.data.name = 't3_sun'
    const { page, open } = await albumFixture(t, false, () => [colorsAlbum(), second, ...rows(40)])
    await open()
    await page.locator('#card-0 .img').click()
    await page.waitForSelector('[data-photo].visible')
    const trigger = page.locator('.caption ' + button)
    for (const back of [false, true]) {
      const box = await trigger.boundingBox()
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
      await page.mouse.down()
      await page.keyboard.press(back ? 'ArrowUp' : 'ArrowDown')
      await page.waitForFunction(id => history.state?.rmLightbox === id, back ? 't3_colors_red' : 't3_sun_blue')
      await page.mouse.up()
      await afterPaint(page)
      assert.equal(await page.locator('dialog:modal').count(), 0)
      assert.ok(await page.locator('.overlay').evaluate(el => document.activeElement === el))
    }
    await trigger.click()
    await page.locator('dialog:modal .photo-picker').waitFor()
    await page.keyboard.press('Escape')
    await trigger.evaluate(el => { if (el !== document.activeElement) throw Error('lost picker trigger') })
  })
}

test('[A3 A4 A8] recent photos omit a skipped pending image and release the old return on a new swipe', async t => {
  const { page, open, calls } = await fixture(t, () => rows(50), true)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('https://images.example/sky1.svg', async route => {
    await gate.promise
    await route.fallback()
  })
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  await afterPaint(page)
  await page.keyboard.press('ArrowDown')
  await page.waitForFunction(() => history.state.rmLightbox === 't3_sky1')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky2"].visible')
  gate.resolve()
  await afterPaint(page)
  await page.getByRole('button', { name: /本次回看/ }).tap()
  const recent = page.getByRole('dialog', { name: '本次回看' })
  await recent.waitFor()
  assert.deepEqual(await recent.locator('.tile').evaluateAll(buttons => buttons.map(el => el.ariaLabel)), ['第 3 帖', '第 1 帖'])
  await recent.getByRole('button', { name: '第 1 帖' }).tap()
  await page.getByRole('button', { name: '回到第 3 帖' }).waitFor()
  await dragViewer(page, [180, 640], [180, 210])
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
  assert.equal(await page.getByRole('button', { name: '回到第 3 帖' }).count(), 0)
  assert.equal(calls.length, 1)
})

test('[A5] 1:1 reports a slow original independently of zoom scale, then clears on completion or exit', async t => {
  const width = 2400, height = 1600, url = 'https://images.example/delayed.png'
  const { page, open } = await fixture(t, () => [
    { data: { name: 't3_lunar', title: 'Lunar', url, width, height } }, ...rows(40)
  ], true)
  const body = png(width, height, 0, Buffer.alloc((width + 1) * height))
  await page.route(url, route => route.fulfill({ contentType: 'image/png', body, headers: { 'Access-Control-Allow-Origin': '*' } }))
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible.fit')
  await page.evaluate(() => {
    const Native = window.Image
    window.Image = class extends Native {
      set src(url) {
        if (url.startsWith('blob:') && window.delayDetail) window.releaseDetail = () => { super.src = url }
        else super.src = url
      }
      get src() { return super.src }
    }
  })
  const notice = page.getByText('正在加载原图细节')
  for (const exit of [false, true]) {
    await page.evaluate(() => { window.delayDetail = true; window.releaseDetail = null })
    await page.locator('.original-size').tap()
    await page.waitForFunction(() => !!window.releaseDetail)
    await notice.waitFor()
    assert.equal(await page.locator('.guide .ratio').innerText(), '1:1')
    assert.equal(await page.locator('.detail.native img').count(), 0)
    if (exit) await page.keyboard.press('Escape')
    await page.evaluate(() => { window.delayDetail = false; window.releaseDetail() })
    await notice.waitFor({ state: 'detached' })
    if (!exit) {
      await page.waitForSelector('.detail.native img')
      await page.keyboard.press('Escape')
    }
    await page.waitForSelector('[data-photo].fit')
    await page.locator('.detail.native img').waitFor({ state: 'detached' })
  }
})

async function enableFootprints(page, mode = '1') {
  await page.setViewportSize({ width: 360, height: 780 })
  await page.addInitScript(value => {
    localStorage.setItem('redditMatrix:footprints:recording', '1')
    localStorage.setItem('redditMatrix:footprints:show', value)
    localStorage.setItem('redditMatrix:grid-columns', 'double')
  }, mode)
}

test('[A1 A2 A7 A8] footprints follow shown IDs across new posts, failed refresh and local jumps', async t => {
  const previous = rows(120)
  const { page, open, calls } = await fixture(t, n =>
    n === 1 ? previous : n === 2 ? 502 : [...rows(3, 'extra'), ...previous], true)
  await enableFootprints(page)
  await page.route('**/sky1.svg*', route => route.fulfill({ status: 404, body: 'missing' }))
  await open()
  await page.waitForSelector('#card-1 .image-error')
  await page.waitForSelector('#card-3 .shown')
  await afterPaint(page)
  const marks = page.locator('.footprint')
  assert.equal(await marks.count(), 0)
  await page.locator('.scroll-btn').tap()
  await page.waitForSelector('#card-119 .shown')
  await afterPaint(page)
  await page.getByRole('button', { name: '返回原位' }).tap()
  await page.waitForSelector('#card-0 .shown')
  assert.equal(calls.length, 1)
  await page.locator('.refresh-seg').tap()
  await page.getByText('刷新失败，已保留原列表').waitFor()
  await page.unroute('**/sky1.svg*')
  assert.equal(await marks.count(), 0)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-0 img.shown[alt="extra0"]')
  await page.waitForSelector('#card-3 .footprint')
  await page.waitForSelector('#card-5 .footprint')
  for (const i of [0, 1, 2, 4]) assert.equal(await page.locator('#card-' + i + ' .footprint').count(), 0)
  // A jump over a long gap must not mark its intervening cards.
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight / 2))
  await page.waitForSelector('#card-62 .shown')
  assert.equal(await marks.count(), 0)
  await page.locator('.scroll-btn').tap()
  await page.waitForSelector('#card-122 .footprint')
  assert.equal(calls.length, 3)
})

test('[A2 A3 A4 A8] footprints keep nonconsecutive album views separate from resume and picker previews', async t => {
  const album = colorsAlbum(['red', 'lime', 'cyan', 'blue', 'white', 'navy', 'yellow', 'silver', 'black', 'pink', 'purple', 'green'])
  const { page, open, calls } = await albumFixture(t, true, () => [album, ...rows(80)])
  await enableFootprints(page)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  const trigger = page.getByRole('button', { name: /图集速览/ })
  const sheet = page.getByRole('dialog', { name: '图集速览' })
  for (const n of [4, 7]) {
    await afterPaint(page)
    await trigger.tap()
    await sheet.getByRole('button', { name: '第 ' + n + ' 张', exact: true }).tap()
    await page.getByText('图集 ' + n + '/12').waitFor()
    await page.waitForSelector('[data-photo].visible')
    await afterPaint(page)
  }
  await page.goBack()
  const counter = page.locator('#card-0 .gallery-badge')
  await counter.filter({ hasText: '续看 7/12' }).waitFor()
  assert.equal(await page.locator('.footprint').count(), 0)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-1 .footprint')
  await counter.filter({ hasText: '续看 7/12' }).waitFor()
  assert.equal(await counter.getAttribute('title'), '刷过 3 张，共 12 张')
  assert.equal(await page.locator('#card-0 .footprint').count(), 0)
  await page.locator('#card-0 .img').tap()
  await page.getByText('图集 7/12').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await trigger.tap()
  await sheet.getByText(/刷过 3 张/).waitFor()
  assert.deepEqual(await sheet.locator('.tile[data-seen]').evaluateAll(tiles =>
    tiles.map(tile => tile.getAttribute('aria-label'))), ['第 1 张', '第 4 张', '第 7 张'])
  await sheet.getByRole('button', { name: '第 12 张', exact: true }).tap()
  await page.getByText('图集 12/12').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  await counter.filter({ hasText: '续看 12/12' }).waitFor()
  for (const [width, font] of [[320, 20], [390, 24]]) {
    await page.setViewportSize({ width, height: 700 })
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, font)
    await afterPaint(page)
    const left = await counter.boundingBox()
    const card = await page.locator('#card-0').boundingBox()
    assert.equal(await page.locator('#card-0 .footprint').count(), 0)
    assert.ok(left.x >= card.x && left.x + left.width <= card.x + card.width &&
      left.y >= card.y && left.y + left.height <= card.y + card.height, JSON.stringify({ left, card }))
  }
  await page.evaluate(() => localStorage.setItem('redditMatrix:gallery-mode', 'expanded'))
  await page.reload()
  await page.waitForSelector('#card-6 .footprint')
  for (const i of [0, 1, 2, 3, 4, 5, 6]) {
    assert.equal(await page.locator('#card-' + i + ' .footprint').count(), [0, 3, 6].includes(i) ? 1 : 0)
  }
  assert.equal(calls.length, 3)
})

test('[A1 A2 A8] footprints keep the restored baseline when another tab reduces retention or clears it', async t => {
  const { page, calls } = await fixture(t, n =>
    n === 1 ? rows(60) : [...rows(1, 'moon'), ...rows(60)], true)
  await enableFootprints(page)
  await page.goto(homeUrl())
  await page.locator(homeInput).fill('space')
  await page.locator(homeInput).press('Enter')
  await page.waitForSelector('#card-0 .shown')
  await afterPaint(page)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-0 .shown[alt=moon0]')
  await page.waitForSelector('#card-1 .footprint')
  await page.goBack()
  await page.waitForSelector('.cover')
  const settings = await page.context().newPage()
  await settings.goto(homeUrl() + 'settings')
  await settings.getByRole('radio', { name: '7 天' }).click()
  await settings.getByRole('button', { name: '确认更改' }).click()
  await page.waitForFunction(() => localStorage.getItem('redditMatrix:footprints:changed'))
  await page.goForward()
  await page.waitForSelector('#card-1 .footprint')
  assert.equal(await page.locator('#card-0 .footprint').count(), 0)
  assert.equal(calls.length, 2)
  await settings.getByRole('button', { name: '管理足迹' }).click()
  await settings.getByRole('button', { name: '清除全部足迹' }).click()
  await settings.getByRole('button', { name: '确认清除' }).click()
  await page.locator('.footprint').first().waitFor({ state: 'detached' })
  await settings.close()
  await afterPaint(page)
  assert.equal(await page.locator('.footprint').count(), 0)
})

test('[A2] footprints notice a short photo revealed from under the navigation bar', async t => {
  const items = rows(180)
  for (const i of [40, 41]) items[i].data.height = 300
  const { page, open } = await fixture(t, n => n === 1 ? items : [items[40], ...rows(60, 'new')], true)
  await enableFootprints(page)
  await page.route('**/sky40.svg*', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="300"><rect width="1200" height="300" fill="green"/></svg>'
  }))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, 3300))
  await page.waitForSelector('#card-52 .shown')
  await page.evaluate(() => {
    const bar = document.querySelector('header').offsetHeight
    const card = document.querySelector('#card-40')
    scrollBy(0, card.getBoundingClientRect().bottom - bar + 25)
  })
  await page.waitForSelector('#card-40 .shown')
  await page.waitForFunction(() =>
    document.querySelector('#card-40').getBoundingClientRect().bottom < document.querySelector('header').getBoundingClientRect().bottom)
  await afterPaint(page)
  // The card was already geometrically inside the viewport before this step.
  await page.evaluate(() => scrollBy(0, -100))
  await afterPaint(page)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-0 .shown[alt=sky40]')
  await page.waitForSelector('#card-0 .footprint')
})

test('[A1 A2 A8] footprints survive a browser reload immediately after a second frame of photos', async t => {
  const { page, open } = await fixture(t, () => rows(80), true)
  await enableFootprints(page)
  let release
  const blocked = new Promise(resolve => { release = resolve })
  await page.route('**/sky2.svg*', async route => {
    await blocked
    await route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="green"/></svg>'
    })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await afterPaint(page)
  release()
  await page.waitForSelector('#card-2 .shown')
  await afterPaint(page)
  await page.reload()
  await page.waitForSelector('#card-2 .shown')
  await page.waitForSelector('#card-2 .footprint')
  await page.waitForSelector('#card-0 .footprint')
  assert.equal(await page.locator('#card-15 .footprint').count(), 0)
})

test('[A1 A2 A8] footprint reload retains both frames during a cold database open and delayed visibility delivery', async t => {
  const { page, open } = await fixture(t, () => rows(80), true)
  await enableFootprints(page)
  await page.addInitScript(() => {
    if (sessionStorage.coldStart) return
    sessionStorage.coldStart = 'true'
    // Neither callback can run before the reader reloads the document.
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args)
      if (args[0] === 'redditMatrix:footprints') {
        request.addEventListener('success', event => event.stopImmediatePropagation())
      }
      return request
    }
    const Observer = window.IntersectionObserver
    window.IntersectionObserver = class extends Observer {
      constructor(deliver, options) {
        super((entries, observer) => {
          const remaining = entries.filter(entry => !entry.target.closest('#card-2'))
          if (remaining.length) deliver(remaining, observer)
        }, options)
      }
    }
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.waitForSelector('#card-2 .shown')
  await afterPaint(page)
  await page.reload()
  await page.waitForSelector('#card-0 .footprint')
  await page.waitForSelector('#card-2 .footprint')
  assert.equal(await page.locator('#card-15 .footprint').count(), 0)
})

test('[A1 A2 A4 A8] footprint dots merge into the album badge and invert only with prior history', async t => {
  const album = colorsAlbum(['red', 'lime', 'navy'])
  const { page, open, calls } = await albumFixture(t, true, n =>
    n < 3 ? [album, ...rows(80)] : [album, ...rows(2, 'new'), ...rows(80)])
  await enableFootprints(page, 'unseen')
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.waitForSelector('#card-0 .shown')
  await afterPaint(page)
  assert.equal(await page.locator('.footprint').count(), 0)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-1 .shown')
  const peer = await page.context().newPage()
  await peer.goto(homeUrl() + 'settings')
  const mode = name => peer.getByRole('radio', { name, exact: true }).click()
  await mode('标记刷过')
  const dot = page.locator('#card-0 .gallery-badge .footprint.partial')
  await dot.waitFor()
  assert.equal(await dot.getAttribute('title'), '刷过封面，共 3 张')
  assert.equal(await page.locator('#card-0 .footprint').count(), 1)
  const single = page.locator('#card-1 .footprint')
  await single.waitFor()
  assert.equal((await single.boundingBox()).width, 8)
  assert.equal(await single.evaluate(el => getComputedStyle(el).pointerEvents), 'none')
  await mode('标记未刷过')
  await dot.waitFor({ state: 'detached' })
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-1 img.shown[alt="new0"]')
  await page.waitForSelector('#card-1 .footprint[title="未刷过"]')
  assert.equal(await page.locator('#card-0 .footprint, #card-3 .footprint').count(), 0)
  await mode('不显示')
  await page.locator('.footprint').first().waitFor({ state: 'detached' })
  assert.equal(calls.length, 3)
})

test('[A1 A3 A4 A8] footprint resume follows the displayed member across reordering and never overwrites a newer pick', async t => {
  const albums = [colorsAlbum(['red', 'lime', 'blue']), colorsAlbum(['blue', 'red', 'lime'])]
  const { page, calls } = await albumFixture(t, true, n => [albums[n === 1 ? 0 : 1], ...rows(60)])
  await enableFootprints(page)
  await page.goto(homeUrl())
  const input = page.locator(homeInput)
  await input.fill('space')
  await input.press('Enter')
  const card = page.locator('#card-0 .img')
  await card.tap()
  await page.waitForSelector('[data-photo].visible')
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/3').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  await page.goBack()
  const recent = page.locator('.cover').first()
  await recent.tap()
  const badge = page.locator('#card-0 .gallery-badge')
  await badge.filter({ hasText: '续看 3/3' }).waitFor()
  assert.equal(await page.locator('#card-0 .footprint').count(), 0)
  // Seeing the cover on a later visit must not consume the saved position.
  await page.reload()
  await badge.filter({ hasText: '续看 3/3' }).waitFor()
  await card.tap()
  await page.getByText('图集 3/3').waitFor()
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_lime')
  await page.keyboard.press('ArrowLeft')
  await page.getByText('图集 2/3').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await badge.filter({ hasText: '续看 2/3' }).waitFor()
  await page.reload()
  await badge.filter({ hasText: '续看 2/3' }).waitFor()
  assert.equal(calls.length, 4)
})

test('[A2 A3 A4 A6] footprint video dot needs visible playback, not a poster or a warmed neighbour', async t => {
  const { page, open, calls } = await fixture(t, () => [phoneClip('one'), phoneClip('two'), ...rows(50)], true)
  await enableFootprints(page)
  await page.route('**/*.mp4', serveTone)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.waitForSelector('#card-2 .shown')
  await afterPaint(page)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-2 .footprint')
  assert.equal(await page.locator('.play-badge .footprint').count(), 0)
  const predicted = page.waitForRequest('**/two.mp4')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2 && !document.querySelector('.img-wrap.covering'))
  await predicted
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  assert.equal(await page.locator('.play-badge .footprint').count(), 0)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-0 .play-badge .footprint[title="播过"]')
  assert.equal(await page.locator('#card-1 .footprint').count(), 0)
  assert.equal(calls.length, 3)
})

test('[A2 A3 A4 A8] footprint full album dot, hidden resume and exact expanded choice stay distinct', async t => {
  const album = colorsAlbum(['red', 'lime', 'blue'])
  const { page, open, calls } = await albumFixture(t, true, () => [album, ...rows(60)])
  await enableFootprints(page)
  await page.goto(homeUrl())
  const toggle = value => page.evaluate(mode => localStorage.setItem('redditMatrix:gallery-mode', mode), value)
  await toggle('expanded')
  await open()
  for (const i of [0, 1, 2]) await page.waitForSelector('#card-' + i + ' .shown')
  await afterPaint(page)
  await toggle('collapsed')
  await page.reload()
  const badge = page.locator('#card-0 .gallery-badge')
  await badge.locator('.footprint:not(.partial)').waitFor()
  assert.equal(await badge.getAttribute('title'), '刷过 3 张，共 3 张')
  assert.doesNotMatch(await badge.textContent(), /续看/)
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/3').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await badge.filter({ hasText: '续看 2/3' }).waitFor()
  await page.reload()
  await badge.filter({ hasText: '续看 2/3' }).waitFor()
  await toggle('expanded')
  await page.reload()
  await page.waitForSelector('#card-2 .footprint')
  await page.locator('#card-2 .img').tap()
  await page.getByText('图集 3/3').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-2[data-returned]')
  await toggle('collapsed')
  await page.reload()
  await badge.filter({ hasText: '续看 3/3' }).waitFor()
  const peer = await page.context().newPage()
  await peer.goto(homeUrl() + 'settings')
  await peer.getByRole('radio', { name: '不显示', exact: true }).click()
  await badge.filter({ hasText: '续看' }).waitFor({ state: 'detached' })
  await page.locator('#card-0 .img').tap()
  await page.getByText('图集 1/3').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await badge.filter({ hasText: '续看 1/3' }).waitFor()
  await peer.getByRole('radio', { name: '标记刷过', exact: true }).click()
  await page.waitForSelector('#card-1 .footprint')
  assert.match(await badge.textContent(), /续看 1\/3/)
  await page.reload()
  await badge.filter({ hasText: '续看 1/3' }).waitFor()
  assert.equal(calls.length, 6)
})

test('[A2 A3 A6] footprint ignores a playing event before the first displayed video frame', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('one'), ...rows(60)], true)
  await enableFootprints(page)
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(() => {
    HTMLVideoElement.prototype.requestVideoFrameCallback = () => 1
  })
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-1 .footprint')
  assert.equal(await page.locator('.play-badge .footprint').count(), 0)
})

test('[A2 A3 A4 A7 A8] footprint resume cannot replace a selection when a gallery arrives across pages', async t => {
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve([]))
  const { page, open, calls } = await albumFixture(t, true, n => {
    if (n === 1) return [colorsAlbum(), ...rows(40)]
    if (n === 2) return [colorsAlbum(['red']), ...rows(1)]
    return n === 3 ? gate.promise : []
  })
  await enableFootprints(page)
  await open()
  const card = page.locator('#card-0 .img')
  await card.tap()
  await page.waitForSelector('[data-photo].visible')
  await page.keyboard.press('ArrowRight')
  await page.getByText('图集 2/2').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  await page.reload()
  await page.waitForSelector('#card-0 .footprint')
  await card.tap()
  await page.waitForSelector('[data-photo].visible')
  await afterPaint(page)
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_colors_red')
  gate.resolve([colorsAlbum(), ...rows(40, 'moon')])
  await page.getByText('图集 1/2').waitFor()
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  const text = await page.locator('#card-0 .gallery-badge').innerText()
  await card.tap()
  await page.waitForSelector('[data-photo].visible')
  const reopened = await page.evaluate(() => history.state.rmLightbox)
  assert.deepEqual({ calls: calls.length, text, reopened }, { calls: 3, text: '续看 1/2', reopened: 't3_colors_red' })
})

test('[A1 A3 A6] footprint waits for playback when recording is enabled during a stall', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('one'), ...rows(60)], true)
  await page.route('**/*.mp4', serveTone)
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  await page.locator('.player video').evaluate(video => {
    // Freeze actual frames but retain the play intent, as on a network stall.
    const position = video.currentTime
    video.addEventListener('pause', event => event.stopImmediatePropagation(), true)
    video.pause()
    Object.defineProperties(video, {
      paused: { get: () => false },
      currentTime: { get: () => position },
      readyState: { get: () => 2 }
    })
    video.dispatchEvent(new Event('waiting'))
  })
  await page.waitForSelector('.overlay .spinner')
  const peer = await page.context().newPage()
  await peer.goto(homeUrl() + 'settings')
  await peer.getByRole('switch', { name: '记录浏览足迹' }).click()
  await page.waitForFunction(() => localStorage.getItem('redditMatrix:footprints:recording') === '1')
  await page.bringToFront()
  await afterPaint(page)
  await page.waitForSelector('.overlay .spinner')
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  await page.waitForSelector('#card-1 .shown')
  await afterPaint(page)
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-1 .footprint')
  assert.equal(await page.locator('.play-badge .footprint').count(), 0)
})

test('[A2 A3 A6] footprint recognizes advancing frames even when the playing event is missed', async t => {
  const { page, open } = await fixture(t, () => [phoneClip('one'), ...rows(60)], true)
  await enableFootprints(page)
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(() => document.addEventListener('playing', event => event.stopImmediatePropagation(), true))
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.6)
  await afterPaint(page)
  await page.goBack()
  await page.waitForSelector('#card-0[data-returned]')
  await page.locator('.refresh-seg').tap()
  await page.waitForSelector('#card-1 .footprint')
  assert.equal(await page.locator('.play-badge .footprint').count(), 1)
})

for (const cancelled of [false, true]) {
  test('[A2 A5 A8] pending photo downloads yield to ' + (cancelled ? 'a cancelled navigation' : 'a reload'), async t => {
    const { page, calls, open } = await fixture(t, () => rows(60), true)
    await page.setViewportSize({ width: 360, height: 780 })
    await page.addInitScript(() => localStorage.setItem('redditMatrix:grid-columns', 'double'))
    const release = Promise.withResolvers()
    t.after(() => release.resolve())
    // Occupy both touch download slots until navigation interrupts them.
    const images = 'https://images.example/'
    let requests = 0
    const busy = page.waitForRequest(request => request.url().startsWith(images) && ++requests === 2)
    await page.route(images + '*.svg', async route => {
      await release.promise
      await route.fallback()
    })
    await Promise.all([open(), busy])
    assert.equal(await page.locator('.shown').count(), 0)
    const next = homeUrl() + 'r/space'
    await page.route(next, async route => {
      release.resolve()
      if (cancelled) await route.fulfill({ status: 204 })
      else await route.fallback()
    })
    if (cancelled) {
      const response = page.waitForResponse(next)
      await page.evaluate(() => location.reload())
      assert.equal((await response).status(), 204)
    } else {
      await page.reload()
    }
    await page.waitForSelector('#card-0 .shown')
    await page.waitForSelector('#card-3 .shown')
    assert.equal(calls.length, cancelled ? 1 : 2)
  })
}

// Run the short return highlight and the two large image checks in sequence.
// In separate WebKit workers high-DPR resizing can overlap the timed highlight
// or gallery decoding. Keep the same image sizes, timing limits and assertions.
for (const expanded of [false, true]) {
  test('[A3 A4] return highlights the ' + (expanded ? 'actual expanded image' : 'collapsed gallery cover') + ' after switching images', async t => {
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

test('[A5] the next warmed JPEG reaches 1:1 without a reread under gallery cache pressure', async t => {
  // Two warmed 7 MiB originals and three speculative 4 MiB files exceed
  // the idle 24 MiB budget.
  const { page, open, reads } = await jpegGallery(t, { cover: 7, next: 7, second: 7, third: 4, fourth: 4, fifth: 4 })
  await page.addInitScript(() => {
    window.originals = []
    window.Blob = new Proxy(Blob, {
      construct(target, args) {
        const blob = new target(...args)
        if (blob.size >= 4 * 1024 * 1024) window.originals.push(blob.size / (1024 * 1024))
        return blob
      }
    })
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('#card-0 .img').tap()
  await page.waitForFunction(() => window.originals.length >= 6 && window.overviews.length >= 3)
  assert.deepEqual(await page.evaluate(() => window.originals.slice().sort()), [4, 4, 4, 7, 7, 7])
  assert.deepEqual(await page.evaluate(() => window.overviews), [7, 7, 7])
  await afterPaint(page)
  await dragViewer(page, [320, 400], [60, 400])
  await page.getByText('图集 2/6').waitFor()
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.waitForSelector('canvas.detail:visible')
  assert.equal(reads.next, 1)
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
