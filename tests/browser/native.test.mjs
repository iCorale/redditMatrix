import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'
import { launchBrowser } from './launch.mjs'
import { preview } from 'vite'

test('native build loads assets and routes from the web root', async t => {
  const outDir = await mkdtemp(join(tmpdir(), 'rm-native-'))
  t.after(() => rm(outDir, { recursive: true, force: true }))
  await promisify(execFile)(process.execPath, ['scripts/build.mjs', 'native', outDir])
  const server = await preview({
    mode: 'native', build: { outDir }, logLevel: 'error',
    preview: { host: '127.0.0.1', port: 0 }
  })
  t.after(() => server.httpServer.close())
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port
  const browser = await launchBrowser()
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  await page.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === origin) {
      if (url.pathname.startsWith('/redditMatrix/')) errors.push(url.pathname)
      return route.continue()
    }
    if (url.hostname === 'www.reddit.com' && url.pathname.endsWith('.json')) {
      return route.fulfill({ json: { data: { children: [] }, names: [] } })
    }
    return route.abort()
  })
  await page.goto(origin + '/r/space')
  await page.getByText('这里没有可以显示的图片').waitFor({ timeout: 5000 })
  await page.locator('.sort').nth(1).click()
  await page.getByText('这里没有可以显示的图片').waitFor({ timeout: 5000 })
  assert.equal(new URL(page.url()).pathname, '/r/space')
  await page.keyboard.press('/')
  await page.locator('#searchbar').fill('night sky')
  await page.locator('#searchbar').press('Enter')
  await page.getByText('没有搜到图片').waitFor({ timeout: 5000 })
  assert.equal(page.url(), origin + '/r/space?q=night%20sky')
  await page.goBack()
  await page.getByText('这里没有可以显示的图片').waitFor({ timeout: 5000 })
  assert.equal(page.url(), origin + '/r/space')
  assert.deepEqual(errors, [])
})
