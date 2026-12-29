import { test } from 'node:test'
import { compareGrid } from './grid.mjs'

async function measure(page) {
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
  return page.evaluate(() => window.experience.targetMs)
}

test('alternate to the large thumbnail, before opening the viewer, same Chromium process', async t => {
  await compareGrid(t, { label: 'TARGET', pairs: 120, downloads: 1, measure })
})
