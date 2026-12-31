import assert from 'node:assert/strict'
import { test } from 'node:test'
import { png } from '../support/png.mjs'
import { greyJpeg } from '../support/jpeg.mjs'
import { afterPaint, delayChunk, fixture, homeUrl, interruptRestore, rows, viewerChunk } from './fixture.mjs'
import { serveTone } from './tone.mjs'

const clip = { data: { name: 't3_tone', title: 'Tone', url: 'https://images.example/tone.mp4',
  width: 160, height: 90, thumbnail: 'https://images.example/still.svg' } }
const videoFeed = [...rows(1), clip, ...rows(50, 'later')]

async function measured(t, media = rows(60)) {
  const { page, calls } = await fixture(t, () => media, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => {
    window.writes = []
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async text => window.writes.push(text) } })
  })
  const brief = page.locator('.brief')
  const live = page.locator('.diagnostics .live')
  const down = () => page.keyboard.press('ArrowDown')
  async function start() {
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').tap()
    await page.getByText('等待换帖', { exact: true }).tap()
  }
  async function copy() {
    const n = await page.evaluate(() => window.writes.length)
    await page.locator('.diagnostics').getByText('复制', { exact: true }).tap()
    await page.waitForFunction(n => window.writes.length > n, n)
    return page.evaluate(() => window.writes.at(-1))
  }
  async function report() {
    await page.getByText('查看报告', { exact: true }).tap()
    const sheet = page.getByRole('dialog', { name: '换帖测量' })
    await sheet.getByText('复制完整报告').waitFor()
    return sheet
  }
  return { page, calls, start, down, brief, live, copy, report }
}

test('[A4 A6] measured time includes capturing the departing frame', async t => {
  const { page, start, down, live, brief } = await measured(t, [clip, ...rows(50)])
  await page.route('**/tone.mp4', serveTone)
  await start()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.2)
  await page.evaluate(() => {
    const draw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (node, ...args) {
      if (node instanceof HTMLVideoElement && history.state.rmLightbox === 't3_sky0' && !window.captured) {
        window.captured = true
        const end = performance.now() + 120
        while (performance.now() < end);
      }
      return draw.call(this, node, ...args)
    }
  })
  await down()
  await brief.filter({ hasText: /图片 \d+ ms/ }).waitFor()
  assert.ok(await page.evaluate(() => window.captured))
  const title = await live.getAttribute('title')
  assert.ok(Number(title.match(/图 (\d+)/)?.[1]) >= 119, title)
  assert.ok(Number(title.match(/交接 (\d+)/)?.[1]) >= 119, title)
})

for (const video of [false, true]) {
  test('[A1 A4 A6] retry recovery leaves the first attempt failed: ' + (video ? 'video' : 'image'), async t => {
    const { page, start, down, brief, report, copy } = await measured(t, video ? videoFeed : undefined)
    let fail = true
    await page.route(video ? '**/tone.mp4' : '**/sky1.svg', r =>
      fail ? r.fulfill({ status: 404, body: '' }) : video ? serveTone(r) : r.fallback())
    await start()
    await down()
    const retry = page.getByRole('button', { name: video ? '重新加载' : '重新加载图片', exact: true })
    await retry.waitFor()
    assert.equal(await brief.innerText(), '加载失败')
    await retry.tap()
    await retry.waitFor()
    fail = false
    await retry.tap()
    if (video) await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
    else await page.waitForSelector('[data-photo].visible[alt="sky1"]')
    await afterPaint(page)
    assert.match(await brief.innerText(), /恢复 \d+ ms/)
    const text = await copy()
    assert.match(text, /首次失败/)
    assert.match(text, /重试 2 次/)
    assert.match(text, /已恢复/)
    const r = await report()
    await r.getByText('有效 0 / 1').waitFor()
    assert.equal(await r.locator('details').count(), 1)
    await r.getByText('只看异常').tap()
    assert.match(await r.locator('summary').innerText(), /恢复/)
  })
}

test('[A4 A6] a fully buffered seek is not a stall and repeated waiting is one episode', async t => {
  const { page, start, down, live } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', serveTone)
  await start()
  await down()
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  await page.locator('.scrub').focus()
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('ArrowRight')
    await page.locator('.scrub .preview').waitFor({ state: 'detached' })
    await afterPaint(page)
  }
  const title = await live.getAttribute('title')
  assert.doesNotMatch(title, /卡 \d/)
  assert.match(title, /定位 4 次/)
  const player = page.locator('.player video')
  await player.evaluate(v => {
    v.dispatchEvent(new Event('waiting'))
    v.dispatchEvent(new Event('waiting'))
    v.dispatchEvent(new Event('playing'))
  })
  await afterPaint(page)
  assert.match(await live.getAttribute('title'), /卡 1/)
})

test('[A1 A6] copying the current clip snapshots frame quality without finishing twice', async t => {
  const { page, start, down, copy, report } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    window.quality = { droppedVideoFrames: 0, totalVideoFrames: 10 }
    HTMLVideoElement.prototype.getVideoPlaybackQuality = () => window.quality
  })
  await start()
  await down()
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  await page.evaluate(() => { window.quality = { droppedVideoFrames: 4, totalVideoFrames: 90 } })
  assert.match(await copy(), /丢 4\/80/)
  const r = await report()
  await r.getByText('只看异常').tap()
  assert.match(await r.locator('summary').innerText(), /丢帧/)
  assert.match(await r.locator('section').innerText(), /丢帧 4 \/ 80/)
  assert.match(await r.locator('details').textContent(), /丢 4\/80/)
  await r.getByLabel('关闭报告').tap()
  await page.evaluate(() => { window.quality = { droppedVideoFrames: 5, totalVideoFrames: 100 } })
  await down()
  await page.waitForSelector('[data-photo].visible[alt="later0"]')
  assert.match(await copy(), /丢 5\/90/)
})

test('[A1 A6] reloading a failed player cannot subtract a new frame counter from the old one', async t => {
  const { page, start, down, copy } = await measured(t, videoFeed)
  let hang = false
  await page.route('**/tone.mp4', r => hang ? undefined : serveTone(r))
  await page.addInitScript(() => {
    window.total = 12
    HTMLVideoElement.prototype.getVideoPlaybackQuality = () => ({ droppedVideoFrames: 0, totalVideoFrames: window.total })
  })
  await start()
  await down()
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  await page.evaluate(() => { window.total = 40 })
  await page.locator('.player video').dispatchEvent('error')
  await page.getByText('视频加载失败').waitFor()
  hang = true
  await page.getByRole('button', { name: '重新加载', exact: true }).tap()
  await page.evaluate(() => { window.total = 0 })
  await down()
  await page.waitForSelector('[data-photo].visible[alt="later0"]')
  const text = await copy()
  assert.doesNotMatch(text, /丢 -|\/-\d/)
  assert.match(text, /丢 0\/28/)
  assert.match(text, /播放故障/)
  assert.match(text, /重试中断/)
})

test('[A1 A4 A6] copied report identifies waiting and interrupted attempts independently of cover availability', async t => {
  const { page, start, down, copy, report } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', () => {})
  await start()
  await down()
  await page.waitForSelector('.loading-poster.painted')
  const waiting = await copy()
  await down()
  await page.waitForSelector('[data-photo].visible[alt="later0"]')
  const left = await copy()
  assert.match(waiting, /等待中/)
  assert.doesNotMatch(waiting, /已中断/)
  assert.match(left, /已中断/)
  assert.match(left, /有效 0\/1/)
  const r = await report()
  await r.getByText('有效 0 / 1').waitFor()
  assert.equal(await r.locator('summary').filter({ hasText: '已中断' }).count(), 1)
})

test('[A1 A4] a reusable decoded node is prepared before a keyboard switch, without faking a visible preview', async t => {
  const { page, start, down, live, copy, report } = await measured(t)
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode
    window.decoded = new Set()
    HTMLImageElement.prototype.decode = async function () {
      await decode.call(this)
      window.decoded.add(this)
    }
    window.ready = () => [...window.decoded].filter(n => !n.isConnected && n.complete && n.naturalWidth)
    addEventListener('keydown', e => {
      if (e.key === 'ArrowDown') window.before = window.ready()
    }, true)
  })
  await start()
  await page.waitForFunction(() => window.ready().length)
  await afterPaint(page)
  await down()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.ok(await page.evaluate(() => window.before.includes(document.querySelector('[data-photo]'))))
  const row = await live.getAttribute('title')
  assert.match(row, /图片 已备 见 (\d+) 图 \1 /)
  const text = await copy()
  assert.match(text, /跨帖 · 图片 1 次，已备 1/)
  assert.match(text, /图片已备口径 2/)
  const sheet = await report()
  await sheet.getByRole('radio', { name: '已备', exact: true }).tap()
  await sheet.getByText('有效 1 / 1').waitFor()
})

for (const video of [false, true]) {
  test('[A1 A4 A6] only exposed preview pixels count at release for a ' + (video ? 'poster' : 'photo'), async t => {
    const { page, start, live } = await measured(t, video ? videoFeed : undefined)
    if (video) await page.route('**/tone.mp4', () => {})
    await start()
    await page.waitForSelector('[data-photo].visible')
    // Make true handoff cost distinguishable from a rounded zero.
    await page.evaluate(() => {
      const replace = history.replaceState
      history.replaceState = function (...args) {
        const end = performance.now() + 20
        while (performance.now() < end);
        return replace.apply(this, args)
      }
    })
    const layer = page.locator('.img-wrap')
    const point = clientY => [{ clientX: 196, clientY, identifier: 0 }]
    for (const y of [550, 180]) {
      await layer.dispatchEvent('touchstart', { touches: point(640) })
      await layer.dispatchEvent('touchmove', { touches: point(y) })
      const preview = page.locator(video ? '.video-cover img.painted' : '.page img.visible[alt=sky1]')
      await preview.waitFor()
      await afterPaint(page)
      const exposed = await preview.evaluate(node => {
        const r = node.getBoundingClientRect()
        const h = Math.min(r.height, r.width * node.naturalHeight / node.naturalWidth)
        return r.y + (r.height - h) / 2 < innerHeight
      })
      assert.equal(exposed, y === 180)
      await layer.dispatchEvent('touchend', { changedTouches: point(y) })
      await page.waitForSelector(video ? '.loading-poster.painted' : '[data-photo].visible[alt=sky1]')
      const row = await live.getAttribute('title')
      if (!video) assert.match(row, /图片 已备/)
      assert.match(row, exposed ? /见 0 / : /见 [1-9]\d* /)
      if (!exposed) {
        await page.keyboard.press('ArrowUp')
        await page.waitForSelector('[data-photo].visible[alt=sky0]')
      }
    }
  })
}

