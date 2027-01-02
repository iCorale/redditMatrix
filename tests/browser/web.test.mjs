import assert from 'node:assert/strict'
import { test } from 'node:test'
import { serveTone } from './tone.mjs'
import { build } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { afterPaint, fixture, homeInput, homeUrl, recent, rows } from './fixture.mjs'

test('client runes preserve raw cards and only invalidate consumers of changed state', async t => {
  const { page } = await fixture(t)
  // Compile separately so no test globals or instrumentation ship in the app.
  const [{ output }] = await build({
    configFile: false, logLevel: 'error', plugins: [svelte()],
    build: {
      write: false,
      lib: { entry: 'tests/support/runes.svelte.ts', name: 'RunesTest', formats: ['iife'] }
    }
  })
  await page.addScriptTag({ content: output[0].code })
  const measured = await page.evaluate(() => window.RunesTest.measure())
  assert.deepEqual(measured, {
    sameSnapshot: true, sameCards: true, sizes: [1, 2], busy: [null, 'next', null],
    jumps: ['idle', 'preparing', 'idle', 'unbound'], messages: [null, 'last', null]
  })
})

test('changing custom colours keeps a single system listener until the scheme changes', async t => {
  const { page } = await fixture(t)
  await page.addInitScript(() => {
    const match = window.matchMedia.bind(window)
    window.themeListeners = { added: 0, removed: 0 }
    window.matchMedia = query => {
      const media = match(query)
      if (query === '(prefers-color-scheme: light)') {
        for (const [method, field] of [['addEventListener', 'added'], ['removeEventListener', 'removed']]) {
          const original = media[method].bind(media)
          media[method] = (...args) => {
            window.themeListeners[field]++
            return original(...args)
          }
        }
      }
      return media
    }
  })
  await page.goto(homeUrl() + 'settings')
  const color = page.locator('input[type=color]')
  await color.waitFor({ state: 'attached' })
  const listeners = () => page.evaluate(() => window.themeListeners)
  assert.deepEqual(await listeners(), { added: 1, removed: 0 })
  for (const hex of ['#abcabc', '#123456', '#efefef']) {
    await color.evaluate((node, hex) => {
      node.value = hex
      node.dispatchEvent(new Event('input', { bubbles: true }))
    }, hex)
    await afterPaint(page)
  }
  assert.deepEqual(await listeners(), { added: 1, removed: 0 })
  await page.getByRole('radio', { name: '深色' }).click()
  assert.deepEqual(await listeners(), { added: 1, removed: 1 })
  await page.getByRole('radio', { name: '跟随系统' }).click()
  assert.deepEqual(await listeners(), { added: 2, removed: 1 })
})

test('a blocked initial settings read recovers on focus without saving the fallback', async t => {
  const { page } = await fixture(t)
  await page.addInitScript(() => {
    const key = 'CapacitorStorage.theme.v2'
    localStorage.setItem(key, JSON.stringify({ scheme: 'dark', accent: 'sky' }))
    const read = Storage.prototype.getItem
    const write = Storage.prototype.setItem
    window.blocked = true
    window.themeWrites = 0
    Storage.prototype.getItem = function (name) {
      if (window.blocked && key === name) throw Error('unavailable')
      return read.call(this, name)
    }
    Storage.prototype.setItem = function (name, value) {
      if (key === name) window.themeWrites++
      write.call(this, name, value)
    }
  })
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('radio', { name: '跟随系统', checked: true }).waitFor()
  await page.evaluate(() => {
    window.blocked = false
    window.dispatchEvent(new Event('focus'))
  })
  await page.waitForSelector('html[data-scheme="dark"][data-accent="sky"]')
  assert.equal(await page.evaluate(() => window.themeWrites), 0)
})

test('[A8] concurrent edits to different fields merge even when both tabs started with the same theme', async t => {
  const { page } = await fixture(t)
  const other = await page.context().newPage()
  other.setDefaultTimeout(5000)
  for (const tab of [page, other]) {
    await tab.goto(homeUrl() + 'settings')
    await tab.getByRole('radio', { name: '跟随系统', checked: true }).waitFor()
  }
  // Hold the shared key until both tabs have enqueued their edits.
  await page.evaluate(() => new Promise(resolve => {
    navigator.locks.request('CapacitorStorage.theme.v2', () => new Promise(release => {
      window.releaseTheme = release
      resolve()
    }))
  }))
  try {
    await Promise.all([
      page.getByRole('radio', { name: '浅色' }).click(),
      other.getByRole('button', { name: '天空' }).click()
    ])
    assert.equal(await page.evaluate(() => localStorage.getItem('CapacitorStorage.theme.v2')), null)
  } finally {
    await page.evaluate(() => window.releaseTheme())
  }
  for (const tab of [page, other]) {
    await tab.waitForSelector('html[data-scheme="light"][data-accent="sky"]')
  }
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))),
    { scheme: 'light', accent: 'sky', customAccent: '' })
})

test('[A8] a repeated retry failure remains actionable and recovery merges a second tab’s accent', async t => {
  const { page } = await fixture(t)
  const other = await page.context().newPage()
  other.setDefaultTimeout(5000)
  await Promise.all([page.goto(homeUrl() + 'settings'), other.goto(homeUrl() + 'settings')])
  await other.getByRole('radio', { name: '跟随系统' }).waitFor()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    window.recover = () => { Storage.prototype.setItem = write }
    Storage.prototype.setItem = function (key, value) {
      if (key === 'CapacitorStorage.theme.v2') throw Error('full')
      write.call(this, key, value)
    }
  })
  await page.getByRole('radio', { name: '深色' }).click()
  const retry = page.getByRole('button', { name: '重试' })
  await retry.click()
  await page.getByText('仍有更改未能保存到浏览器').waitFor()
  await other.getByRole('button', { name: '天空' }).click()
  await page.waitForSelector('html[data-scheme="dark"][data-accent="sky"]')
  await page.evaluate(() => window.recover())
  await retry.click()
  await other.waitForSelector('html[data-scheme="dark"][data-accent="sky"]')
  await page.locator('.toast').waitFor({ state: 'detached' })
  assert.deepEqual(await other.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))),
    { scheme: 'dark', accent: 'sky', customAccent: '' })
  await other.evaluate(() => localStorage.removeItem('CapacitorStorage.theme.v2'))
  await page.waitForSelector('html:not([data-scheme]):not([data-accent])')
})

