// Match tests/browser/experience.mjs up to the requested stopping point.
// A ready DOM frame is a proxy for paint, not a hardware display time.
import assert from 'node:assert/strict'
import { preview } from 'vite'
import { fixture, rows, homeUrl } from '../../../tests/browser/fixture.mjs'
import { png } from '../../../tests/support/png.mjs'
import { rounded, scriptName } from './samples.mjs'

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

async function sample(t, base, measure, expectedDownloads) {
  const { page, calls } = await fixture(t, () => listing, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(observe)
  let downloads = 0
  await page.route(url, route => {
    downloads++
    return route.fulfill({ contentType: 'image/png', headers: { 'Access-Control-Allow-Origin': '*' }, body: photo })
  })
  await page.route(base + '**', route => route.continue())
  const files = []
  page.on('request', request => {
    if (request.resourceType() === 'script') files.push(scriptName(request))
  })
  await page.goto(base + 'r/space')
  await page.waitForFunction(() => window.experience.firstMs > 0)
  const ms = await measure(page)
  assert.equal(downloads, expectedDownloads)
  assert.equal(calls.length, 1)
  assert.ok(Number.isFinite(ms) && ms > 0)
  assert.ok(files.every(file => !/Lightbox|diagnostic|measurement/.test(file)))
  return { ms, files: files.sort() }
}

export async function compareGrid(t, { label, pairs, measure, downloads }) {
  const outDir = process.env.TRIAL_SITE
  assert.ok(outDir, 'TRIAL_SITE must point to the trial build')
  const other = await preview({
    build: { outDir },
    logLevel: 'error',
    preview: { host: '127.0.0.1', port: 0 }
  })
  t.after(() => new Promise(resolve => void other.httpServer.close(resolve)))
  const sites = {
    base: homeUrl(),
    trial: 'http://127.0.0.1:' + other.httpServer.address().port + '/redditMatrix/'
  }

  const results = { base: [], trial: [] }
  const requests = new Set()
  for (let i = 0; i <= pairs; i++) {
    for (const name of i % 2 ? ['base', 'trial'] : ['trial', 'base']) {
      await t.test(name + ' ' + i, async sub => {
        const { ms, files } = await sample(sub, sites[name], measure, downloads)
        if (i > 0) results[name].push(ms)
        requests.add(JSON.stringify(files))
      })
      assert.equal(results[name].length, i, 'sample failed')
    }
  }
  assert.equal(requests.size, 1)
  console.log(label + '_SCRIPTS', ...requests)
  console.log(label + '_TIMES', JSON.stringify(results))
  for (const [key, values] of Object.entries(results)) {
    console.log(label + '_RESULT', key, 'n', values.length, ...rounded(values))
  }
}