for (const cached of [false, true]) {
  test('[A1 A4 A6] a failed preview canvas falls back to the poster and cannot claim visible pixels, cached=' + cached, async t => {
    const remote = { data: { ...clip.data, thumbnail: undefined, url: 'https://www.redgifs.com/watch/landscape' } }
    const { page, start, live, calls } = await measured(t, cached ? [...rows(1), remote, ...rows(40, 'later')] : videoFeed)
    let lookups = 0
    await page.route('**/redgifs-poster.json*', route => {
      lookups++
      return route.fulfill({ json: { url: 'https://images.example/blue.svg', video: 'https://media.redgifs.com/tone.mp4' } })
    })
    await page.route('**/tone.mp4', serveTone)
    await page.route('**/still.svg', route => route.fulfill({ status: 404, body: '' }))
    await page.addInitScript(() => {
      const get = HTMLCanvasElement.prototype.getContext
      HTMLCanvasElement.prototype.getContext = function (...args) {
        if (this.matches('canvas.slide')) { window.refused = true; return null }
        return get.apply(this, args)
      }
    })
    await start()
    await page.waitForSelector('[data-photo].visible')
    const finger = clientY => [{ clientX: 196, clientY, identifier: 0 }]
    const layer = page.locator('.img-wrap')
    await layer.dispatchEvent('touchstart', { touches: finger(640) })
    await layer.dispatchEvent('touchmove', { touches: finger(120) })
    await page.waitForFunction(() => window.refused)
    await afterPaint(page)
    assert.equal(await layer.locator('.video-cover').count(), 1)
    assert.equal(await layer.locator('canvas.slide').count(), 0)
    if (cached) await layer.locator('.video-cover img.painted[src$="blue.svg"]').waitFor()
    else {
      assert.equal(await layer.locator('.painted').count(), 0)
      assert.equal(await layer.locator('.video-cover img').evaluate(img => getComputedStyle(img).opacity), '0')
    }
    await layer.dispatchEvent('touchend', { changedTouches: finger(120) })
    await page.getByTitle(/^(?:直链|Redgifs) .* 帧 \d+/).waitFor()
    assert.match(await live.getAttribute('title'), cached ? /见 0 帧 / : /见 (\d+) 帧 \1(?: |$)/)
    assert.equal(lookups, cached ? 1 : 0)
    assert.equal(calls.length, 1)
  })
}

for (const media of ['image', 'video']) {
  test('[A1 A4 A5 A6] an interrupted ' + media + ' keeps its completed stages without a frame', async t => {
    const gate = Promise.withResolvers()
    const stalled = Promise.withResolvers()
    t.after(() => { gate.resolve(); stalled.resolve() })
    const image = media === 'image'
    const data = image
      ? { name: 't3_chart', title: 'chart', width: 4000, height: 3000, url: 'https://images.example/chart.jpg' }
      : { ...clip.data, url: 'https://www.redgifs.com/watch/landscape' }
    const { page, start, down, brief, copy } = await measured(t, [...rows(1), { data }, ...rows(45, 'later')])
    const body = greyJpeg(4000, 3000)
    if (image) {
      await page.route(data.url, async route => {
        await gate.promise
        await route.fulfill({ contentType: 'image/jpeg', body, headers: { 'Access-Control-Allow-Origin': '*' } })
      })
      await page.addInitScript(() => {
        window.Worker = class extends Worker {
          postMessage(message, ...args) {
            if (!message.region && message.rawWidth === 4000) {
              window.received = message.file.size
              return
            }
            super.postMessage(message, ...args)
          }
        }
      })
    } else {
      await page.route('**/redgifs-poster.json*', async route => {
        await gate.promise
        await route.fulfill({ json: { url: '', video: 'https://media.redgifs.com/tone.mp4' } })
      })
      await page.route('**/tone.mp4', async route => { await stalled.promise; await serveTone(route) })
    }
    await start()
    await down()
    await brief.filter({ hasText: image ? '等待图片' : '等待首帧' }).waitFor()
    const row = async () => (await copy()).split('\n').find(line => line.startsWith('#1 '))
    const completed = image ? /12MP·jpg 下 \d+/ : /查 \d+/
    assert.doesNotMatch(await row(), completed)
    gate.resolve()
    if (image) await page.waitForFunction(bytes => window.received === bytes, body.length)
    else await page.waitForFunction(() => document.querySelector('.player video')?.src.endsWith('tone.mp4'))
    const waiting = await row()
    assert.match(waiting, completed)
    assert.match(waiting, /等待中/)
    await down()
    await page.waitForSelector('[data-photo].visible[alt="later0"]')
    const left = await row()
    assert.ok(left.includes(waiting.match(completed)[0]))
    assert.match(left, /已中断/)
    assert.doesNotMatch(left, / (?:图|帧|就绪) \d+(?= |$)|chart|landscape|images\.example/)
  })
}