test('the web build reads existing settings in place and persists edits across reloads', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    if (sessionStorage.seeded) return
    sessionStorage.seeded = 'yes'
    localStorage.setItem('CapacitorStorage.theme.v2', JSON.stringify({ scheme: 'dark', accent: 'sky' }))
    localStorage.setItem('CapacitorStorage.subreddits', JSON.stringify(['moon']))
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['stars']))
    localStorage.setItem('CapacitorStorage.covers', JSON.stringify({ moon: 'https://images.example/old.jpg' }))
  })
  await page.goto(homeUrl() + 'settings')
  await page.waitForSelector('html[data-scheme="dark"][data-accent="sky"]')
  await page.getByRole('radio', { name: '浅色' }).click()
  await page.reload()
  await page.waitForSelector('html[data-scheme="light"][data-accent="sky"]')
  await open()
  await page.waitForSelector('#card-0 .shown')
  assert.deepEqual(await recent(page), ['space', 'moon'])
  const data = await page.evaluate(() => [
    JSON.parse(localStorage.getItem('CapacitorStorage.covers')).moon,
    JSON.parse(localStorage.getItem('CapacitorStorage.searches'))
  ])
  assert.deepEqual(data, ['https://images.example/old.jpg', ['stars']])
})

test('colours match the theme when the stylesheet arrives after the script', async t => {
  const { page } = await fixture(t)
  await page.emulateMedia({ colorScheme: 'light' })
  await page.addInitScript(() => localStorage.setItem('CapacitorStorage.theme.v2',
    JSON.stringify({ scheme: 'system', accent: 'rose', customAccent: '#ffee00' })))
  await page.route('**/*.css', async route => {
    await new Promise(resolve => { setTimeout(resolve, 800) })
    await route.continue()
  })
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('radio', { name: '跟随系统' }).waitFor()
  await page.waitForLoadState('load')
  const colours = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement)
    return [document.querySelector('meta[name="theme-color"]').content, style.getPropertyValue('--accent-color')]
  })
  // Bright yellow is unreadable on the light background, so it is darkened.
  assert.deepEqual(colours, ['#f4f4f6', '#635d00'])
})

test('system theme follows the OS, manual choices stay fixed and reset restores live updates', async t => {
  const { page } = await fixture(t)
  const checkScheme = scheme => page.waitForFunction(expected => {
    const style = getComputedStyle(document.documentElement)
    return style.colorScheme === expected &&
      document.querySelector('meta[name="theme-color"]').content === style.getPropertyValue('--background-color').trim()
  }, scheme)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('radio', { name: '跟随系统' }).waitFor()
  await checkScheme('dark')
  await page.emulateMedia({ colorScheme: 'light' })
  await checkScheme('light')
  assert.equal(await page.evaluate(() => localStorage.getItem('CapacitorStorage.theme.v2')), null)
  await page.getByRole('radio', { name: '深色' }).click()
  await page.getByRole('button', { name: '天空' }).click()
  await page.waitForSelector('html[data-accent="sky"][data-scheme="dark"]')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.emulateMedia({ colorScheme: 'light' })
  await checkScheme('dark')
  await page.getByRole('button', { name: '恢复默认' }).click()
  await checkScheme('light')
  await page.waitForSelector('html:not([data-scheme]):not([data-accent])')
  await page.emulateMedia({ colorScheme: 'dark' })
  await checkScheme('dark')
  // The page changes at once, the saved copy waits for a storage lock.
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.scheme === 'system')
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))),
    { scheme: 'system', accent: 'rose', customAccent: '' })
})

test('removing a filtered search updates the open dialog and survives reload without another feed request', async t => {
  const { page, open, calls } = await fixture(t)
  await page.addInitScript(() => {
    if (!localStorage.getItem('CapacitorStorage.searches')) {
      localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['moon', 'stars']))
    }
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  await page.fill('#searchbar', 'moon')
  await page.getByRole('button', { name: '删除这条记录' }).click()
  await page.getByText('按回车或点搜索').waitFor()
  await page.fill('#searchbar', '')
  assert.equal(await page.locator('dialog .pick').innerText(), 'stars')
  assert.equal(calls.length, 1)
  await page.reload()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  assert.equal(await page.locator('dialog .pick').innerText(), 'stars')
})

test('full browser storage retains the latest edit and retries it on focus without another edit', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('radio', { name: '浅色' }).waitFor()
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    window.recover = () => { Storage.prototype.setItem = write }
    Storage.prototype.setItem = function (key, value) {
      if (key === 'CapacitorStorage.theme.v2') throw new DOMException('full', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
  await page.getByRole('radio', { name: '浅色' }).click()
  await page.getByRole('radio', { name: '深色' }).click()
  await page.getByText('部分更改暂未保存到浏览器').waitFor()
  await afterPaint(page)
  assert.equal(await page.evaluate(() => localStorage.getItem('CapacitorStorage.theme.v2')), null)
  await page.evaluate(() => {
    window.recover()
    window.dispatchEvent(new Event('focus'))
  })
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.scheme === 'dark')
  await page.reload()
  await page.waitForSelector('html[data-scheme="dark"]')
})

