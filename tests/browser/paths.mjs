import assert from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'
import { test } from 'node:test'
import { budgetTable, measureAssets } from '../../scripts/report-size.mjs'
import { greyJpeg } from '../support/jpeg.mjs'
import { afterPaint, fixture, homeInput, homeUrl, origin, rows, site } from './fixture.mjs'

// Use the exact production files seen by a cold browser. Repeated requests for a
// worker count once. The preview server's compression and image bytes don't count.
test('cold code paths on a 390 × 844 touch screen', async t => {
  const { sizes } = await measureAssets(site)
  const paths = []
  for (const scenario of ['home', 'feed', 'large']) {
    const posts = rows(40)
    const large = scenario === 'large'
    if (large) Object.assign(posts[0].data, { width: 4000, height: 3000, url: 'https://images.example/large.jpg' })
    const { page, open } = await fixture(t, () => posts, true)
    await page.setViewportSize({ width: 390, height: 844 })
    const requested = new Set()
    const prefix = new URL(homeUrl() + 'assets/').pathname
    page.on('request', request => {
      const url = new URL(request.url())
      if (url.origin === origin && url.pathname.startsWith(prefix) && /\.(js|css|wasm)$/.test(url.pathname)) {
        requested.add(decodeURIComponent(url.pathname.slice(prefix.length)))
      }
    })
    async function record(name, limit) {
      await afterPaint(page)
      assert.ok(requested.size, 'No application assets observed')
      let bytes = 0
      for (const file of requested) {
        assert.ok(sizes.has(file), 'Missing built asset ' + file)
        bytes += sizes.get(file)
      }
      paths.push([name, bytes, limit])
    }
    if (scenario === 'home') {
      await page.goto(homeUrl())
      await page.waitForSelector(homeInput)
      await record('首页', 60)
      continue
    }
    if (large) {
      const body = greyJpeg(4000, 3000)
      await page.route('**/large.jpg', route => route.fulfill({
        body, contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' }
      }))
    }
    await open()
    await page.waitForSelector('#card-0 .shown')
    if (!large) await record('普通版块', 85)
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector(large ? '[data-region-photo].visible' : '[data-photo].visible')
    await record(large ? '大 JPEG 版块 → 灯箱' : '普通版块 → 灯箱', large ? 205 : 130)
  }
  const report = '### Chromium 冷启动路径 · 仅观察，超限不阻断\n\n' + budgetTable(paths) + '\n'
  t.diagnostic(report)
  if (process.env.GITHUB_STEP_SUMMARY) await appendFile(process.env.GITHUB_STEP_SUMMARY, report)
})