test('[A1 A4] report separates a gallery move from a post and copies all scopes without media identifiers', async t => {
  const ids = ['moon', 'sky']
  const album = { data: {
    name: 't3_private', title: 'Hidden title', url: 'https://www.reddit.com/gallery/private',
    is_gallery: true, gallery_data: { items: ids.map(media_id => ({ media_id })) },
    media_metadata: Object.fromEntries(ids.map(id => [id, {
      status: 'valid', e: 'Image', m: 'image/png',
      s: { u: 'https://images.example/' + id + '.png', x: 1200, y: 900 },
      p: [{ u: 'https://images.example/preview.svg' }]
    }]))
  } }
  const { page, start, down, report } = await measured(t, [album, ...rows(50)])
  // The filter below needs a genuinely cold image, even on a fast machine.
  const second = Promise.withResolvers()
  t.after(() => second.resolve())
  await page.route('https://i.redd.it/**', async r => {
    if (r.request().url().endsWith('/sky.png')) await second.promise
    await r.fulfill({ contentType: 'image/png',
      headers: { 'Access-Control-Allow-Origin': '*' }, body: png(1200, 900, 0, Buffer.alloc(1201 * 900)) })
  })
  await start()
  await page.keyboard.press('ArrowRight')
  await page.getByText('图片 · #1').waitFor()
  await page.getByTitle(/^图片 未备 /).waitFor()
  second.resolve()
  await page.locator('.brief').filter({ hasText: /图片 \d+ ms/ }).waitFor()
  await down()
  await page.getByText('图片 · #2').waitFor()
  const r = await report()
  assert.equal(await r.locator('section').count(), 2)
  const scope = r.getByRole('radiogroup', { name: '切换范围' })
  await scope.getByRole('radio', { name: '帖内' }).tap()
  assert.equal(await scope.getByRole('radio', { checked: true }).innerText(), '帖内')
  assert.equal(await r.locator('summary').count(), 1)
  assert.match(await r.locator('details').textContent(), /帖内 前进 键盘/)
  const readiness = r.getByRole('radiogroup', { name: '准备状态' })
  await readiness.getByRole('radio', { name: '未备' }).tap()
  assert.equal(await readiness.getByRole('radio', { checked: true }).innerText(), '未备')
  await r.getByText('有效 1 / 1').waitFor()
  await r.getByText('复制完整报告').tap()
  await page.waitForFunction(() => window.writes.length)
  const text = await page.evaluate(() => window.writes[0])
  assert.match(text, /#1 .*帖内 前进 键盘/)
  assert.match(text, /#2 .*跨帖 前进 键盘/)
  assert.match(text, /P95 \d+，最慢 \d+/)
  assert.doesNotMatch(text, /Mozilla|images\.example|t3_|sky|moon|Hidden title/)
  await r.getByText('重置筛选').tap()
  assert.equal(await r.locator('summary').count(), 2)
})

test('[A1 A4] the 40-entry window preserves switch numbers through clear, new data and undo', async t => {
  const { page, start, down, report, copy } = await measured(t, rows(100))
  await start()
  for (let i = 1; i <= 42; i++) {
    await down()
    await page.waitForSelector(`[data-photo].visible[alt="sky${i}"]`)
  }
  await page.getByText('图片 · #42').waitFor()
  const r = await report()
  assert.equal(await r.locator('summary').count(), 40)
  assert.match(await r.locator('summary').last().innerText(), /#3\b/)
  await r.getByText('清空记录').tap()
  await r.getByLabel('关闭报告').tap()
  await down()
  await page.getByText('图片 · #43').waitFor()
  await report()
  await r.getByText(/撤销清空/).tap()
  assert.equal(await r.locator('summary').count(), 40)
  assert.match(await r.locator('summary').last().innerText(), /#4\b/)
  await r.getByLabel('关闭报告').tap()
  assert.equal((await copy()).match(/^#\d+ /gm).length, 40)
})

test('[A1 A4 A6] hidden time never counts as a normal first frame or a foreground long frame', async t => {
  const { page, start, down, copy, report } = await measured(t)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/sky1.svg', async route => { await gate.promise; await route.fallback() })
  await start()
  // Hide on the waiting update, before the first animation frame. A separate
  // driver round trip can itself introduce a genuine foreground long frame.
  await page.evaluate(() => {
    const brief = document.querySelector('.brief')
    const observer = new MutationObserver(() => {
      if (!brief.textContent.includes('等待图片')) return
      observer.disconnect()
      Object.defineProperty(document, 'hidden', { configurable: true, value: true })
      document.dispatchEvent(new Event('visibilitychange'))
      const until = performance.now() + 130
      while (performance.now() < until);
      delete document.hidden
      document.dispatchEvent(new Event('visibilitychange'))
    })
    observer.observe(brief, { subtree: true, characterData: true, childList: true })
  })
  await down()
  await page.getByText('等待图片', { exact: true }).waitFor()
  await afterPaint(page)
  gate.resolve()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const text = await copy()
  assert.match(text, /跨后台 1/)
  assert.match(text, /长帧 0/)
  const r = await report()
  await r.getByText('有效 0 / 1').waitFor()
})

test('[A1 A4 A6] a silent recheck cannot erase the completed lookup if the viewer leaves without copying', async t => {
  const first = Promise.withResolvers(), second = Promise.withResolvers()
  t.after(() => { first.resolve(); second.resolve() })
  const remote = { data: { ...clip.data, url: 'https://www.redgifs.com/watch/landscape' } }
  const { page, start, down, brief, copy } = await measured(t, [...rows(1), remote, ...rows(40, 'later')])
  let attempts = 0
  await page.route('**/redgifs-poster.json*', async route => {
    const attempt = ++attempts
    if (attempt === 1) await first.promise
    else await second.promise
    await route.fulfill({ json: { url: '', video: '' } })
  })
  await start()
  await down()
  await brief.filter({ hasText: '等待首帧' }).waitFor()
  const initial = page.waitForResponse('**/redgifs-poster.json*')
  first.resolve()
  await initial
  await page.waitForRequest('**/redgifs-poster.json*')
  await down()
  await page.waitForSelector('[data-photo].visible[alt="later0"]')
  const row = async () => (await copy()).split('\n').find(line => line.startsWith('#1 '))
  const stopped = await row()
  assert.match(stopped, /查 \d+ .*已中断/)
  assert.doesNotMatch(stopped, / (?:帧|就绪) \d+(?= |$)/)
  const delivered = page.waitForResponse('**/redgifs-poster.json*')
  second.resolve()
  await delivered
  await afterPaint(page)
  assert.equal(await row(), stopped)
  assert.equal(attempts, 2)
})

test('[A1 A4 A6] a manual lookup retry gets one recovery clock and no new switch', async t => {
  const remote = { data: { ...clip.data, url: 'https://www.redgifs.com/watch/retry' } }
  const { page, start, down, brief, copy } = await measured(t, [...rows(1), remote, ...rows(50, 'later')])
  let fail = true
  await page.route(url => url.pathname.endsWith('redgifs-poster.json'), r => fail
    ? r.fulfill({ status: 502, body: '' })
    : r.fulfill({ json: { url: '', video: 'https://media.redgifs.com/tone.mp4' } }))
  await page.route('**/tone.mp4', serveTone)
  await start()
  await down()
  await brief.filter({ hasText: '加载失败' }).waitFor()
  fail = false
  await page.getByRole('button', { name: '重新加载', exact: true }).tap()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.2)
  assert.match(await brief.innerText(), /恢复 \d+ ms/)
  const text = await copy()
  assert.match(text, /Redgifs 1 次/)
  assert.match(text, /重试 1 次/)
  assert.match(text, /有效 0\/1/)
})

async function enableDeep(page) {
  await page.goto(homeUrl() + 'r/space')
  await page.getByRole('button', { name: '换帖测量' }).tap()
  await page.getByRole('switch').tap()
  const mode = page.getByRole('radio', { name: '深度诊断' })
  assert.equal(await mode.getAttribute('aria-checked'), 'false')
  await mode.tap()
  assert.equal(await mode.getAttribute('aria-checked'), 'true')
  await page.getByRole('button', { name: '关闭报告' }).tap()
}

test('[A1 A3 A8] deep mode records cancellation, initial view and return without adding a switch', async t => {
  const { page, calls } = await measured(t)
  const gate = await delayChunk(t, page)
  await enableDeep(page)
  const card = page.locator('#card-0 .img')
  await card.tap()
  await page.getByRole('button', { name: '取消打开' }).tap()
  const response = page.waitForResponse(viewerChunk)
  gate.finish()
  await (await response).finished()
  await afterPaint(page)
  assert.equal(await page.locator('.overlay').count(), 0)
  await card.tap()
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.waitForSelector('[data-photo].visible')
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  const launch = page.getByRole('button', { name: '换帖测量' })
  await launch.tap()
  const visits = page.locator('.visits')
  await visits.getByText(/已返回/).waitFor()
  assert.equal(await visits.locator('details').count(), 2)
  assert.match(await visits.innerText(), /已取消/)
  assert.match(await visits.innerText(), /首项可用 \d+ ms.*返回 \d+ ms.*偏移 0 px/)
  assert.match(await visits.innerText(), /图片 1\/1/)
  assert.equal(await page.locator('dialog .chart').count(), 0)
  await page.getByText('复制完整报告').tap()
  await page.waitForFunction(() => window.writes.length)
  const text = await page.evaluate(() => window.writes.at(-1))
  assert.match(text, /访问 #1 · 点选图片 · 已取消/)
  assert.doesNotMatch(text, /sky0|images.example|t3_|Mozilla/)
  await page.getByRole('switch').tap()
  await page.getByLabel('关闭报告').tap()
  await card.tap()
  await page.waitForSelector('[data-photo].visible')
  assert.equal(await page.locator('.brief').count(), 0)
  await page.goBack()
  await page.waitForSelector('#card-0 .img:focus')
  await launch.tap()
  await visits.waitFor()
  assert.equal(await visits.locator('details').count(), 2)
  await page.getByRole('switch').tap()
  assert.equal(await page.getByRole('radio', { name: '日常' }).getAttribute('aria-checked'), 'true')
  assert.equal(calls.length, 1)
})

test('[A1 A3 A4 A6] deep mode observes a real swipe, speed change and queue release', async t => {
  const next = { data: { ...clip.data, name: 't3_other', url: 'https://images.example/other.mp4' } }
  const { page, calls } = await measured(t, [...rows(1), clip, next, ...rows(50, 'later')])
  await page.route('**/*.mp4', serveTone)
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const overlay = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await overlay.dispatchEvent('touchstart', { touches: point(560) })
  await overlay.dispatchEvent('touchmove', { touches: point(210) })
  await page.waitForSelector('.page canvas.slide')
  await afterPaint(page)
  await overlay.dispatchEvent('touchend', { changedTouches: point(210) })
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.4)
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  await page.waitForFunction(() => {
    const v = document.querySelector('video')
    return v?.playbackRate === 1.5 && v.currentTime > 1
  })
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.waitForSelector('#card-1[data-returned]')
  await page.getByRole('button', { name: '换帖测量' }).tap()
  const visits = page.locator('.visits')
  await visits.waitFor()
  const text = await visits.innerText()
  assert.match(text, /拖动 1 次，响应最慢 \d+ ms/)
  assert.match(text, /动画 1 次，最大帧间隔 \d+ ms/)
  assert.match(text, /变速 [1-9]\d* 次/)
  const [, created, used, ready, unused] = text.match(/预热视频 (\d+)，接管 (\d+)，已备 (\d+)，未用释放 (\d+)/)
  assert.equal(Number(created), Number(used) + Number(unused))
  assert.equal(Number(used), 1)
  assert.equal(Number(ready), 1)
  assert.match(text, /视频 1\/1/)
  assert.doesNotMatch(text, /偏移/)
  assert.equal(calls.length, 1)
})

test('[A1 A3 A8] deep clear detaches the active visit and fast Forward interrupts the return', async t => {
  const { page, report, down } = await measured(t)
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖').waitFor()
  await page.waitForSelector('[data-photo].visible')
  await interruptRestore(page)
  await page.waitForSelector('[data-photo].visible')
  await page.locator('.brief').tap()
  await down()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const sheet = await report()
  await sheet.locator('.visits').waitFor()
  assert.match(await sheet.locator('.visits').innerText(), /已中断/)
  await sheet.getByText('清空记录').tap()
  await sheet.getByLabel('关闭报告').tap()
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.getByRole('button', { name: '换帖测量' }).tap()
  await sheet.getByText(/撤销清空/).waitFor()
  assert.equal(await sheet.locator('details').count(), 0)
  await sheet.getByText(/撤销清空/).tap()
  assert.equal(await sheet.locator('.visits details').count(), 2)
  assert.equal(await sheet.locator('.visits summary').filter({ hasText: '已中断' }).count(), 2)
})

test('[A1 A4] report filters keep a full touch target on a narrow screen with large text', async t => {
  const { page, start, down, report } = await measured(t)
  await page.setViewportSize({ width: 320, height: 568 })
  await start()
  await page.addStyleTag({ content: 'html { font-size: 125% !important }' })
  await down()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const panel = await report()
  const groups = panel.getByRole('radiogroup')
  assert.equal(await groups.count(), 2)
  const boxes = await groups.getByRole('radio').evaluateAll(nodes => nodes.map(node => {
    const { top, left, width, height } = node.getBoundingClientRect()
    return { width, height, left, hit: document.elementFromPoint(left + width / 2, top + 2) === node }
  }))
  assert.equal(boxes.length, 6)
  for (const box of boxes) {
    assert.ok(box.width >= 44 && box.height >= 44 && box.hit, JSON.stringify(box))
    assert.ok(box.left >= 0 && box.left + box.width <= 320)
  }
  await panel.getByRole('radiogroup', { name: '切换范围' }).getByRole('radio', { name: '帖内' }).tap()
  await panel.getByText('没有符合筛选条件的记录').waitFor()
  await panel.getByText('重置筛选').tap()
  await panel.getByText('有效 1 / 1').waitFor()
})

test('[A1 A6] browsers without a video frame signal show data readiness separately', async t => {
  const { page, start, down, brief, report, copy } = await measured(t, videoFeed)
  await page.addInitScript(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = undefined })
  await page.route('**/tone.mp4', serveTone)
  await start()
  await down()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.2)
  assert.match(await brief.innerText(), /就绪 \d+ ms/)
  const text = await copy()
  assert.match(text, /数据就绪回退 1/)
  assert.match(text, /有效 0\/1/)
  const r = await report()
  await r.getByText('有效 0 / 1').waitFor()
  assert.equal(await r.locator('.chart').count(), 0)
  assert.match(await r.locator('summary').innerText(), /就绪/)
})

test('[A1 A6] a native video loop cannot invent a user seek or a stall', async t => {
  const { page, start, down, copy } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', serveTone)
  await start()
  await down()
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  await page.locator('.player video').evaluate(video => {
    // Shorten the route to the first natural loop without touching the rail.
    window.wrapped = false
    video.addEventListener('seeked', () => { if (video.currentTime < 1) window.wrapped = true })
    video.currentTime = video.duration - 0.35
  })
  await page.waitForFunction(() => window.wrapped)
  const row = (await copy()).split('\n').find(line => line.startsWith('#1 '))
  assert.ok(row)
  assert.doesNotMatch(row, /定位|卡 \d/)
})

test('[A1 A3 A5] deep report tracks a late first picture while the sheet stays open', async t => {
  const { page, report } = await measured(t)
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/sky0.svg', async route => { await gate.promise; await route.fallback() })
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖', { exact: true }).tap()
  const r = await report()
  assert.match(await r.locator('.visits').innerText(), /未见首项/)
  gate.resolve()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  const first = r.locator('.visits').getByText(/首项可用 \d+ ms/)
  await first.waitFor()
  await r.getByText('复制完整报告').tap()
  await page.waitForFunction(() => window.writes.length)
  assert.ok((await page.evaluate(() => window.writes.at(-1))).includes(await first.innerText()))
})

test('[A1 A3] deep visibility follows the whole visit including a pending import', async t => {
  const { page, report } = await measured(t)
  const gate = await delayChunk(t, page)
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await page.getByRole('button', { name: '取消打开' }).waitFor()
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
  })
  gate.finish()
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.getByText('等待换帖', { exact: true }).tap()
  const sheet = await report()
  assert.match(await sheet.locator('.visits').innerText(), /跨后台/)
})

test('[A4 A6] deferred permission denial after promoted preview frame', async t => {
  const next = { data: { ...clip.data, name: 't3_tone2', url: 'https://images.example/another.mp4' } }
  const { page, start, copy } = await measured(t, [clip, next, ...rows(40)])
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:sound', '1')
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      window.authorized ??= this
      if (!this.muted && this !== window.authorized) return new Promise((_, reject) => {
        window.deny = () => reject(new DOMException('denied', 'NotAllowedError'))
      })
      return play.call(this)
    }
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    window.held = []
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      if (this.src.endsWith('another.mp4') && this !== window.authorized) {
        window.held.push({ node: this, deliver: () => callback(performance.now(), { mediaTime: this.currentTime }) })
        return 0
      }
      return request.call(this, callback)
    }
    HTMLVideoElement.prototype.getVideoPlaybackQuality = function () {
      const totalVideoFrames = this === window.authorized ? window.authCount ?? 50 : window.oldCount ?? 20
      return { droppedVideoFrames: 0, totalVideoFrames }
    }
  })
  await start()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  const panel = page.locator('.overlay')
  const at = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await panel.dispatchEvent('touchstart', { touches: at(560) })
  await panel.dispatchEvent('touchmove', { touches: at(250) })
  await page.waitForSelector('.page canvas.slide')
  await panel.dispatchEvent('touchend', { changedTouches: at(250) })
  await page.waitForFunction(() => window.deny && window.held.some(h =>
    h.node === document.querySelector('.player video') && h.node.readyState >= 2))
  assert.equal(await page.evaluate(() => window.held.length), 1)
  await page.evaluate(() => window.held.splice(0).forEach(h => h.deliver()))
  await page.locator('.brief').filter({ hasText: /首帧 \d+/ }).waitFor()
  await page.evaluate(() => window.deny())
  await page.waitForFunction(() => document.querySelector('.player video') === window.authorized && window.authorized.currentTime > 0.25)
  await page.waitForSelector('.loading-poster', { state: 'detached' })
  await page.evaluate(() => {
    window.authCount = 175
    window.oldCount = 111
    window.authorized.dispatchEvent(new Event('waiting'))
    window.authorized.dispatchEvent(new Event('playing'))
  })
  await afterPaint(page)
  const result = await copy()
  assert.match(result, /^#1 .*卡 1.*丢 0\/125/m)
  assert.doesNotMatch(result, /丢 0\/91|^#2 /m)
})