test('[A7] a timed out next page stops the viewer spinner and waits for user input', async t => {
  const { page, calls, open } = await fixture(t, n => n === 1 ? rows(2) : [])
  await page.addInitScript(() => {
    const schedule = window.setTimeout
    window.setTimeout = (callback, delay, ...args) => {
      if (delay === 50000) window.expirePage = callback
      return schedule(callback, delay, ...args)
    }
    const request = window.fetch
    window.fetch = (url, options) => {
      if (!window.stalled && String(url).includes('after=t3_sky1')) {
        window.stalled = options.signal
        return new Promise(() => {})
      }
      return request(url, options)
    }
  })
  await open()
  await page.waitForSelector('#card-1 .shown')
  await page.locator('#card-1 .img').click()
  await page.waitForSelector('.btn-spinner')
  await page.evaluate(() => window.expirePage())
  await page.waitForSelector('.btn-spinner', { state: 'detached' })
  await page.locator('.overlay').getByText('下一页未能载入', { exact: false }).waitFor()
  assert.equal(await page.evaluate(() => window.stalled.aborted), true)
  await page.evaluate(() => window.dispatchEvent(new Event('resize')))
  await afterPaint(page)
  assert.equal(calls.length, 1)
  await page.keyboard.press('ArrowDown')
  await page.getByText('已经到底了', { exact: false }).waitFor()
  assert.equal(calls[1].searchParams.get('after'), 't3_sky1')
  assert.equal(calls.length, 2)
})

async function largeFirstPage(page, last) {
  // Generate the large first page in the renderer, without sending its
  // payload over the automation protocol. Subsequent requests use the fixture.
  await page.addInitScript(last => {
    const request = window.fetch
    window.fetch = (url, options) => {
      if (!String(url).includes('/best.json') || String(url).includes('after=')) return request(url, options)
      const children = Array.from({ length: 50_000 }, (_, i) => ({ data: {
        name: 't3_sky' + i, title: 'sky' + i, width: 1200, height: 900,
        url: 'https://images.example/sky' + i + '.svg'
      } }))
      if (last) Object.assign(children.at(-1).data, last)
      return Promise.resolve(new Response(JSON.stringify({ data: { children } })))
    }
  }, last)
}

test('[A4 A6 A8] appending and compacting the list preserves the paused video and its position', async t => {
  const next = Promise.withResolvers()
  t.after(() => next.resolve([]))
  const { page, open } = await fixture(t, () => next.promise)
  await largeFirstPage(page, { url: 'https://images.example/tone.mp4', thumbnail: 'https://images.example/still.svg' })
  await page.route('**/tone.mp4', serveTone)
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight))
  await page.locator('#card-49999 .img').click()
  await page.waitForFunction(() => document.querySelector('.player video')?.currentTime > 0.25)
  await page.keyboard.press('Space')
  await page.waitForFunction(() => document.querySelector('.player video').paused)
  const video = page.locator('.player video')
  const before = await video.evaluate(node => {
    window.originalVideo = node
    node.addEventListener('emptied', () => { window.emptied = true })
    return node.currentTime
  })
  next.resolve(rows(60, 'later'))
  await page.getByText('已释放最早的 10000 张图片', { exact: false }).waitFor({ state: 'attached' })
  await afterPaint(page)
  assert.ok(await video.evaluate((node, time) =>
    node === window.originalVideo && !window.emptied && node.paused && Math.abs(node.currentTime - time) < 0.01, before))
  assert.equal(await page.evaluate(() => history.state.rmLightbox), 't3_sky49999')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="later0"]')
})

for (const viewer of [false, true]) {
  test('compacting 50,000 cards preserves the ' + (viewer ? 'viewer and its return target' : 'visible grid anchor'), async t => {
    const next = Promise.withResolvers()
    const { page, open, calls } = await fixture(t, () => next.promise)
    t.after(() => next.resolve([]))
    page.setDefaultTimeout(15000)
    await largeFirstPage(page)
    await open()
    await page.waitForSelector('#card-0 .shown')
    await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight))
    await page.waitForSelector('#card-49999 .shown')
    await page.waitForSelector('.foot .rm-spinner')
    const photo = page.locator('img.shown[alt="sky49999"]')
    const before = await photo.boundingBox()
    if (!viewer) await page.locator('#card-49999 .img').focus()
    if (viewer) {
      await page.locator('#card-49999 .img').click()
      await page.waitForSelector('[data-photo].visible[alt="sky49999"]')
      await page.waitForSelector('.btn-spinner')
    }
    next.resolve(rows(60, 'later'))
    await page.getByText('已释放最早的 10000 张图片', { exact: false }).waitFor({ state: 'attached' })
    if (viewer) {
      await page.locator('.caption .counter').filter({ hasText: '50000 / 50060+' }).waitFor()
      await page.waitForSelector('[data-photo].visible[alt="sky49999"]')
      await page.keyboard.press('ArrowDown')
      await page.waitForSelector('[data-photo].visible[alt="later0"]')
      await page.keyboard.press('Escape')
      await page.waitForSelector('.overlay', { state: 'detached' })
      await page.waitForFunction(() => {
        const rect = document.querySelector('img.shown[alt="later0"]')?.getBoundingClientRect()
        return rect && rect.y < innerHeight && rect.bottom > 0
      })
    } else {
      await page.waitForSelector('#card-39999 img.shown[alt="sky49999"]')
      await afterPaint(page)
      assert.ok(Math.abs((await photo.boundingBox()).y - before.y) < 2)
      await page.waitForSelector('#card-39999 .img:focus')
    }
    assert.equal(calls.length, 1)
    assert.equal(calls[0].searchParams.get('after'), 't3_sky49999')
  })
}

test('settings keyboard navigation wraps, reverses and restores focus after reset', async t => {
  const { page } = await fixture(t)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(homeUrl() + 'settings')
  const radio = name => page.getByRole('radio', { name })
  const check = async name => {
    assert.equal(await radio(name).getAttribute('aria-checked'), 'true')
    assert.equal(await radio(name).evaluate(el => el === document.activeElement), true)
  }
  await radio('跟随系统').press('ArrowLeft')
  await check('浅色')
  await page.keyboard.press('ArrowRight')
  await check('跟随系统')
  await radio('折叠图集').press('ArrowDown')
  await check('展开图集')
  await page.reload()
  await radio('展开图集').waitFor()
  assert.equal(await radio('展开图集').getAttribute('aria-checked'), 'true')
  await radio('展开图集').press('ArrowUp')
  await check('折叠图集')
  await radio('折叠图集').press('End')
  await check('展开图集')
  await page.keyboard.press('Home')
  await check('折叠图集')
  await radio('深色').click()
  await page.getByRole('button', { name: '恢复默认' }).press('Enter')
  await check('跟随系统')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
})

