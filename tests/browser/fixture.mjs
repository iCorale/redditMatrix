import assert from 'node:assert/strict'
import { after, before } from 'node:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBrowser } from './launch.mjs'
import { build, preview } from 'vite'

let browser, server, outDir
export let origin, site
before(async () => {
  // A deployment previews its exact staging directory. Only delete a directory we created.
  const staging = process.env.MATRIX_TEST_BUILD
  if (!staging) outDir = await mkdtemp(join(tmpdir(), 'rm-browser-'))
  site = staging || outDir
  const config = { build: { outDir: site }, logLevel: 'error' }
  if (!staging) await build(config)
  server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } })
  origin = 'http://127.0.0.1:' + server.httpServer.address().port
  browser = await launchBrowser()
})

after(async () => {
  await browser?.close()
  server?.httpServer.close()
  if (outDir) await rm(outDir, { recursive: true, force: true })
})

export const rows = (count, prefix = 'sky') => Array.from({ length: count }, (_, i) => ({
  data: { name: 't3_' + prefix + i, title: prefix + i, width: 1200, height: 900,
    url: 'https://images.example/' + prefix + i + '.svg' }
}))

export const directoryUrl = 'https://redditmetrix.com/discover.json'

export async function fixture(t, listing = () => rows(60), touch = false, directory = [], deviceScaleFactor = 1) {
  const context = await browser.newContext({
    viewport: { width: 900, height: 650 }, reducedMotion: 'reduce', hasTouch: touch, deviceScaleFactor
  })
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  // Hold every frame this many milliseconds, to replay a runner without a GPU.
  const jank = Number(process.env.MATRIX_JANK)
  if (jank) await context.addInitScript(ms => {
    const hold = () => {
      const end = performance.now() + ms
      while (performance.now() < end);
      requestAnimationFrame(hold)
    }
    requestAnimationFrame(hold)
  }, jank)
  const calls = [], errors = []
  context.on('weberror', error => errors.push(error.error().message))
  t.after(async () => {
    await context.close()
    assert.deepEqual(errors, [])
  })
  await page.context().route('**/*', async route => {
    const url = new URL(route.request().url())
    if (url.href === directoryUrl && directory !== null) {
      return route.fulfill({
        json: { names: directory },
        headers: { 'Access-Control-Allow-Origin': '*' }
      })
    }
    if (url.origin === origin) return route.continue()
    if (url.host === 'images.example') return route.fulfill({
      contentType: 'image/svg+xml',
      body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="blue"/></svg>'
    })
    if (url.host !== 'www.reddit.com') return route.abort()
    if (url.pathname.endsWith('/related.json')) return route.fulfill({ json: { names: [] } })
    calls.push(url)
    const result = await listing(calls.length, url)
    if (typeof result === 'number') return route.fulfill({ status: result })
    return route.fulfill({ json: { data: { children: result } } })
  })
  const open = () => page.goto(origin + '/redditMatrix/r/space')
  return { page, calls, open }
}

export function afterPaint(page) {
  return page.evaluate(() => new Promise(resolve => {
    requestAnimationFrame(() => requestAnimationFrame(resolve))
  }))
}

export const homeUrl = () => origin + '/redditMatrix/'
export const homeInput = 'input[aria-label="版块名或链接"]'
export const recent = page => page.evaluate(() => {
  // The UI updates optimistically. Queue the assertion behind the submitted
  // write, so it still checks the exact saved list without a sleep.
  const key = 'CapacitorStorage.subreddits'
  const read = () => JSON.parse(localStorage.getItem(key) || '[]')
  return navigator.locks ? navigator.locks.request(key, read) : read()
})

export async function searchFor(page, text) {
  await page.keyboard.press('/')
  const input = page.locator('#searchbar')
  await input.fill(text)
  await input.press('Enter')
  await page.waitForSelector('.query')
}

export async function assertSeparated(page, selectors) {
  await afterPaint(page)
  const boxes = await page.evaluate(list => list.map(selector => {
    const el = document.querySelector(selector)
    if (!el?.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return null
    const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
    if (!width || !height || top < -0.5 || left < -0.5 || right > innerWidth + 0.5 || bottom > innerHeight + 0.5) return null
    return { selector, left, top, right, bottom }
  }), selectors)
  assert.ok(boxes.every(Boolean), JSON.stringify({ selectors, boxes }))
  for (const [i, a] of boxes.entries()) {
    for (const b of boxes.slice(i + 1)) {
      assert.ok(a.right <= b.left + 0.5 || b.right <= a.left + 0.5 || a.bottom <= b.top + 0.5 ||
        b.bottom <= a.top + 0.5, JSON.stringify({ a, b }))
    }
  }
}

export async function interruptRestore(page, { key, scroll } = {}) {
  // Hold the first restore frame so new input always interrupts it.
  await page.evaluate(async ({ key, scroll }) => {
    const frame = window.requestAnimationFrame
    const pending = []
    window.requestAnimationFrame = callback => pending.push(callback)
    try {
      for (const step of scroll == null ? [-1, 1] : [-1]) {
        await new Promise(resolve => {
          window.addEventListener('popstate', () => setTimeout(resolve, 0), { once: true })
          history.go(step)
        })
        if (step === -1 && key) window.dispatchEvent(new KeyboardEvent('keydown', { key }))
      }
      if (scroll != null) {
        window.dispatchEvent(new WheelEvent('wheel', { deltaY: scroll }))
        scrollTo(0, scroll)
      }
    } finally {
      window.requestAnimationFrame = frame
      for (const callback of pending) requestAnimationFrame(callback)
    }
  }, { key, scroll })
}

export const viewerChunk = /\/assets\/Lightbox-[^/]+\.js$/

export async function delayChunk(t, page, chunk = viewerChunk) {
  let finish
  const pending = new Promise(resolve => { finish = resolve })
  t.after(() => finish())
  let requests = 0
  await page.route(chunk, async route => {
    requests++
    await pending
    await route.continue()
  })
  return { finish, get requests() { return requests } }
}