test('[A1 A6] hidden after first frame before reveal', async t => {
  const { page, start, down, copy } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    window.held = []
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      return request.call(this, (...args) => window.restore ? callback(...args) :
        window.held.push({ node: this, deliver: () => callback(...args) }))
    }
  })
  await start()
  await down()
  await page.waitForFunction(() => window.held.some(h =>
    h.node === document.querySelector('.player video') && h.node.readyState >= 2))
  assert.equal(await page.evaluate(() => window.held.length), 1)
  await page.evaluate(() => window.held.shift().deliver())
  // The next batch includes the player's tracking frame and the on-top
  // presentation. Hide between these two stages, never on a timer.
  await page.waitForFunction(() => document.querySelector('.img-wrap:not(.covering)') &&
    document.querySelector('.loading-poster, .img-wrap > canvas.slide') &&
    window.held.filter(h => h.node === document.querySelector('.player video')).length >= 2)
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { configurable: true, value: true })
    document.dispatchEvent(new Event('visibilitychange'))
    const now = performance.now.bind(performance)
    performance.now = () => now() + 10000
    delete document.hidden
    document.dispatchEvent(new Event('visibilitychange'))
    window.restore = true
    window.held.splice(0).forEach(h => h.deliver())
  })
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  const result = await copy()
  assert.match(result, /有效 1\/1/)
  assert.match(result, /撤 0\/1 有值/)
  assert.match(result, /撤封面跨后台/)
})

test('[A4 A6] retry starts with a zero content time when a poster is already visible', async t => {
  const { page, start, down, copy } = await measured(t, videoFeed)
  let fail = true
  await page.route('**/tone.mp4', route => fail ? route.fulfill({ status: 404 }) : serveTone(route))
  await start()
  await down()
  await page.getByRole('alert').filter({ hasText: '视频加载失败' }).waitFor()
  await page.waitForSelector('.loading-poster.painted')
  fail = false
  await page.getByRole('button', { name: '重新加载', exact: true }).tap()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.2)
  assert.match(await copy(), /最近重试 直链 未备 见 0 帧 \d+/)
})

test('[A1 A4] opening the last switch on a short screen brings the result into view', async t => {
  const { page, start, down, report } = await measured(t)
  await page.setViewportSize({ width: 320, height: 568 })
  await start()
  for (let i = 1; i <= 5; i++) {
    await down()
    await page.waitForSelector(`[data-photo].visible[alt="sky${i}"]`)
  }
  const sheet = await report()
  const last = sheet.locator('details').last()
  await sheet.locator('.scroll').evaluate(el => { el.scrollTop = el.scrollHeight })
  await last.locator('summary').tap()
  await last.locator('div').waitFor()
  await afterPaint(page)
  const visible = await last.evaluate(el => {
    const area = el.closest('.scroll').getBoundingClientRect()
    const summary = el.querySelector('summary').getBoundingClientRect()
    const result = el.querySelector('div').getBoundingClientRect()
    return summary.top >= area.top - 1 && result.bottom <= area.bottom + 1
  })
  assert.ok(visible)
})

test('[A1 A4] button and wheel turns retain their input, direction and viewport at commit', async t => {
  const { page } = await fixture(t, () => rows(60))
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').click()
  await page.getByText('等待换帖', { exact: true }).click()
  await page.getByRole('button', { name: '下一帖' }).click()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await page.setViewportSize({ width: 840, height: 600 })
  await afterPaint(page)
  await page.locator('.overlay').dispatchEvent('wheel', { deltaY: -3, deltaMode: 1 })
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.getByText('查看报告').click()
  const records = page.locator('dialog details')
  await records.first().waitFor()
  assert.equal(await records.count(), 2)
  assert.match(await records.first().textContent(), /跨帖 返回 滚轮 图片→图片 840×600@1/)
  assert.match(await records.last().textContent(), /跨帖 前进 按钮 图片→图片 900×650@1/)
})

test('[A1 A3] reload keeps the tab preference but resets deep mode, records and numbering', async t => {
  const { page, down, report } = await measured(t)
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖', { exact: true }).tap()
  await down()
  await page.getByText('图片 · #1').waitFor()
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.reload()
  await page.getByRole('button', { name: '换帖测量' }).tap()
  await page.getByRole('switch', { checked: true }).waitFor()
  await page.getByRole('radio', { name: '日常', checked: true }).waitFor()
  await page.getByText(/首项不计入换帖/).waitFor()
  assert.equal(await page.locator('dialog details').count(), 0)
  await page.getByLabel('关闭报告').tap()
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖', { exact: true }).tap()
  await down()
  await page.getByText('图片 · #1').waitFor()
  const sheet = await report()
  assert.equal(await sheet.locator('.visits').count(), 0)
})

test('[A1 A6] slow video recovery fits the 320px brief and retains precise milliseconds in details', async t => {
  const { page, brief, live, start, down } = await measured(t, videoFeed)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = undefined })
  let fail = true
  const gate = Promise.withResolvers()
  t.after(() => gate.resolve())
  await page.route('**/tone.mp4', async route => {
    if (fail) return route.fulfill({ status: 404, body: '' })
    await gate.promise
    return serveTone(route)
  })
  await start()
  await down()
  const retry = page.getByRole('button', { name: '重新加载', exact: true })
  await retry.waitFor()
  fail = false
  await retry.tap()
  await brief.filter({ hasText: '重试中' }).waitFor()
  await page.evaluate(() => {
    const now = performance.now.bind(performance)
    performance.now = () => now() + 120000
  })
  gate.resolve()
  await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.2)
  const fit = await brief.evaluate(el => {
    const button = el.getBoundingClientRect()
    const text = el.querySelector('span').getBoundingClientRect()
    return text.left >= button.left - 1 && text.right <= button.right + 1 && el.scrollWidth <= button.width + 1
  })
  assert.ok(fit)
  assert.match(await brief.innerText(), /就绪 \d+ s/)
  assert.match(await live.innerText(), /恢复.*\d{6} ms/)
})

test('[A1 A3 A4] report filters share the glass indicator and consume arrow keys without changing posts', async t => {
  const { page, start, down, report } = await measured(t)
  const second = Promise.withResolvers()
  t.after(() => second.resolve())
  await page.route('**/sky1.svg', async r => { await second.promise; await r.fallback() })
  await start()
  await down()
  await page.getByTitle(/^图片 未备 /).waitFor()
  second.resolve()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const sheet = await report()
  const scope = sheet.getByRole('radiogroup', { name: '切换范围' })
  const ready = sheet.getByRole('radiogroup', { name: '准备状态' })
  for (const group of [scope, ready]) {
    assert.equal(await group.count(), 1)
    assert.equal(await group.locator('.indicator').count(), 1)
    assert.equal(await group.getByRole('radio', { checked: true }).innerText(), '全部')
  }
  await scope.getByRole('radio', { checked: true }).press('End')
  await sheet.getByText('没有符合筛选条件的记录').waitFor()
  await page.keyboard.press('ArrowLeft')
  await sheet.getByText('有效 1 / 1').waitFor()
  await ready.getByRole('radio', { checked: true }).press('ArrowDown')
  await sheet.getByText('没有符合筛选条件的记录').waitFor()
  await page.keyboard.press('ArrowDown')
  await sheet.getByText('有效 1 / 1').waitFor()
  assert.equal(await scope.getByRole('radio', { checked: true }).innerText(), '跨帖')
  assert.equal(await ready.getByRole('radio', { checked: true }).innerText(), '未备')
  assert.equal(await ready.locator('[aria-checked=true]:focus-visible').count(), 1)
  await afterPaint(page)
  for (const indicator of await sheet.locator('.indicator').all()) {
    const aligned = await indicator.evaluate(node => {
      const face = node.getBoundingClientRect()
      const active = node.parentElement.querySelector('[aria-checked=true]').getBoundingClientRect()
      return face.width > 0 && Math.abs(face.x - active.x) <= 1 && Math.abs(face.width - active.width) <= 1
    })
    assert.ok(aligned)
  }
  await sheet.getByText('重置筛选').tap()
  assert.equal(await sheet.getByRole('radio', { checked: true, name: '全部' }).count(), 2)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await page.getByText('图片 · #1').waitFor()
})