test('keyboard deletion keeps focus on remaining history controls then returns to the field', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => localStorage.setItem('CapacitorStorage.searches', '["forest","moon","sky"]'))
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  const buttons = page.getByRole('button', { name: '删除这条记录' })
  await buttons.nth(1).press('Enter')
  assert.equal(await page.locator('dialog li:focus-within').innerText(), 'sky')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('dialog li:focus-within').innerText(), 'forest')
  await page.keyboard.press('Enter')
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
})

test('[A1] search can clear the field, submit from the button, and undo a full history wipe', async t => {
  const { page, open, calls } = await fixture(t, (_, url) => rows(60, url.searchParams.get('q') || 'sky'))
  await page.addInitScript(() => {
    localStorage.setItem('CapacitorStorage.searches', JSON.stringify(['moon', 'stars']))
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  await page.fill('#searchbar', 'zzz')
  await page.getByText('按回车或点搜索').waitFor()
  const clear = await page.getByRole('button', { name: '清除搜索词' }).boundingBox()
  assert.ok(clear && clear.width >= 44 && clear.height >= 44)
  await page.getByRole('button', { name: '清除搜索词' }).click()
  assert.equal(await page.inputValue('#searchbar'), '')
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
  await page.getByRole('button', { name: '清除全部' }).click()
  await page.getByText('还没有搜索记录').waitFor()
  await page.getByRole('button', { name: '撤销' }).click()
  await page.getByRole('button', { name: 'moon', exact: true }).waitFor()
  await page.getByRole('button', { name: '清除全部' }).click()
  await page.getByText('还没有搜索记录').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '撤销' }).click()
  await page.keyboard.press('/')
  await page.getByRole('button', { name: 'moon', exact: true }).waitFor()
  await page.fill('#searchbar', 'moon')
  await page.getByRole('button', { name: '搜索', exact: true }).click()
  await page.waitForSelector('.query')
  await page.waitForSelector('#card-0 img.shown[alt="moon0"]')
  assert.equal(calls.length, 2)
})

test('resetting appearance leaves tab measurement enabled', async t => {
  const { page } = await fixture(t)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(homeUrl() + 'settings?debug=1')
  await page.getByRole('radio', { name: '深色' }).waitFor()
  const reset = page.getByRole('button', { name: '恢复默认' })
  assert.equal(await page.getByText('换帖测量').count(), 0)
  assert.equal(await reset.count(), 0)
  await page.getByRole('radio', { name: '深色' }).click()
  await reset.press('Enter')
  assert.equal(await reset.count(), 0)
  await page.goto(homeUrl() + 'r/space')
  await page.getByRole('button', { name: '换帖测量' }).click()
  await page.getByRole('switch', { checked: true }).waitFor()
})

test('a measurement choice survives reload over an earlier debug query', async t => {
  const { page } = await fixture(t)
  const launch = page.getByRole('button', { name: '换帖测量' })
  for (const flag of ['1', '0']) {
    await page.goto(homeUrl() + 'r/space?debug=' + flag + '&keep=1#section')
    await launch.click()
    await page.getByRole('switch', { checked: flag === '1' }).click()
    await page.reload()
    await launch.click()
    await page.getByRole('switch', { checked: flag === '0' }).waitFor()
    assert.equal(new URL(page.url()).searchParams.get('keep'), '1')
    assert.equal(new URL(page.url()).hash, '#section')
  }
})

test('touch choices work in memory when access to sessionStorage is denied', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 375, height: 667 })
  await page.addInitScript(() => {
    Object.defineProperty(window, 'sessionStorage', {
      get() { throw new DOMException('Blocked', 'SecurityError') }
    })
  })
  await open()
  const launch = page.getByRole('button', { name: '换帖测量' })
  await launch.tap()
  await page.getByRole('switch', { checked: false }).tap()
  await page.getByRole('switch', { checked: true }).waitFor()
  await page.getByRole('button', { name: '关闭报告' }).tap()
  await page.getByRole('button', { name: '回到首页' }).tap()
  await page.fill(homeInput, 'earth')
  await page.press(homeInput, 'Enter')
  await launch.tap()
  await page.getByRole('switch', { checked: true }).tap()
  await page.getByRole('switch', { checked: false }).waitFor()
})

test('[A2] the first jump guide leaves the reverse jump visible and tappable', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 720 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('.scroll-btn').tap()
  await page.getByRole('button', { name: '回到顶部' }).waitFor()
  await page.locator('.toast').waitFor()
  const button = await page.locator('.scroll-btn').boundingBox()
  const guide = await page.locator('.toast').boundingBox()
  assert.ok(guide.x + guide.width <= button.x || guide.y + guide.height <= button.y)
  await page.touchscreen.tap(button.x + button.width / 2, button.y + button.height / 2)
  await page.waitForFunction(() => scrollY === 0)
  assert.equal(calls.length, 1)
})

test('[A2 A3] grid guidance ends when the viewer takes over and stays gone on return', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.locator('.scroll-btn').tap()
  const hint = page.getByText('跳到已加载内容的底部，不会请求下一页')
  await hint.waitFor()
  await page.getByRole('button', { name: '回到顶部' }).waitFor()
  await page.locator('#card-59 .img').tap()
  await page.waitForSelector('[data-photo].visible[alt="sky59"]')
  assert.equal(await hint.count(), 0)
  await page.locator('.close-btn').tap()
  await page.waitForSelector('#card-59 .img:focus')
  assert.equal(await hint.count(), 0)
})

