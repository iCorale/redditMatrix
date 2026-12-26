// Local, synthetic measurements. Use browser time throughout, excluding driver
// waits. A ready DOM frame is a proxy for paint, not a hardware display time.
import assert from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'
import { test } from 'node:test'
import { png } from '../support/png.mjs'
import { afterPaint, fixture, rows } from './fixture.mjs'

function observe() {
  const stats = window.experience = { longTasks: 0, peakCards: 0 }
  const observer = new PerformanceObserver(list => {
    stats.longTasks += list.getEntries().filter(entry => entry.startTime >= stats.start &&
      entry.startTime < (stats.stop ?? Infinity)).length
  })
  observer.observe({ type: 'longtask' })
  function watch(name, selector, start) {
    function check() {
      const rect = document.querySelector(selector)?.getBoundingClientRect()
      if (rect?.width && rect.bottom > 0 && rect.top < innerHeight) stats[name] = performance.now() - start
      else requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
  }
  watch('firstMs', '.masonry .shown', 0)
  addEventListener('click', event => {
    if (event.target.closest('.masonry')) watch('openMs', '[data-photo].visible', performance.now())
    else if (event.target.closest('button[aria-label="1:1 原始大小"]')) watch('detailMs', 'canvas.detail', performance.now())
  }, true)
}

const width = 8100, height = 4000
const line = Buffer.alloc(width + 1)
for (let x = 0; x < width; x += 2) line[x + 1] = 255
const photo = png(width, height, 0, Buffer.alloc(line.length * height, line))
const listing = rows(240)
const url = 'https://images.example/stripes.png'
Object.assign(listing[80].data, { width, height, url })

async function sample(t) {
  const { page, open, calls } = await fixture(t, () => listing, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(observe)
  let downloads = 0
  await page.route(url, route => {
    downloads++
    return route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: photo })
  })
  await open()
  await page.waitForFunction(() => window.experience.firstMs > 0)
  // The first 80 cards are equal-height images in a single column.
  await page.evaluate(async () => {
    const top = index => document.querySelector('#card-' + index).getBoundingClientRect().top
    const stats = window.experience
    stats.targetY = scrollY + top(0) + 80 * (top(1) - top(0)) - 150
    stats.start = performance.now()
    const sampleCards = () => {
      stats.peakCards = Math.max(stats.peakCards, document.querySelectorAll('.masonry > div').length)
    }
    for (const fraction of [0.25, 0.5, 0.75, 1.25, 1]) {
      await new Promise(resolve => void requestAnimationFrame(resolve))
      window.scrollTo({ top: stats.targetY * fraction, behavior: 'instant' })
      sampleCards()
    }
    const landed = performance.now()
    function check() {
      sampleCards()
      const inView = el => {
        const rect = el.getBoundingClientRect()
        return rect.height && rect.top < innerHeight && rect.bottom > 0
      }
      if (stats.scrollMs == null && [...document.querySelectorAll('.masonry .shown')].some(inView)) {
        stats.scrollMs = performance.now() - landed
      }
      const target = document.querySelector('#card-80 .shown')
      if (target && inView(target)) {
        stats.stop = performance.now()
        stats.targetMs = stats.stop - landed
      } else requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
  })
  await page.waitForFunction(() => window.experience.targetMs > 0, null, { timeout: 15000 })
  const card = page.locator('#card-80 .img')
  const before = (await card.boundingBox()).y
  await card.tap()
  await page.waitForFunction(() => window.experience.openMs > 0)
  await page.getByRole('button', { name: '1:1 原始大小' }).tap()
  await page.waitForFunction(() => window.experience.detailMs > 0)
  await page.keyboard.press('Escape')
  await page.waitForSelector('canvas.detail', { state: 'detached' })
  await page.goBack()
  await page.waitForSelector('#card-80 .img:focus')
  await afterPaint(page)
  const driftPx = Math.abs((await card.boundingBox()).y - before)
  const { firstMs, scrollMs, targetMs, openMs, detailMs, peakCards, longTasks } = await page.evaluate(() => window.experience)
  assert.equal(calls.length, 1)
  assert.equal(downloads, 1)
  assert.ok(driftPx <= 1, 'same card moved on return by ' + driftPx + ' CSS px')
  return { firstMs, scrollMs, targetMs, openMs, detailMs, longTasks, peakCards, driftPx, listings: calls.length, downloads }
}

test('touch feed, direction change, viewer, 1:1 detail and return', async t => {
  const samples = []
  for (let i = 0; i < 5; i++) {
    await t.test('fresh context ' + (i + 1), async sub => {
      samples.push(await sample(sub))
    })
    if (samples.length !== i + 1) return
  }
  const lines = ['| Metric | Median | Min | Max |', '| --- | ---: | ---: | ---: |']
  for (const key of Object.keys(samples[0])) {
    const values = samples.map(sample => sample[key]).sort((a, b) => a - b)
    assert.ok(values.every(Number.isFinite))
    lines.push('| ' + key + ' | ' + [values[2], values[0], values[4]].map(v => +v.toFixed(1)).join(' | ') + ' |')
  }
  const report = '### Chromium · 390 × 844 · 5 synthetic journeys\n\n' + lines.join('\n') + '\n\n'
  t.diagnostic(report)
  if (process.env.MATRIX_UX_SAMPLES === '1') t.diagnostic('MATRIX_UX_SAMPLES ' + JSON.stringify(samples))
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report)
})