test('[A1 A3] full report and manual fallback keep themed actions, selection and focus', async t => {
  const { page, start, down, report } = await measured(t)
  await start()
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied') } })
  await down()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const sheet = await report()
  const copy = sheet.getByRole('button', { name: '复制完整报告' })
  assert.equal(await copy.evaluate(el => el.matches('.rm-pill.rm-primary') &&
    getComputedStyle(el).backgroundImage.includes('linear-gradient')), true)
  await copy.press('Enter')
  const manual = page.getByRole('dialog', { name: '手动复制测量结果' })
  const text = manual.getByRole('textbox', { name: '测量报告内容' })
  await text.waitFor()
  assert.equal(await text.evaluate(el => el.readOnly && el.selectionStart === 0 && el.selectionEnd === el.value.length &&
    el.value.startsWith('redditMatrix 换帖测量') && document.activeElement === el), true)
  assert.equal(await manual.evaluate(el => getComputedStyle(el).outlineStyle), 'none')
  await page.keyboard.press('Escape')
  await manual.waitFor({ state: 'detached' })
  assert.equal(await copy.evaluate(el => document.activeElement === el), true)
  await sheet.getByText('有效 1 / 1').waitFor()
})

test('[A1 A3 A4] brief keyboard focus follows the pill, not the surrounding hit rectangle', async t => {
  const { page, start, down, brief } = await measured(t)
  await start()
  await brief.focus()
  await down()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const ring = await brief.evaluate(el => {
    const face = getComputedStyle(el.querySelector('span'))
    return [el.matches(':focus-visible'), getComputedStyle(el).outlineStyle, face.outlineStyle, parseFloat(face.outlineWidth)]
  })
  assert.deepEqual(ring, [true, 'none', 'solid', 2])
})

for (const video of [false, true]) {
  test('[A1 A3 A6] a disabled copy target shields the underlying ' + (video ? 'video' : 'photo'), async t => {
    const { page, start, calls } = await measured(t, video ? [clip, ...rows(60)] : rows(60))
    await page.route('**/tone.mp4', serveTone)
    const gate = Promise.withResolvers()
    t.after(() => gate.resolve())
    await page.route(/\/assets\/CopyReport-[^/]+\.js$/, async route => {
      await gate.promise
      await route.abort()
    })
    await start()
    if (video) await page.waitForFunction(() => document.querySelector('video')?.currentTime > 0.15)
    else await page.waitForSelector('[data-photo].visible')
    for (const title of ['准备复制…', '复制不可用']) {
      const action = page.getByRole('button', { name: title, disabled: true })
      await action.waitFor()
      const pos = await action.evaluate(el => {
        const { x, y, width, height } = el.getBoundingClientRect()
        const cx = x + width / 2, cy = y + height / 2
        return { cx, cy, owned: el.contains(document.elementFromPoint(cx, cy)) }
      })
      assert.ok(pos.owned, title)
      await page.touchscreen.tap(pos.cx, pos.cy)
      await afterPaint(page)
      assert.ok(await page.getByText('查看报告').isVisible())
      if (video) assert.equal(await page.locator('.player video').evaluate(v => v.paused), false)
      gate.resolve()
    }
    assert.equal(await page.evaluate(() => window.writes.length), 0)
    assert.equal(calls.length, 1)
  })
}

test('[A1 A3 A4] large text keeps report choices tappable and manual copy reachable after rotation', async t => {
  const { page, start, down, report } = await measured(t)
  await start()
  await page.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('denied') } })
  await down()
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  const sheet = await report()
  await page.setViewportSize({ width: 320, height: 568 })
  for (const font of [24, 32]) {
    await page.evaluate(size => { document.documentElement.style.fontSize = size + 'px' }, font)
    await afterPaint(page)
    const dimensions = await sheet.locator('[role=radio],footer button').evaluateAll(nodes => nodes.map(el => {
      const range = document.createRange()
      range.selectNodeContents(el)
      const { width, height } = el.getBoundingClientRect()
      return { width, height, lines: range.getClientRects().length, label: el.innerText }
    }))
    assert.equal(dimensions.length, 8)
    for (const d of dimensions) assert.ok(d.width >= 44 && d.height >= 44 && d.lines === 1, JSON.stringify(d))
    assert.ok(await sheet.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight))
  }
  await sheet.getByText('复制完整报告').tap()
  const field = page.getByRole('textbox', { name: '测量报告内容' })
  await field.waitFor()
  for (const [width, height] of [[320, 568], [568, 320]]) {
    await page.setViewportSize({ width, height })
    await afterPaint(page)
    assert.ok(await field.evaluate(el => {
      const style = getComputedStyle(el)
      return el.clientHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom) >= parseFloat(style.lineHeight)
    }), 'at least one line of text is readable')
    const done = page.getByRole('button', { name: '完成', exact: true })
    const box = await done.boundingBox()
    assert.ok(box.y + box.height <= height && box.height >= 44)
  }
  await page.getByRole('button', { name: '完成', exact: true }).tap()
  await field.waitFor({ state: 'detached' })
  assert.ok(await sheet.isVisible())
})

test('[A1 A3 A5] scrolling a report never redraws the photo under stationary viewer glass', async t => {
  const listing = rows(60).map(({ data }) => ({ data: { ...data, width: 600, height: 1100 } }))
  const { page, start, down, report } = await measured(t, listing)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="1100"><rect width="600" height="1100" fill="orange"/></svg>'
  }))
  await start()
  for (let i = 1; i <= 3; i++) {
    await down()
    await page.waitForSelector(`[data-photo].visible[alt="sky${i}"]`)
  }
  const sheet = await report()
  const scroll = sheet.locator('.scroll')
  await afterPaint(page)
  await page.evaluate(() => {
    window.repaints = 0
    const draw = CanvasRenderingContext2D.prototype.drawImage
    CanvasRenderingContext2D.prototype.drawImage = function (...args) {
      if (this.canvas.matches('.overlay .rm-copy')) window.repaints++
      return draw.apply(this, args)
    }
  })
  for (let i = 0; i < 4; i++) {
    await scroll.evaluate(node => { node.scrollTop += 16 })
    await afterPaint(page)
  }
  assert.ok(await scroll.evaluate(el => el.scrollTop > 0))
  assert.equal(await page.evaluate(() => window.repaints), 0)
})

for (const quick of [true, false]) {
  test('[A1 A3] the desktop idle timeout preserves keyboard ' + (quick ? 'manual copy' : 'report focus'), async t => {
    const { page } = await fixture(t)
    await page.clock.install()
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => { throw new Error('denied') } } })
    })
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').press('Enter')
    await page.locator('.brief').press('Enter')
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo].visible[alt="sky1"]')
    const trigger = page.getByRole('button', { name: quick ? '复制' : '查看报告', exact: true })
    await trigger.press('Enter')
    const sheet = page.getByRole('dialog', { name: quick ? '手动复制测量结果' : '换帖测量' })
    await sheet.getByRole('button', { name: quick ? '完成' : '关闭报告' }).waitFor()
    await page.clock.fastForward(3100)
    await afterPaint(page)
    assert.ok(await sheet.isVisible())
    if (quick) assert.ok(await sheet.getByRole('textbox').evaluate(el =>
      el.value.length > 0 && !el.selectionStart && el.selectionEnd === el.value.length))
    await page.keyboard.press('Escape')
    await sheet.waitFor({ state: 'detached' })
    assert.ok(await trigger.evaluate(el => document.activeElement === el))
    await page.locator('.overlay').focus()
    await page.mouse.move(400, 345)
    await page.clock.fastForward(3100)
    await afterPaint(page)
    await page.waitForSelector('.overlay.idle')
    await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  })
}

test('[A1 A3 A6] short landscape keeps both quick actions stacked and clear of playback', async t => {
  const { page, start, down, report } = await measured(t, videoFeed)
  await page.setViewportSize({ width: 568, height: 320 })
  await page.route('**/tone.mp4', serveTone)
  await start()
  await down()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.25)
  const actions = page.locator('.diagnostics footer')
  const inspect = async () => {
    await actions.getByRole('button', { name: '复制', exact: true }).waitFor()
    await afterPaint(page)
    const boxes = await actions.locator('button').evaluateAll(nodes => nodes.map(node => {
      const { x, y, width, height } = node.getBoundingClientRect()
      const range = document.createRange()
      range.selectNodeContents(node)
      const hit = node.contains(document.elementFromPoint(x + width / 2, y + height / 2))
      return { x, y, width, height, hit, lines: range.getClientRects().length }
    }))
    assert.equal(boxes.length, 2)
    for (const b of boxes) assert.ok(b.hit && b.lines === 1 && b.width >= 44 && b.height >= 44, JSON.stringify(b))
    assert.ok(boxes[0].y + boxes[0].height <= boxes[1].y && Math.abs(boxes[0].x - boxes[1].x) < 1)
    const panel = await page.locator('.diagnostics section').boundingBox()
    const playback = await page.locator('.details > button').boundingBox()
    assert.ok(panel.y + panel.height <= playback.y)
  }
  await inspect()
  const sheet = await report()
  await sheet.getByLabel('关闭报告').tap()
  await inspect()
})

test('[A4 A6] a metadata-only frame cannot finish either the meter or the cover', async t => {
  const { page, start, down, brief, copy } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    window.queued = []
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (callback) {
      if (!window.release && this.isConnected) {
        window.queued.push({ node: this, run: () => callback(performance.now(), { mediaTime: this.currentTime }) })
        return 0
      }
      return request.call(this, callback)
    }
  })
  await start()
  await down()
  await page.waitForFunction(() => window.queued.some(q => q.node.readyState >= 2))
  await page.evaluate(() => {
    const node = document.querySelector('.player video')
    Object.defineProperty(node, 'readyState', { value: 1, configurable: true })
    window.queued.splice(0).forEach(q => q.run())
    delete node.readyState
  })
  await afterPaint(page)
  assert.equal(await brief.innerText(), '等待首帧')
  assert.equal(await page.locator('.img-wrap.covering').count(), 1)
  await page.waitForSelector('.clip-spinner')
  await page.evaluate(() => {
    window.release = true
    window.queued.splice(0).forEach(q => q.run())
  })
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  assert.match(await copy(), /帧源 · 播放器有效帧 1/)
})