test('[A1] home actions keep their tap boxes when pressed at the edge', async t => {
  const { page } = await fixture(t, undefined, true, ['space', 'cats'])
  await page.addInitScript(() => localStorage.setItem('CapacitorStorage.subreddits', '["space"]'))
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(homeUrl())
  await page.fill(homeInput, 'space')
  await page.locator('.cover').waitFor()
  for (const selector of ['.hero .go', '.chip', '.cover', '.edit']) {
    const button = page.locator(selector).first()
    const box = await button.boundingBox()
    assert.ok(box.height >= 44 && box.width >= 44, selector)
    await page.mouse.move(box.x + 1, box.y + box.height / 2)
    await page.mouse.down()
    await afterPaint(page)
    assert.deepEqual(await button.boundingBox(), box, selector)
    assert.ok(await button.evaluate((el, box) =>
      el.contains(document.elementFromPoint(box.x + 1, box.y + box.height / 2)), box))
    await page.mouse.move(1, 1)
    await page.mouse.up()
  }
  await page.locator('.edit').tap()
  const remove = await page.locator('.remove').boundingBox()
  assert.ok(remove.height >= 44 && remove.width >= 44)
})

async function captionFixture(t, before = 0, after = 60) {
  const ids = Array.from({ length: 12 }, (_, i) => 'sky' + i)
  const data = {
    name: 't3_sky', title: 'Sky', author: 'sky_observer', score: 34567, num_comments: 128,
    created_utc: Date.now() / 1000 - 46 * 60, url: 'https://www.reddit.com/gallery/sky',
    is_gallery: true, gallery_data: { items: ids.map(media_id => ({ media_id })) },
    media_metadata: Object.fromEntries(ids.map(id => [id, { status: 'valid', e: 'Image',
      s: { u: 'https://i.redd.it/' + id + '.png', x: 1200, y: 900 } }]))
  }
  const { page, open } = await fixture(t, () => [...rows(before, 'star'), { data }, ...rows(after)], true)
  await page.route('https://i.redd.it/**', route => route.fulfill({ contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"/>' }))
  return { page, open }
}

test('[A4 A6] album fields remain readable at narrow widths and enlarged text', async t => {
  const { page, open } = await captionFixture(t)
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('.caption .album')
  for (const [width, height, size] of [[320, 640, 16], [390, 844, 20], [320, 640, 20], [844, 390, 16]]) {
    await page.setViewportSize({ width, height })
    await page.evaluate(px => document.documentElement.style.fontSize = px + 'px', size)
    await afterPaint(page)
    const clipped = await page.locator('.caption .meta').evaluate(meta => {
      const bounds = meta.getBoundingClientRect()
      return [...meta.children].filter(n => {
        const r = n.getBoundingClientRect()
        return r.left < bounds.left - 1 || r.right > bounds.right + 1 || r.bottom > bounds.bottom + 1 ||
          (n.classList.contains('author') ? r.width < 32 : n.scrollWidth > n.clientWidth + 1)
      }).map(n => n.textContent)
    })
    assert.deepEqual(clipped, [], width + 'px at ' + size)
    await page.getByText('图集 1/12').waitFor()
    await page.getByText('帖子 1 / 61+').waitFor()
  }
})

test('[A4] large counts and enlarged text leave room for every gallery field', async t => {
  const { page, open } = await captionFixture(t, 999, 200)
  await page.setViewportSize({ width: 320, height: 640 })
  await open()
  await page.evaluate(() => document.documentElement.style.fontSize = '20px')
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => {
    const top = i => document.getElementById('card-' + i).getBoundingClientRect().top
    scrollTo(0, 999 * (top(1) - top(0)))
  })
  await page.locator('#card-999 .img').tap()
  await page.getByText('图集 1/12').waitFor()
  for (let i = 0; i < 11; i++) await page.keyboard.press('ArrowRight')
  await page.getByText('图集 12/12').waitFor()
  await page.getByText('帖子 1000 / 1200+').waitFor()
  for (const size of [20, 16]) {
    await page.evaluate(px => document.documentElement.style.fontSize = px + 'px', size)
    await afterPaint(page)
    const overlaps = await page.locator('.caption .foot').evaluate(foot => {
      const fields = [...foot.querySelectorAll('.album,.counter,.meta > span')]
      return fields.filter((field, i) => {
        const r = field.getBoundingClientRect()
        return r.width < 1 || r.left < 0 || r.right > innerWidth || fields.slice(i + 1).some(other => {
          const s = other.getBoundingClientRect()
          return r.left < s.right && r.right > s.left && r.top < s.bottom && r.bottom > s.top
        })
      }).map(el => el.textContent)
    })
    assert.deepEqual(overlaps, [], 'font size ' + size)
  }
})

test('[A1] narrow phone at 125% text shows the input hint and every sort and time range', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(homeUrl())
  const input = page.locator(homeInput)
  await input.waitFor()
  await page.evaluate(() => document.documentElement.style.fontSize = '20px')
  // The platform font can be much narrower than a fallback for mixed Latin and Chinese text.
  for (const font of ['', 'monospace']) {
    const { width, available } = await input.evaluate((el, family) => {
      el.style.fontFamily = family
      const ctx = document.createElement('canvas').getContext('2d')
      const style = getComputedStyle(el)
      ctx.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily
      return { width: ctx.measureText(el.placeholder).width, available: el.clientWidth }
    }, font)
    assert.ok(width <= available, `home hint (${font || 'default'}): ${width}px in ${available}px`)
  }
  await open()
  await page.evaluate(() => document.documentElement.style.fontSize = '20px')
  await page.getByRole('tab', { name: '最受欢迎' }).tap()
  await page.locator('.ranges').waitFor()
  await afterPaint(page)
  for (const selector of ['.sorts', '.ranges']) {
    assert.ok(await page.locator(selector).evaluate(el => el.scrollWidth <= el.clientWidth + 1 &&
      [...el.querySelectorAll('button')].every(b => b.offsetWidth >= 44 && b.offsetHeight >= 44)), selector)
  }
})

test('[A3 A4 A5] a replacement photo owns readiness, errors and release even if the old node fires late', async t => {
  const { page } = await fixture(t)
  // Exercise overlapping actions before the outgoing slide is destroyed.
  const [{ output }] = await build({
    configFile: false, logLevel: 'error', plugins: [svelte()], resolve: { tsconfigPaths: true },
    build: { write: false, lib: {
      entry: 'src/components/lightbox/photoStage.svelte.ts', name: 'StageTest', formats: ['iife']
    } }
  })
  await page.addScriptTag({ content: output[0].code })
  const result = await page.evaluate(() => {
    const errors = []
    const stage = window.StageTest.createPhotoStage((source, src) => errors.push([source, src]))
    const mount = (id, photo) => {
      const host = document.createElement('div')
      const box = stage.trackBox(host, id)
      const slide = { id, photo, source: 'original', active: false, fit: true, title: id }
      const image = stage.mountImage(host, slide)
      const node = host.firstChild
      return { host, node, promote() { image.update({ ...slide, active: true }) },
        destroy() { box.destroy(); image.destroy() } }
    }
    const source = { kind: 'native', src: 'https://images.example/current.svg' }
    const old = mount('a', { ...source, src: 'https://images.example/old.svg' })
    const current = mount('a', source)
    const other = mount('b', source)
    old.node.dispatchEvent(new Event('load'))
    old.node.dispatchEvent(new Event('error'))
    old.destroy()
    const pending = !stage.surface('a').loaded && stage.box('a') === current.host
    current.node.dispatchEvent(new Event('load'))
    current.promote()
    const promoted = stage.surface('a').node === current.node && stage.surface('a').loaded &&
      current.node.hasAttribute('data-photo') && current.node !== other.node && !stage.surface('b').loaded
    current.node.dispatchEvent(new Event('error'))
    current.destroy()
    other.destroy()
    const released = !stage.surface('a') && !stage.box('a') && !stage.surface('b') &&
      [old, current, other].every(({ node }) => !node.parentNode && !node.getAttribute('src'))
    return { pending, promoted, released, errors }
  })
  assert.deepEqual(result, { pending: true, promoted: true, released: true,
    errors: [['original', 'https://images.example/current.svg']] })
})

let footprintStoreTest

async function attachFootprintStore(page) {
  // Real IndexedDB and storage events in a same-origin document with no running feed.
  const url = homeUrl() + 'footprints-fixture'
  await page.route(url, route => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }))
  await page.goto(url)
  footprintStoreTest ??= build({
    configFile: false, logLevel: 'error', plugins: [svelte()], resolve: { tsconfigPaths: true },
    build: { write: false, lib: {
      entry: 'src/store/footprints.svelte.ts', name: 'FootprintsTest', formats: ['iife']
    } }
  })
  const [{ output }] = await footprintStoreTest
  await page.addScriptTag({ content: output[0].code })
}

