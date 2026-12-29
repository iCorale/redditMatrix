// Local measurements, real HTMLMediaElement and compositor callbacks; no site traffic.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, rows, homeUrl } from '../../../tests/browser/fixture.mjs'
import { serveTone } from '../../../tests/browser/tone.mjs'
import { labels, scriptName } from './samples.mjs'

const media = [
  ...rows(1),
  {
    data: {
      name: 't3_tone',
      title: 'Video',
      url: 'https://images.example/tone.mp4',
      width: 160,
      height: 90,
      thumbnail: 'https://images.example/still.svg'
    }
  },
  ...rows(42, 'later')
]
const modes = Object.keys(labels)
const cycle = Number(process.env.CYCLE || 0)
const repeat = Number(process.env.REPEAT || 5)
assert.ok(Number.isSafeInteger(cycle) && cycle >= 0, 'CYCLE must be a non-negative integer')
assert.ok(Number.isSafeInteger(repeat) && repeat > 0, 'REPEAT must be a positive integer')

async function run(t, mode) {
  const { page, calls } = await fixture(t, () => media, true)
  await page.setViewportSize({ width: 390, height: 844 })
  const chunks = new Set()
  page.on('request', r => {
    if (r.resourceType() === 'script') chunks.add(scriptName(r))
  })
  let ranges = 0
  await page.route('**/tone.mp4', route => {
    ranges++
    return serveTone(route)
  })
  await page.addInitScript(() => {
    const rvfc = HTMLVideoElement.prototype.requestVideoFrameCallback
    let at, target, before, lastPaint
    const result = (window.bench = { gapMs: 0, visibleSpinner: false, clips: 0 })
    function timed(value) {
      return Math.round(value * 10) / 10
    }
    function inspect() {
      const player = document.querySelector('.player video')
      const cover = document.querySelector('.loading-poster, .img-wrap > canvas.slide')
      if (document.querySelector('.clip-spinner')) result.visibleSpinner = true
      if (!player || document.querySelector('.img-wrap.covering')) return
      target = player
      const elapsed = timed(performance.now() - at)
      result.topMs ??= elapsed
      if (!cover) result.revealMs ??= elapsed
    }
    document.addEventListener(
      'touchend',
      () => {
        if (!window.armed || at !== undefined) return
        at = lastPaint = performance.now()
        const observer = new MutationObserver(inspect)
        observer.observe(document.querySelector('.overlay'), {
          childList: true,
          subtree: true,
          attributes: true,
          attributeFilter: ['class']
        })
        requestAnimationFrame(function measure(now) {
          result.gapMs = Math.max(result.gapMs, timed(now - lastPaint))
          lastPaint = Math.max(now, lastPaint)
          inspect()
          if (now - at < 460 || result.revealMs === undefined || result.advanceMs === undefined)
            requestAnimationFrame(measure)
          else {
            result.clips = document.querySelectorAll('.player video').length
            result.rate = target.playbackRate
            result.muted = target.muted
            window.front = target
            observer.disconnect()
            window.complete = true
          }
        })
      },
      { capture: true }
    )
    HTMLVideoElement.prototype.requestVideoFrameCallback = function (fn) {
      return rvfc.call(this, (now, info) => {
        if (
          at !== undefined &&
          !window.complete &&
          this.isConnected &&
          this.readyState >= 2 &&
          this.matches('.player video')
        ) {
          const elapsed = timed(performance.now() - at)
          result.frameMs ??= elapsed
          if (this.paused || this.seeking || !Number.isFinite(info.mediaTime)) before = undefined
          else {
            if (before !== undefined && info.mediaTime > before) result.advanceMs ??= elapsed
            before = info.mediaTime
          }
        }
        fn(now, info)
      })
    }
  })
  await page.goto(homeUrl() + 'r/space' + (['brief', 'expanded'].includes(mode) ? '?debug=1' : ''))
  if (mode === 'deep') {
    await page.getByRole('button', { name: '换帖测量' }).tap()
    await page.getByRole('switch').tap()
    await page.getByRole('radio', { name: '深度诊断' }).tap()
    await page.getByRole('button', { name: '关闭报告' }).tap()
  }
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  if (mode !== 'off') await page.locator('.brief').waitFor()
  if (mode === 'deep' || mode === 'expanded') {
    await page.locator('.brief').tap()
    await page.locator('.diagnostics footer button:not([disabled])').last().waitFor()
    await page.getByText('复制', { exact: true }).waitFor()
  }
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const panel = page.locator('.overlay')
  const point = clientY => [{ clientX: 180, clientY, identifier: 0 }]
  await panel.dispatchEvent('touchstart', { touches: point(580) })
  await panel.dispatchEvent('touchmove', { touches: point(210) })
  await page.waitForSelector('.page canvas.slide')
  await page.evaluate(() => {
    window.armed = true
  })
  await panel.dispatchEvent('touchend', { changedTouches: point(210) })
  await page.waitForFunction(() => window.complete)
  const sample = await page.evaluate(() => ({
    ...window.bench,
    reported: document.querySelector('.brief')?.innerText
  }))
  assert.ok(sample.advanceMs >= sample.frameMs && sample.revealMs >= 0 && sample.clips === 1)
  assert.ok(sample.muted && (sample.rate === 1 || Math.abs(sample.rate - 1.001) < 0.00001))
  if (mode === 'off') {
    assert.equal(sample.reported, undefined)
    assert.ok(
      !Array.from(chunks).some(n =>
        /diagnosticTools|measurement\.svelte|CopyReport|MeasurementReport/.test(n)
      )
    )
  } else assert.match(sample.reported, /首帧 \d+ ms/)
  assert.equal(calls.length, 1)
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.waitForFunction(
    () => window.front.paused && !window.front.hasAttribute('src') && !window.front.isConnected
  )
  return { ...sample, mode, ranges, chunks: [...chunks].sort() }
}

for (let index = 0; index < repeat; index++) {
  for (let i = 0; i < modes.length; i++) {
    const mode = modes[(cycle + index + i) % modes.length]
    test(mode + ' ' + index, async t => {
      const record = await run(t, mode)
      console.log('VIDEO_BENCH ' + JSON.stringify({ index, ...record }))
    })
  }
}