for (const manual of [false, true]) {
  test('[A1 A4 A6 A8] deep report separates promoted, authorized and muted playback, manual=' + manual, async t => {
    const next = { data: { ...clip.data, name: 't3_secret', url: 'https://images.example/second.mp4' } }
    const { page, brief, live, copy, report, down } = await measured(t, [clip, next, ...rows(50)])
    await page.route('**/*.mp4', serveTone)
    await page.addInitScript(manual => {
      localStorage.setItem('redditMatrix:sound', '1')
      const play = HTMLMediaElement.prototype.play
      window.commands = []
      HTMLMediaElement.prototype.play = function () {
        window.first ??= this
        if (this.src.endsWith('/second.mp4')) {
          window.commands.push([this === window.first, this.muted])
          if (window.commands.length <= (manual ? 3 : 2))
            return Promise.reject(new DOMException('denied', 'NotAllowedError'))
          // The playback clock can run ahead of the two presented frames needed by the trace.
          const video = this
          let previous
          video.requestVideoFrameCallback(function frame(_, { mediaTime }) {
            if (mediaTime > previous) window.advanced = true
            else {
              previous = mediaTime
              video.requestVideoFrameCallback(frame)
            }
          })
        }
        return play.call(this)
      }
    }, manual)
    await enableDeep(page)
    await page.locator('#card-0 .img').tap()
    await brief.tap()
    await page.waitForFunction(() => window.first?.currentTime > 0.2)
    const panel = page.locator('.overlay')
    const at = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    await panel.dispatchEvent('touchstart', { touches: at(560) })
    await panel.dispatchEvent('touchmove', { touches: at(250) })
    await page.waitForSelector('.page canvas.slide')
    await panel.dispatchEvent('touchend', { changedTouches: at(250) })
    if (manual) {
      await live.getByText(/等待点按/).waitFor()
      assert.equal(await page.locator('.clip-spinner').count(), 0)
      assert.match(await copy(), /自动前进中断（等待点按）/)
      await page.getByRole('button', { name: '点按播放', exact: true }).tap()
    } else await live.getByText(/播放中 · 已退静音/).waitFor()
    await page.waitForFunction(() => {
      const video = document.querySelector('.player video')
      return video === window.first && video.src.endsWith('/second.mp4') && video.currentTime > 0.35 && window.advanced
    })
    await live.getByText(/播放中/).waitFor()
    assert.deepEqual(await page.evaluate(() => window.commands), [[false, false], [true, false], [true, true],
      ...manual ? [[true, false]] : []])
    assert.equal(await page.evaluate(() => localStorage.getItem('redditMatrix:sound')), '1')
    assert.equal(await page.locator('.player video').evaluate(v => v.muted), !manual)
    const quick = await copy()
    assert.match(quick, /帧源 · 播放器有效帧 1/)
    const basis = '首试播放 · 从换帖起算（ms）'
    assert.ok(quick.includes(basis))
    assert.equal(quick.match(/实际 [\d.]+× · 确认于 \d+ ms/g)?.length, 2)
    assert.match(quick, /预热接管 → 改用授权元素.*第 2 段帧前进 \d+ ms/)
    assert.match(quick, /改用授权元素 1 · 退静音 1 · 手动恢复 [01]/)
    assert.match(quick, /第 1 段 · 预热接管 \d+ · 帧 — · 撤 —/)
    assert.match(quick, /第 2 段 · 授权元素 \d+ · 帧 \d+ · 撤 \d+/)
    assert.equal((quick.match(/开声被拒 1 次/g) ?? []).length, 2)
    assert.equal((quick.match(/静音被拒 1 次/g) ?? []).length, +manual)
    assert.match(quick, manual ? /输出原生/ : /输出静音/)
    assert.match(quick, manual ? /自动帧前进 0\/1/ : /自动帧前进 1\/1/)
    const interrupted = '自动前进未完成 · 等待点按 1'
    assert.equal(quick.includes(interrupted), manual)
    if (manual) assert.match(quick, /权限拒绝 · 手动恢复 1 次/)
    assert.doesNotMatch(quick, /t3_|images\.example|second\.mp4|Tone|secret|^#2 /m)
    const sheet = await report()
    const line = quick.split('\n').find(line => line.includes('预热接管 → 改用授权元素')).trim()
    assert.equal((await sheet.innerText()).includes(interrupted), manual)
    const summaryRow = sheet.locator('details:not(.visits details) summary')
    assert.match(await summaryRow.innerText(), manual ? /曾尝试静音、手动恢复/ : /退静音/)
    await summaryRow.tap()
    await sheet.getByText(basis, { exact: true }).waitFor()
    await sheet.getByText(line, { exact: true }).waitFor()
    await sheet.getByRole('radiogroup', { name: '切换范围' }).getByRole('radio', { name: '帖内' }).tap()
    await sheet.getByText('没有符合筛选条件的记录').waitFor()
    const n = await page.evaluate(() => window.writes.length)
    await sheet.getByText('复制完整报告').tap()
    await page.waitForFunction(n => window.writes.length > n, n)
    const complete = await page.evaluate(() => window.writes.at(-1))
    assert.ok(complete.includes(line))
    assert.ok(complete.includes(basis))
    assert.equal(complete.includes(interrupted), manual)
    await sheet.getByLabel('关闭报告').tap()
    await down()
    await page.waitForSelector('[data-photo].visible[alt="sky0"]')
    await page.goBack()
    await page.waitForSelector('#card-2 .img:focus')
    await page.getByRole('button', { name: '换帖测量' }).tap()
    await sheet.locator('.visits').getByText(/已返回/).waitFor()
    const summary = await sheet.locator('.visits').innerText()
    assert.match(summary, /前台不同元素 2 · 在场 0 · 改用授权元素 1 · 退静音 1/)
    assert.match(summary, /视频 3\/3/)
    assert.match(summary, manual ? /换帖视频首试 1 · 帧前进 0/ : /换帖视频首试 1 · 帧前进 1/)
    assert.doesNotMatch(summary, /待测|在场 -|在途 -/)
    assert.match(summary, /预热视频 1，接管 1，已备 1，未用释放 0，在途 0/)
    assert.match(summary, manual ? /手动恢复 1/ : /手动恢复 0/)
  })
}

test('[A1 A6] deep measurement counts clock-only progress separately from frame ranks', async t => {
  const { page, brief, down, report, copy } = await measured(t, videoFeed)
  await page.addInitScript(() => { HTMLVideoElement.prototype.requestVideoFrameCallback = undefined })
  await page.route('**/tone.mp4', serveTone)
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await brief.tap()
  await down()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 1)
  const text = await copy()
  assert.match(text, /时钟前进 1\/1 · 中位 \/ P95 \d+\/\d+/)
  assert.match(text, /第 1 段 .*就绪 \d+ · 撤 \d+ · 时钟前进 \d+/)
  assert.match(text, /自动帧前进 0\/1/)
  assert.match(text, /数据就绪回退 1/)
  const sheet = await report()
  await sheet.getByText(/时钟前进 1\/1/).waitFor()
  await sheet.getByText('有效 0 / 1').waitFor()
  assert.equal(await sheet.locator('.chart').count(), 0)
})

test('[A1 A4 A6] recovery, readings and video title stay separate on small screens with enlarged text', async t => {
  const video = { data: {
    ...clip.data, title: '浅海与云 · 加载按钮要避开详情、影片标题和播放进度', author: 'editor',
    score: 1200, num_comments: 34, created_utc: 1700000000
  } }
  const { page, start, down, brief } = await measured(t, [...rows(1), video, ...rows(40, 'lake')])
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (window.resume) return play.call(this)
      // Deliver a late rejection with a real picture and title on screen.
      // Chromium may never present a frame for a refused paused element.
      return play.call(this).then(() => new Promise((_, reject) => {
        window.deny = () => reject(new DOMException('denied', 'NotAllowedError'))
      }))
    }
  })
  await start()
  await down()
  await page.getByTitle(/^直链 .*帧 \d+ 撤 \d+/).waitFor()
  await page.waitForFunction(() => !!window.deny)
  await page.evaluate(() => window.deny())
  await page.locator('.resume-video button').waitFor()
  const inspect = async (width, height, font) => {
    await page.setViewportSize({ width, height })
    await page.evaluate(px => { document.documentElement.style.fontSize = px + 'px' }, font)
    await afterPaint(page)
    const boxes = await page.evaluate(() => {
      const rect = selector => {
        const el = document.querySelector(selector)
        if (!el) return
        const { top, bottom, left, right, width, height } = el.getBoundingClientRect()
        return { selector, top, bottom, left, right, width, height,
          hit: el.contains(document.elementFromPoint(left + width / 2, top + height / 2)) }
      }
      return ['.resume-video button', '.story .title', '.story .foot', '.details', '.diagnostics section'].map(rect).filter(Boolean)
    })
    assert.ok(boxes.length >= 4)
    assert.ok(boxes[0].height >= 44 && boxes[0].hit)
    for (const [i, a] of boxes.entries()) {
      assert.ok(a.top >= 0 && a.bottom <= height, JSON.stringify(a))
      for (const b of boxes.slice(i + 1)) {
        assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top,
          JSON.stringify({ width, height, font, a, b }))
      }
    }
  }
  await inspect(568, 320, 20)
  await inspect(568, 320, 24)
  await inspect(320, 568, 24)
  await inspect(667, 375, 20)
  await brief.tap()
  await inspect(568, 320, 20)
  await page.evaluate(() => { window.resume = true })
  await page.locator('.resume-video button').tap()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
})

test('[A1 A6] a user gesture before the first frame preserves the raw timing outside automatic ranks', async t => {
  const { page, start, down, live, brief, copy, report } = await measured(t, videoFeed)
  const media = Promise.withResolvers()
  t.after(() => media.resolve())
  await page.route('**/tone.mp4', async route => { await media.promise; await serveTone(route) })
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (!window.playBlocked) {
        window.playBlocked = true
        return Promise.reject(new DOMException('denied', 'NotAllowedError'))
      }
      return play.call(this)
    }
  })
  await start()
  await down()
  await live.getByText('等待点按').waitFor()
  await page.getByRole('button', { name: '点按播放' }).tap()
  await page.waitForSelector('.clip-spinner')
  media.resolve()
  await brief.filter({ hasText: /首帧 \d+ ms/ }).waitFor()
  const text = await copy()
  assert.match(text, /有效 0\/1/)
  assert.match(text, /^#1 .*帧 \d+ .*首帧前干预（等待点按） 手动恢复 1 次/m)
  assert.doesNotMatch(text, /^#2 |最近重试 直链/m)
  const sheet = await report()
  await sheet.getByText('有效 0 / 1').waitFor()
  await sheet.getByText(/首帧前干预 1/).waitFor()
  assert.equal(await sheet.locator('.chart').count(), 0)
})