test('[A1 A2 A8] footprint snapshots exclude later views and expire without restoring removed dates', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  const result = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.record('Space', 'before')
    const before = [store.configured, store.recording, store.show, store.days,
      (await store.snapshot('space')).size, (await store.stats()).length, (await indexedDB.databases()).length]
    store.setRecording(true)
    const enabled = [store.recording, store.show]
    const day = 86400000
    const now = Date.now()
    Date.now = () => now - 8 * day
    store.record('Space', 'moon')
    store.record('space', 'moon')
    const first = store.snapshot('space')
    Date.now = () => now
    store.record('space', 'sky')
    store.setShow(false)
    store.record('Space', 'sun')
    const second = store.snapshot('Space')
    store.setRecording(false)
    store.record('space', 'after')
    const paused = await store.stats()
    store.setDays(7)
    store.setDays(90)
    const final = await store.snapshot('space')
    return { before, enabled, first: [...await first], second: [...await second].sort(),
      paused, final: [...final].sort(), error: store.error }
  })
  assert.deepEqual(result, {
    before: [false, false, false, 90, 0, 0, 0], enabled: [true, true], first: ['moon'],
    second: ['moon', 'sky', 'sun'], paused: [{ subreddit: 'space', count: 3 }],
    final: ['sky', 'sun'], error: ''
  })
})

test('[A1 A8] footprint clearing in another tab supersedes buffered writes only for the cleared board', async t => {
  const { page } = await fixture(t)
  const peer = await page.context().newPage()
  await Promise.all([page, peer].map(attachFootprintStore))
  await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    store.record('space', 'start')
    await store.stats()
  })
  await peer.waitForFunction(() => window.FootprintsTest.footprints.recording)
  await peer.evaluate(() => {
    const store = window.FootprintsTest.footprints
    const later = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => later(fn, ms === 150 ? 60000 : ms, ...args)
    store.record('space', 'delayed', 't3_x')
    store.record('nature', 'safe', 't3_x')
  })
  await page.evaluate(() => window.FootprintsTest.footprints.clear('space'))
  await peer.waitForFunction(() => window.FootprintsTest.footprints.revision('space') > 0)
  const counts = () => peer.evaluate(() => window.FootprintsTest.footprints.stats())
  const positions = name => peer.evaluate(async sub => [...(await window.FootprintsTest.footprints.visit(sub)).resumes], name)
  assert.deepEqual(await counts(), [{ subreddit: 'nature', count: 1 }])
  assert.deepEqual(await positions('space'), [])
  assert.deepEqual(await positions('nature'), [['t3_x', 'safe']])
  await peer.evaluate(() => window.FootprintsTest.footprints.record('nature', 'transient'))
  await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(false)
    await store.clear()
  })
  await peer.waitForFunction(() => !window.FootprintsTest.footprints.recording)
  await peer.evaluate(() => window.FootprintsTest.footprints.record('nature', 'disabled'))
  assert.deepEqual(await counts(), [])
  assert.deepEqual(await positions('nature'), [])
})

test('[A1 A8] footprint storage errors remain recoverable and never masquerade as a successful clear', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  const result = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    const original = IDBFactory.prototype.open
    IDBFactory.prototype.open = () => { throw new Error('unavailable') }
    store.setRecording(true)
    store.record('space', 'sky')
    const missing = await store.snapshot('space')
    const clearFailed = await store.clear().then(() => false, () => true)
    const failed = !!store.error
    IDBFactory.prototype.open = original
    store.retry()
    const after = [...await store.snapshot('space')]
    return { missing: missing.size, clearFailed, failed, after, error: store.error }
  })
  assert.deepEqual(result, { missing: 0, clearFailed: true, failed: true, after: ['sky'], error: '' })
})