async function resumeOnAuthorizedElement(t, mode) {
  const next = { data: { ...clip.data, name: 't3_next', url: 'https://images.example/second.mp4' } }
  const following = mode === 'neighbors' ? ['c', 'd', 'e'].map(id => ({
    data: { ...clip.data, name: 't3_ahead' + id, url: 'https://images.example/ahead-' + id + '.mp4' }
  })) : []
  const { page, brief, copy } = await measured(t, [clip, next, ...following, ...rows(42)])
  await page.route('**/*.mp4', serveTone)
  await page.addInitScript(mode => {
    localStorage.setItem('redditMatrix:sound', '1')
    if (mode === 'pause') {
      const draw = CanvasRenderingContext2D.prototype.drawImage
      window.frameSources = new WeakMap()
      CanvasRenderingContext2D.prototype.drawImage = function (image, ...args) {
        const result = draw.call(this, image, ...args)
        window.frameSources.set(this.canvas, image)
        if (window.selectedFrame && image instanceof HTMLVideoElement && !image.isConnected && image.src.endsWith('second.mp4'))
          window.reheated = image
        return result
      }
    }
    if (mode === 'neighbors') {
      window.predicted = []
      const src = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')
      Object.defineProperty(HTMLMediaElement.prototype, 'src', { ...src, set(url) {
        src.set.call(this, url)
        if (url.includes('/ahead-')) window.predicted.push({ node: this, url })
      } })
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      window.authorized ??= this
      if (window.refuse && !this.muted && this !== window.authorized)
        return Promise.reject(new DOMException('denied', 'NotAllowedError'))
      return play.call(this)
    }
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (fn) {
      return request.call(this, (now, metadata) => {
        const restoring = window.refuse && this === window.authorized && this.src.endsWith('second.mp4') && this.readyState >= 2
        if (window.holdReturn && this.src.endsWith('second.mp4') && (!window.refuse || restoring)) {
          window.grantReturn = () => fn(now, metadata)
          return
        }
        if (restoring && (mode === 'change' || (mode === 'pause' && window.injected)) && !window.deliverRestored) {
          window.deliverRestored = () => this.requestVideoFrameCallback(fn)
          // The callback can run after the new seek while the frame it
          // describes was submitted before the seek.
          const presentationTime = metadata.presentationTime ?? now
          window.deliverLate = time => fn(performance.now(), { ...metadata, presentationTime, mediaTime: time })
          return
        }
        // WebKit can deliver frame zero before or after clearing seeking.
        // Replay both orderings as well as exercising native timing.
        const inject = ['early', 'queued', 'pause'].includes(mode) && restoring && !window.injected
        if (inject) {
          window.injected = true
          Object.defineProperty(this, 'seeking', { configurable: true, value: mode === 'early' })
          metadata = { ...metadata, mediaTime: 0 }
        }
        const sample = { time: metadata.mediaTime, seeking: this.seeking, position: this.currentTime }
        fn(now, metadata)
        if (inject) delete this.seeking
        if (restoring) queueMicrotask(() => {
          const covering = !!document.querySelector('.img-wrap.covering')
          window.early ??= { ...sample, covering, preview: !!document.querySelector('.img-wrap canvas') }
          if (!covering) window.firstPosition ??= sample.time
          // Record the first visible settled frame. A queued submission
          // can have seeking=false while the previous picture still covers it.
          if (!sample.seeking && !covering) window.settledPosition ??= sample.time
        })
      })
    }
  }, mode)
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await brief.tap()
  await page.waitForFunction(() => window.authorized?.currentTime > 0.2)
  const panel = page.locator('.overlay')
  const at = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await panel.dispatchEvent('touchstart', { touches: at(560) })
  await panel.dispatchEvent('touchmove', { touches: at(250) })
  await page.waitForSelector('.page canvas.slide')
  await panel.dispatchEvent('touchend', { changedTouches: at(250) })
  await page.waitForFunction(() => {
    const video = document.querySelector('.player video')
    return video && video !== window.authorized && video.currentTime > 0.2
  })
  await page.getByRole('button', { name: '暂停', exact: true }).tap()
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  const rail = page.getByRole('slider', { name: '播放进度' })
  await rail.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await rail.locator('.preview').waitFor({ state: 'detached' })
  if (following.length) await page.waitForFunction(() => window.predicted.length >= 3)
  const position = await page.locator('.player video').evaluate(video => {
    if (window.predicted) window.before = window.predicted.slice()
    window.refuse = true
    return video.currentTime
  })
  assert.ok(position >= 5)
  if (mode === 'data') await page.evaluate(() => { window.authorized.requestVideoFrameCallback = undefined })
  await page.keyboard.press('Space')
  return { page, panel, rail, position, copy }
}

test('[A4 A6] restoring a cached clip on the authorized element keeps the next three predictions', async t => {
  const { page, position } = await resumeOnAuthorizedElement(t, 'neighbors')
  await page.waitForFunction(at => window.authorized === document.querySelector('.player video') &&
    window.authorized.src.endsWith('second.mp4') && window.authorized.currentTime > at + 0.7, position)
  const state = await page.evaluate(() => ({
    files: window.before.map(p => p.url.split('/').pop()).sort(),
    retained: window.before.every(p => p.node.src === p.url && p.node.paused && !p.node.isConnected),
    assigned: window.predicted.slice(window.before.length).map(p => p.url.split('/').pop())
  }))
  assert.deepEqual(state.files, ['ahead-c.mp4', 'ahead-d.mp4', 'ahead-e.mp4'])
  assert.deepEqual(state.assigned, [])
  assert.equal(state.retained, true)
})

for (const mode of ['native', 'early', 'queued']) test('[A1 A4 A6] a late switch to the authorized element keeps the chosen frame and speed, ' + mode, async t => {
  const { page, panel, position, copy } = await resumeOnAuthorizedElement(t, mode)
  await page.waitForFunction(() => window.firstPosition !== undefined && window.settledPosition !== undefined &&
    window.authorized.currentTime > 0.1)
  const state = await page.evaluate(() => ({
    early: window.early, first: window.firstPosition, settled: window.settledPosition, position: window.authorized.currentTime,
    rate: window.authorized.playbackRate, muted: window.authorized.muted
  }))
  t.diagnostic(JSON.stringify({ position, state }))
  if (mode !== 'native') {
    assert.equal(state.early.time, 0)
    assert.equal(state.early.seeking, mode === 'early')
  }
  if (state.early.time < position - 0.2) {
    assert.equal(state.early.covering, true, JSON.stringify({ position, state }))
    assert.equal(state.early.preview, true, JSON.stringify({ position, state }))
  }
  assert.ok(Math.abs(state.first - position) < 0.2 && state.position >= position - 0.08, JSON.stringify({ position, state }))
  assert.ok(Math.abs(state.settled - position) < 0.2, JSON.stringify({ position, state }))
  assert.equal(state.rate, 1.5)
  assert.equal(state.muted, false)
  const text = await copy()
  assert.match(text, /^#1 .*定位 1 次/m)
  assert.match(text, /预热接管 → 改用授权元素/)
  await page.evaluate(() => { window.refuse = false })
  await panel.focus()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky0"]')
  await page.keyboard.press('ArrowUp')
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.1)
  const returned = await page.locator('.player video').evaluate(v => v.currentTime)
  assert.ok(returned < 2, String(returned))
})

test('[A4 A6] pausing an authorized handoff after a queued zero frame keeps the preview and a way to resume', async t => {
  const { page, rail, position } = await resumeOnAuthorizedElement(t, 'pause')
  await page.waitForFunction(() => window.deliverRestored && !window.authorized.seeking)
  await rail.focus()
  await page.keyboard.press('Space')
  const button = page.getByRole('button', { name: '点按播放', exact: true })
  await button.waitFor()
  await page.waitForSelector('.img-wrap.covering > canvas.slide')
  assert.equal(await page.locator('.clip-spinner').count(), 0)
  assert.ok(await page.evaluate(at => window.authorized.paused && window.authorized.currentTime >= at - 0.08 &&
    window.early.time === 0 && window.early.covering && window.firstPosition === undefined, position))
  await page.evaluate(() => window.deliverRestored())
  await button.tap()
  await page.waitForFunction(at => window.firstPosition >= at - 0.08 && !window.authorized.paused &&
    !document.querySelector('.img-wrap.covering, .clip-spinner') && window.authorized.playbackRate === 1.5, position)
})

for (const photo of [true, false]) {
  test('[A4 A6] a swipe before the authorized frame arrives leaves the selected preview, to ' + (photo ? 'photo' : 'video'), async t => {
    const { page, panel } = await resumeOnAuthorizedElement(t, 'pause')
    await page.waitForFunction(() => window.deliverRestored && window.authorized.currentTime >= 5 && !window.authorized.seeking)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    // The old element has decoded data but has submitted only frame zero.
    // Compare the actual source passed to drawImage, including cross-origin
    // frames that cannot be read back as pixels.
    assert.ok(await page.evaluate(() => {
      window.refuse = false
      const canvas = document.querySelector('.img-wrap.covering > canvas.slide')
      const preview = window.frameSources.get(canvas)
      window.selectedFrame = (selector = '.page canvas.slide') => !!preview && window.frameSources.get(document.querySelector(selector)) === preview
      return preview && window.early.time === 0 && window.firstPosition === undefined && window.authorized.readyState >= 2
    }))
    const at = clientY => [{ clientX: 180, clientY, identifier: 0 }]
    const [start, end] = photo ? [570, 190] : [190, 570]
    await panel.dispatchEvent('touchstart', { touches: at(start) })
    await panel.dispatchEvent('touchmove', { touches: at(end) })
    await panel.dispatchEvent('touchend', { changedTouches: at(end) })
    const leaving = await page.evaluate(() => ({
      hiddenVideo: !!document.querySelector('.departing video'),
      selected: window.selectedFrame()
    }))
    await page.waitForSelector('.img-wrap.settling', { state: 'detached' })
    await panel.dispatchEvent('touchstart', { touches: at(end) })
    await panel.dispatchEvent('touchmove', { touches: at(start) })
    await page.waitForFunction(() => window.reheated?.readyState >= 2)
    const returning = await page.evaluate(photo => {
      window.holdReturn = true
      window.refuse = photo
      return window.selectedFrame()
    }, photo)
    await panel.dispatchEvent('touchend', { changedTouches: at(start) })
    await page.waitForFunction(() => window.grantReturn)
    assert.ok(await page.evaluate(photo => document.querySelector('.player video') ===
      (photo ? window.authorized : window.reheated), photo))
    const covering = await page.evaluate(() => {
      const same = window.selectedFrame('.img-wrap.covering > canvas.slide')
      window.holdReturn = false
      window.grantReturn()
      return same
    })
    assert.deepEqual({ leaving, returning, covering }, { leaving: { hiddenVideo: false, selected: true }, returning: true, covering: true })
    await page.waitForFunction(() => {
      const video = document.querySelector('.player video')
      return video?.src.endsWith('second.mp4') && video.currentTime > 0.1 && !document.querySelector('.img-wrap.covering')
    })
    assert.ok(await page.locator('.player video').evaluate(v => v.currentTime < 2 && v.playbackRate === 1.5))
  })
}