test('[A1 A8] footprint records written again past expiry stay visible after a reload', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    const now = Date.now
    store.setRecording(true)
    Date.now = () => now() - 95 * 86400_000
    store.record('space', 'moon')
    store.record('space', 'stale')
    await store.stats()
    Date.now = now
    store.record('space', 'moon')
    await store.stats()
  })
  await attachFootprintStore(page)
  assert.deepEqual(await page.evaluate(async () => [...await window.FootprintsTest.footprints.snapshot('space')]), ['moon'])
})

test('[A1 A8] footprint checkpoint survives an immediate reload but cannot reappear after a peer clears it', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    await store.snapshot('space')
    store.record('space', 'firstimage', 't3_gallery')
  })
  await attachFootprintStore(page)
  assert.deepEqual(await page.evaluate(async () => [...await window.FootprintsTest.footprints.snapshot('space')]), ['firstimage'])
  const peer = await page.context().newPage()
  await attachFootprintStore(peer)
  await page.evaluate(() => {
    const later = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => later(fn, ms === 150 ? 60000 : ms, ...args)
    window.FootprintsTest.footprints.record('space', 'latestimage', 't3_gallery')
  })
  await peer.evaluate(() => window.FootprintsTest.footprints.clear('space'))
  await page.close()
  const contents = database => peer.evaluate(name => new Promise((resolve, reject) => {
    const request = indexedDB.open(name)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const names = Array.from(db.objectStoreNames)
      const tx = db.transaction(names)
      const values = names.flatMap(name => [tx.objectStore(name).getAllKeys(), tx.objectStore(name).getAll()])
      tx.oncomplete = () => { db.close(); resolve(JSON.stringify(values.map(request => request.result))) }
      tx.onabort = () => reject(tx.error)
    }
  }), database)
  for (const name of ['redditMatrix:footprints', 'redditMatrix:footprintFrames']) {
    assert.doesNotMatch(await contents(name), /space|firstimage|latestimage|t3_gallery/)
  }
})

test('[A1 A8] footprint retention cannot revive observations that expired while the app was closed', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    store.setDays(7)
    store.record('space', 'first')
    await store.stats()
  })
  await attachFootprintStore(page)
  const result = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    const later = Date.now() + 8 * 86400_000
    Date.now = () => later
    store.setDays(90)
    store.record('space', 'second')
    return [...await store.snapshot('space')]
  })
  assert.deepEqual(result, ['second'])
})

async function delayFootprintRead(page, visit = false) {
  await attachFootprintStore(page)
  await page.evaluate(includePositions => {
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (...args) {
      const request = open.apply(this, args)
      if (args[0] === 'redditMatrix:footprints') {
        request.addEventListener('success', event => {
          event.stopImmediatePropagation()
          window.releaseRead = () => request.onsuccess(event)
        })
      }
      return request
    }
    const store = window.FootprintsTest.footprints
    window.initial = includePositions ? store.visit('space') : store.snapshot('space')
  }, visit)
  await page.waitForFunction(() => !!window.releaseRead)
}

test('[A1 A2 A8] footprint snapshots stay fixed when another tab merges observations during a slow open', async t => {
  const { page } = await fixture(t)
  const peer = await page.context().newPage()
  await attachFootprintStore(peer)
  await peer.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    store.record('space', 'prior')
    await store.stats()
    // Simulate an earlier document that closed after staging but before
    // merging. Keep the delayed periodic flush out of the new snapshot.
    const later = window.setTimeout
    window.setTimeout = (fn, ms, ...args) => later(fn, ms === 150 ? 60000 : ms, ...args)
    store.record('space', 'staged')
    const now = Date.now
    Date.now = () => now() - 8 * 86400_000
    store.record('space', 'expired')
    Date.now = now
  })
  await delayFootprintRead(page)
  await page.evaluate(() => {
    const store = window.FootprintsTest.footprints
    store.record('space', 'prior')
    store.record('space', 'staged')
    store.record('space', 'later')
  })
  const counts = await peer.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    const earlier = await store.stats()
    store.setDays(7)
    return [earlier, await store.stats()]
  })
  assert.deepEqual(counts, [[{ subreddit: 'space', count: 4 }], [{ subreddit: 'space', count: 3 }]])
  const result = await page.evaluate(async () => {
    window.releaseRead()
    const before = [...await window.initial]
    const after = [...await window.FootprintsTest.footprints.snapshot('space')].sort()
    return { before, after }
  })
  assert.deepEqual(result, { before: ['prior', 'staged'], after: ['later', 'prior', 'staged'] })
})

test('[A2 A4 A8] gallery positions stay fixed when a peer opens or revisits a member during a slow read', async t => {
  const { page } = await fixture(t)
  const peer = await page.context().newPage()
  await attachFootprintStore(peer)
  await peer.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    store.record('space', 'one', 't3_g')
    store.record('space', 'first', 't3_h')
    await store.stats()
    store.record('space', 'second', 't3_h')
    store.record('space', 'first', 't3_h')
    await store.stats()
  })
  await delayFootprintRead(page, true)
  await peer.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.record('space', 'two', 't3_g')
    store.record('space', 'first', 't3_h')
    await store.stats()
  })
  const results = await page.evaluate(async () => {
    window.releaseRead()
    const read = async visit => {
      const { ids, resumes } = await visit
      return [[...ids].sort(), [...resumes].sort()]
    }
    return [await read(window.initial), await read(window.FootprintsTest.footprints.visit('space'))]
  })
  assert.deepEqual(results, [
    [['first', 'one', 'second'], [['t3_g', 'one'], ['t3_h', 'first']]],
    [['first', 'one', 'second', 'two'], [['t3_g', 'two'], ['t3_h', 'first']]]
  ])
})