test('[A1 A4 A6] a pending authorized handoff yields to a newer position on the timeline', async t => {
  const { page, rail, copy } = await resumeOnAuthorizedElement(t, 'change')
  await page.waitForFunction(() => window.deliverRestored && window.authorized.currentTime >= 5 && !window.authorized.seeking)
  await page.waitForSelector('.img-wrap.covering > canvas.slide')
  await rail.focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await page.waitForFunction(() => !window.authorized.seeking && window.authorized.currentTime < 3)
  await page.evaluate(() => window.deliverRestored())
  await page.waitForSelector('.img-wrap.covering', { state: 'detached' })
  await page.waitForFunction(() => !window.authorized.paused && window.authorized.currentTime > 0.1)
  assert.ok(await page.evaluate(() => window.authorized.currentTime < 3 && window.authorized.playbackRate === 1.5))
  assert.match(await copy(), /^#1 .*定位 2 次/m)
})

for (const queued of ['opening', 'previous']) {
  test('[A1 A4 A6] a frame queued before the latest seek cannot uncover the authorized player, ' + queued, async t => {
    const { page, rail, position, copy } = await resumeOnAuthorizedElement(t, 'change')
    await page.waitForFunction(() => window.deliverLate && window.authorized.currentTime >= 5 && !window.authorized.seeking)
    await rail.focus()
    await page.keyboard.press('Shift+ArrowRight')
    await page.waitForFunction(() => !window.authorized.seeking && window.authorized.currentTime >= 10 && window.authorized.readyState >= 2)
    assert.ok(await page.evaluate(async time => {
      window.deliverLate(time)
      await Promise.resolve()
      return !!document.querySelector('.img-wrap.covering > canvas.slide')
    }, queued === 'opening' ? 0 : position))
    await page.waitForFunction(() => !document.querySelector('.img-wrap.covering') &&
      window.authorized.currentTime >= 10 && !window.authorized.paused && window.authorized.playbackRate === 1.5)
    assert.match(await copy(), /^#1 .*定位 2 次/m)
  })
}

test('[A1 A4 A6] a pending authorized handoff can finish without presentation callbacks', async t => {
  const { page, position, copy } = await resumeOnAuthorizedElement(t, 'data')
  await page.waitForFunction(() => document.querySelector('.player video') === window.authorized &&
    window.authorized.readyState >= 2 && !window.authorized.seeking && !window.authorized.paused &&
    !document.querySelector('.img-wrap.covering,.loading-poster,.clip-spinner'))
  const actual = await page.evaluate(() => window.authorized.currentTime)
  assert.ok(actual >= position - 0.08 && actual < position + 2, JSON.stringify({ actual, position }))
  assert.match(await copy(), /^#1 .*定位 1 次/m)
})

test('[A1 A6] a committed keyboard seek counts even before the player delivers its first frame', async t => {
  const { page, start, down, brief, copy } = await measured(t, videoFeed)
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (fn) {
      return request.call(this, (now, metadata) => {
        if (!window.grantFrame && this.matches('.player video')) {
          window.grantFrame = () => request.call(this, fn)
          return
        }
        fn(now, metadata)
      })
    }
  })
  await start()
  await down()
  await page.waitForFunction(() => window.grantFrame && document.querySelector('.player video')?.currentTime > 0.15)
  await page.locator('.scrub').focus()
  await page.keyboard.press('Shift+ArrowRight')
  await page.waitForFunction(() => {
    const node = document.querySelector('.player video')
    return node && !node.seeking && node.currentTime > 5 && !node.paused
  })
  await page.evaluate(() => window.grantFrame())
  await brief.filter({ hasText: /首帧 \d+ ms/ }).waitFor()
  const text = await copy()
  assert.match(text, /^#1 .*定位 1 次/m)
  assert.match(text, /首帧前干预（定位）/)
  assert.match(text, /有效 0\/1/)
})

// Delay the watcher's view of a real seek and its submitted frame. Keep
// the media pipeline, output tracks, frames and user commands native.
async function holdPausedPosition(video, holdClock) {
  await video.evaluate((v, holdClock) => {
    const clock = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime')
    const track = v.videoTracks?.[0]
    const held = window.held = { video: v, frames: [], changes: [], writes: [] }
    const seeking = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'seeking')
    if (holdClock) Object.defineProperty(v, 'seeking', { configurable: true, get: () => !!held.writes.length || seeking.get.call(v) })
    Object.defineProperty(v, 'currentTime', { ...clock, set(time) {
      held.writes.push(time)
      held.at = performance.now()
      clock.set.call(v, time)
    } })
    if (track) {
      const property = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(track), 'selected')
      Object.defineProperty(track, 'selected', { ...property, set(enabled) {
        held.changes.push([enabled, performance.now() - held.at])
        property.set.call(track, enabled)
      } })
    }
    held.release = () => {
      held.released = true
      delete v.seeking
      for (const present of held.frames) present()
    }
  }, holdClock)
}

for (const resume of [false, true]) test('[A1 A6] a stalled paused seek keeps one target and the latest sound and play choices, resume=' + resume, async t => {
  const { page, brief, down, copy } = await measured(t, videoFeed)
  const safari = process.env.MATRIX_BROWSER === 'webkit' && process.platform !== 'linux'
  await page.route('**/tone.mp4', serveTone)
  await page.addInitScript(() => {
    // Include the player's existing frame subscription as well as the
    // watch added by the seek. Only hold the real matching submissions.
    const request = HTMLVideoElement.prototype.requestVideoFrameCallback
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (fn) {
      return request.call(this, (t, frame) => {
        const held = window.held
        if (held?.video === this && !held.released && Math.abs(frame.mediaTime - held.writes[0]) < 0.08)
          held.frames.push(() => fn(t, frame))
        else fn(t, frame)
      })
    }
  })
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await brief.tap()
  await down()
  const video = page.locator('.player video')
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  await page.getByRole('button', { name: '打开声音', exact: true }).tap()
  if (resume) {
    if (safari) await page.getByTitle(/声音 \d+/).waitFor()
    await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
    await page.waitForFunction(() => document.querySelector('.player video')?.playbackRate === 1.5)
  }
  await page.getByRole('button', { name: '暂停', exact: true }).tap()
  if (!resume) await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  // Cover both a stuck clock and a real seeked arriving before the picture.
  await holdPausedPosition(video, resume || !safari)
  const rail = page.getByRole('slider', { name: '播放进度' })
  await rail.focus()
  await page.keyboard.press('Shift+ArrowRight')
  await page.keyboard.press('Space')
  if (!resume) await page.keyboard.press('Space')
  const pending = page.locator('.details').getByText('正在定位')
  await pending.waitFor()
  await page.waitForFunction(safari => window.held.frames.length && (safari ? window.held.changes.length >= 2 :
    performance.now() - window.held.at > 950), safari)
  const state = await video.evaluate(v => ({
    changes: window.held.changes, writes: window.held.writes, paused: v.paused, muted: v.muted,
    selected: v.videoTracks?.[0]?.selected, native: v.audioTracks?.[0]?.enabled
  }))
  assert.ok(state.paused && state.writes.length === 1 && state.writes[0] >= 5)
  assert.deepEqual(state.changes.map(([selected]) => selected), safari ? [false, true] : [])
  if (safari) assert.ok(state.selected && state.native !== resume && state.changes[0][1] >= 880)
  assert.equal(state.muted, safari && resume)
  assert.ok(await pending.isVisible())
  const button = name => page.getByRole('button', { name, exact: true })
  await button(resume ? '暂停' : '播放').tap()
  await button(resume ? '播放' : '暂停').tap()
  assert.ok(await video.evaluate(v => v.paused))
  if (resume) {
    await page.getByLabel('播放速度').selectOption({ label: '2×' })
    await page.getByRole('button', { name: '静音', exact: true }).tap()
  }
  await page.evaluate(() => window.held.release())
  await rail.locator('.preview').waitFor({ state: 'detached' })
  assert.equal(await pending.count(), 0)
  const result = await video.evaluate(v => ({ time: v.currentTime, paused: v.paused, speed: v.playbackRate, muted: v.muted }))
  assert.equal(result.paused, !resume)
  assert.equal(result.muted, resume)
  assert.equal(result.speed, resume ? 2 : 1.5)
  assert.ok(result.time >= state.writes[0] - 0.08 && result.time < state.writes[0] + 1)
  assert.match(await copy(), /^#1 .*定位 1 次/m)
})

test('[A1 A6] deep sound readings match the real output and restart when the same clip is unmuted again', async t => {
  const { page, brief, down, copy } = await measured(t, videoFeed)
  const independent = process.env.MATRIX_BROWSER === 'webkit' && process.platform !== 'linux'
  await page.route('**/tone.mp4', serveTone)
  if (independent) await page.addInitScript(() => {
    window.AudioContext = class extends AudioContext {
      constructor(...args) {
        super(...args)
        window.soundContext = this
      }
    }
  })
  await enableDeep(page)
  await page.locator('#card-0 .img').tap()
  await brief.tap()
  await down()
  const video = page.locator('.player video')
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.2)
  let previous = 0
  for (const speed of [1.5, 2]) {
    await page.getByRole('button', { name: '打开声音', exact: true }).tap()
    if (independent) await page.getByTitle(/声音 \d+/).waitFor()
    assert.equal(await video.evaluate(v => !v.muted && (!v.audioTracks || v.audioTracks[0]?.enabled)), true)
    const native = await copy()
    assert.match(native, /请求静音→开声 · 原生静音关 · 输出原生/)
    assert.doesNotMatch(native, /输出原生.* · 接管 \d+/)
    if (independent) {
      // Decoding can finish while WebKit is still resuming the audio clock.
      // Changing speed during suspension correctly keeps native audio.
      const at = await page.evaluate(() => window.soundContext.currentTime)
      await page.waitForFunction(time => window.soundContext.state === 'running' && window.soundContext.currentTime > time, at)
    }
    await page.getByLabel('播放速度').selectOption({ label: speed + '×' })
    await page.waitForFunction(speed => document.querySelector('.player video')?.playbackRate === speed, speed)
    const state = await video.evaluate(v => ({ muted: v.muted, enabled: v.audioTracks?.[0]?.enabled }))
    const text = await copy()
    assert.ok(text.includes('目标 1×→' + speed + '× · 实际 ' + speed + '×'))
    if (independent) {
      assert.deepEqual(state, { muted: true, enabled: false }, text)
      const timing = text.match(/输出独立音轨 · 准备 (\d+) · 已备 (\d+) · 接管 (\d+)/)
      assert.ok(timing, text)
      const [prepare, ready, takeover] = timing.slice(1).map(Number)
      assert.ok(prepare > previous && ready >= prepare && takeover >= ready, JSON.stringify({ previous, prepare, ready, takeover }))
      assert.ok(text.includes('累计接管 ' + (previous ? 2 : 1) + ' 次'))
      previous = takeover
    } else {
      assert.equal(state.muted, false)
      assert.match(text, /原生静音关 · 输出原生/)
      assert.doesNotMatch(text, /输出独立音轨|累计接管/)
    }
    await page.getByRole('button', { name: '静音', exact: true }).tap()
    assert.equal(await video.evaluate(v => v.muted && (!v.audioTracks || v.audioTracks[0]?.enabled)), true)
    assert.match(await copy(), /请求静音 · 原生静音开 · 输出静音/)
  }
})