for (const scope of ['space', undefined]) {
  test('[A1 A8] footprint clear rejects same-tick buffered writes in ' + (scope || 'all boards'), async t => {
    const { page } = await fixture(t)
    const peer = await page.context().newPage()
    await attachFootprintStore(page)
    await page.evaluate(() => window.FootprintsTest.footprints.setRecording(true))
    await attachFootprintStore(peer)
    const tick = Date.now()
    await peer.evaluate(now => {
      Date.now = () => now
      const later = window.setTimeout
      window.setTimeout = (fn, ms, ...args) => later(fn, ms === 150 ? 60000 : ms, ...args)
      const store = window.FootprintsTest.footprints
      store.record('space', 'first')
      store.record('space', 'second', 't3_g')
    }, tick)
    await page.evaluate(async ([now, board]) => {
      Date.now = () => now
      const store = window.FootprintsTest.footprints
      await store.clear(board)
      store.record('space', 'after', 't3_h')
      await store.stats()
    }, [tick, scope])
    await peer.waitForFunction(() => window.FootprintsTest.footprints.revision('space') > 0)
    const result = await peer.evaluate(async now => {
      Date.now = () => now + 1000
      const { ids, resumes } = await window.FootprintsTest.footprints.visit('space')
      return [[...ids], [...resumes]]
    }, tick)
    assert.deepEqual(result, [['after'], [['t3_h', 'after']]])
  })
}

test('[A1 A8] footprint modes preserve legacy visibility, opt-in and cross-tab changes', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  const peer = await page.context().newPage()
  await attachFootprintStore(peer)
  const state = tab => tab.evaluate(() => {
    const store = window.FootprintsTest.footprints
    return [store.configured, store.recording, store.show, store.mode]
  })
  assert.deepEqual(await state(page), [false, false, false, 'off'])
  await page.evaluate(() => window.FootprintsTest.footprints.setRecording(true))
  assert.deepEqual(await state(page), [true, true, true, 'seen'])
  await page.evaluate(() => window.FootprintsTest.footprints.setMode('unseen'))
  await peer.waitForFunction(() => window.FootprintsTest.footprints.mode === 'unseen')
  await attachFootprintStore(page)
  assert.deepEqual(await state(page), [true, true, true, 'unseen'])
  await peer.evaluate(() => localStorage.setItem('redditMatrix:footprints:show', '0'))
  await page.waitForFunction(() => !window.FootprintsTest.footprints.show)
  assert.deepEqual(await state(page), [true, true, false, 'off'])
  await peer.evaluate(() => localStorage.setItem('redditMatrix:footprints:show', '1'))
  await page.waitForFunction(() => window.FootprintsTest.footprints.mode === 'seen')
  assert.deepEqual(await state(page), [true, true, true, 'seen'])
})

function legacyFootprints(page, keepOpen = false) {
  return page.evaluate(block => new Promise((resolve, reject) => {
    const req = indexedDB.open('redditMatrix:footprints', 1)
    req.onerror = () => reject(req.error)
    req.onupgradeneeded = () => {
      const db = req.result
      const photos = db.createObjectStore('photos', { keyPath: ['subreddit', 'id'] })
      photos.createIndex('at', 'at')
      db.createObjectStore('cleared').createIndex('time', 'at')
      photos.put({ subreddit: 'space', id: 't3_g_one', at: Date.now() })
    }
    req.onsuccess = () => {
      if (block) window.previousVersion = req.result
      else req.result.close()
      resolve()
    }
  }), keepOpen)
}

test('[A1 A8] footprint migration reports a blocked old connection and recovers on retry', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  await legacyFootprints(page, true)
  const results = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    const check = () => store.visit('space').then(() => false, () => !!store.error)
    const blocked = await check()
    const retryBlocked = await Promise.race([check(), new Promise(resolve => { setTimeout(() => resolve(false), 1000) })])
    window.previousVersion.close()
    store.retry()
    const visit = await store.visit('space')
    return { blocked, retryBlocked, ids: [...visit.ids], error: store.error }
  })
  assert.deepEqual(results, { blocked: true, retryBlocked: true, ids: ['t3_g_one'], error: '' })
})

test('[A2 A4 A8] gallery positions survive an immediate reload, cover passes and legacy database upgrade', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  await legacyFootprints(page)
  const initial = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    const history = await store.visit('Space')
    store.record('space', 't3_g_one', 't3_g')
    store.record('space', 't3_g_four', 't3_g')
    store.record('space', 't3_g_seven', 't3_g')
    store.record('space', 't3_g_one')
    return [[...history.ids], [...history.resumes]]
  })
  assert.deepEqual(initial, [['t3_g_one'], []])
  await attachFootprintStore(page)
  const later = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    const read = async () => [...(await store.visit('space')).resumes]
    const reopened = await read()
    store.record('space', 't3_g_four')
    const afterGrid = await read()
    store.record('space', 't3_g_four', 't3_g')
    const steppedBack = await read()
    store.setRecording(false)
    store.record('space', 't3_g_one', 't3_g')
    return { reopened, afterGrid, steppedBack, paused: await read(), counts: await store.stats() }
  })
  assert.deepEqual(later, {
    reopened: [['t3_g', 't3_g_seven']], afterGrid: [['t3_g', 't3_g_seven']],
    steppedBack: [['t3_g', 't3_g_four']], paused: [['t3_g', 't3_g_four']],
    counts: [{ subreddit: 'space', count: 3 }]
  })
})

test('[A1 A4 A8] gallery positions expire independently of a more recent grid pass', async t => {
  const { page } = await fixture(t)
  await attachFootprintStore(page)
  const results = await page.evaluate(async () => {
    const store = window.FootprintsTest.footprints
    store.setRecording(true)
    const now = Date.now()
    Date.now = () => now - 8 * 86400_000
    store.record('space', 't3_g_one', 't3_g')
    await store.stats()
    Date.now = () => now
    store.record('space', 't3_g_one')
    store.record('space', 't3_h_two', 't3_h')
    store.setDays(7)
    store.setDays(90)
    const history = await store.visit('space')
    return { ids: [...history.ids], resumes: [...history.resumes] }
  })
  assert.deepEqual(results, { ids: ['t3_g_one', 't3_h_two'], resumes: [['t3_h', 't3_h_two']] })
})
