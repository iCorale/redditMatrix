import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, fixture, homeUrl, rows } from './fixture.mjs'
import { serveTone } from './tone.mjs'

test('[A1] control hit boxes stay fixed during an edge press and slide out', async t => {
  const { page, open, calls } = await fixture(t)
  await page.setViewportSize({ width: 320, height: 680 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  for (const target of [page.getByRole('tab').nth(1), page.locator('.refresh-seg')]) {
    const box = await target.boundingBox()
    await page.mouse.move(box.x + 2, box.y + box.height / 2)
    await page.mouse.down()
    await afterPaint(page)
    assert.deepEqual(await target.boundingBox(), box)
    if (await target.getAttribute('role') === 'tab') {
      assert.equal(await target.evaluate(el => getComputedStyle(el, '::before').backgroundColor), 'rgba(0, 0, 0, 0)')
    }
    await page.mouse.move(160, 350)
    await page.mouse.up()
  }
  assert.equal(calls.length, 1)
  await page.getByRole('tab').nth(1).click()
  await page.waitForSelector('[role="tab"]:nth-child(2)[aria-selected=true]')
})

test('[A1] glass indicator follows the last keyboard selection even when motion reverses', async t => {
  const { page } = await fixture(t, undefined, true, [], 2)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await page.goto(homeUrl() + 'settings')
  const group = page.getByRole('radiogroup', { name: '配色模式' })
  const radios = group.getByRole('radio')
  await radios.first().focus()
  await page.keyboard.press('End')
  await afterPaint(page)
  await page.keyboard.press('Home')
  await page.keyboard.press('ArrowRight')
  const aligned = async index => {
    const button = radios.nth(index)
    assert.equal(await button.getAttribute('aria-checked'), 'true')
    assert.ok(await button.evaluate(node => node === document.activeElement))
    const box = await button.boundingBox()
    const face = await group.locator('.indicator').boundingBox()
    assert.ok(Math.abs(box.x - face.x) < 1 && Math.abs(box.width - face.width) < 1)
  }
  await group.evaluate(node => Promise.all(node.getAnimations({ subtree: true }).map(a => a.finished)))
  await aligned(1)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.keyboard.press('End')
  await aligned(2)
  await page.setViewportSize({ width: 844, height: 390 })
  await afterPaint(page)
  await aligned(2)
})

test('[A1] higher contrast replaces translucent toolbar and dock with solid surfaces', async t => {
  const { page, open } = await fixture(t)
  await open()
  await page.waitForSelector('.refresh-seg')
  const surfaces = () => page.evaluate(() => ['header', '.dock'].map(selector => {
    const style = getComputedStyle(document.querySelector(selector), '::before')
    return [style.backdropFilter, style.backgroundColor]
  }))
  for (const [filter] of await surfaces()) assert.match(filter, /blur/)
  await page.emulateMedia({ contrast: 'more' })
  await afterPaint(page)
  for (const [filter, color] of await surfaces()) {
    assert.equal(filter, 'none')
    assert.match(color, /^rgb\(/)
  }
  assert.equal(await page.locator('header .rm-copy:visible, .dock .rm-copy:visible').count(), 0)
})

test('high DPR viewer follows both toolbar themes and leaves the photo unfiltered through rotation', async t => {
  const { page, open } = await fixture(t, undefined, true, [], 2)
  await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="white"/><rect width="600" height="900"/></svg>'
  }))
  await open()
  await page.waitForSelector('#card-0 .shown')
  for (const top of [700, 1600, 700, 0]) {
    await page.evaluate(y => window.scrollTo(0, y), top)
    await afterPaint(page)
  }
  await page.locator('#card-0 .img').tap()
  const close = page.locator('.close-btn')
  await close.waitFor()
  assert.match(await close.evaluate(el => getComputedStyle(el, '::before').backdropFilter), /blur/)
  for (const [width, colorScheme] of [[390, 'light'], [844, 'dark'], [390, 'light']]) {
    await page.emulateMedia({ contrast: 'more', colorScheme })
    await page.setViewportSize({ width, height: width === 390 ? 844 : 390 })
    await afterPaint(page)
    const box = await close.boundingBox()
    assert.ok(box.width >= 44 && box.height >= 44)
    const rgb = await close.evaluate(el => getComputedStyle(el, '::before').backgroundColor)
    assert.match(rgb, /^rgb\(/)
    const dark = colorScheme === 'dark'
    const ink = await close.evaluate(el => getComputedStyle(el).color)
    assert.ok(rgb.match(/\d+/g).every(c => dark ? Number(c) < 100 : Number(c) > 220), rgb)
    assert.ok(ink.match(/\d+/g).every(c => dark ? Number(c) > 220 : Number(c) < 100), ink)
    assert.equal(await page.locator('.overlay img[data-photo]').first().evaluate(el => getComputedStyle(el).filter), 'none')
  }
  await close.tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
})

async function checkIndicator(group, label) {
  const choice = group.locator('[aria-selected=true], [aria-checked=true]')
  assert.equal(await choice.innerText(), label)
  const indicator = group.locator('.indicator')
  assert.equal(await indicator.count(), 1)
  await indicator.waitFor()
  const rect = await indicator.boundingBox()
  const button = await choice.boundingBox()
  assert.ok(Math.abs(rect.x - button.x) < 1 && Math.abs(rect.width - button.width) < 1)
  assert.equal(await indicator.evaluate(el => getComputedStyle(el).opacity), '1')
  assert.notEqual(await indicator.evaluate(el => getComputedStyle(el, '::before').backgroundColor), 'rgba(0, 0, 0, 0)')
  assert.equal(await group.locator('button').evaluateAll(nodes => nodes.every(el =>
    getComputedStyle(el, '::after').content === 'none' &&
    getComputedStyle(el, '::before').backgroundImage === 'none' &&
    getComputedStyle(el, '::before').boxShadow === 'none')), true)
}

test('one persistent indicator follows each choice independently of focus and hover', async t => {
  const { page, open } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  const schemes = page.getByRole('radiogroup', { name: '配色模式' })
  await schemes.getByRole('radio').first().press('End')
  await checkIndicator(schemes, '浅色')
  await open()
  const tabs = page.getByRole('tablist')
  for (const index of [0, 1, 2, 0, 3]) {
    const tab = tabs.getByRole('tab').nth(index)
    await tab.click()
    await tabs.getByRole('tab').nth((index + 1) % 3).focus()
    await checkIndicator(tabs, await tab.innerText())
  }
  const ranges = page.getByRole('radiogroup', { name: '时间范围' })
  await ranges.getByRole('radio').last().click()
  await ranges.getByRole('radio').first().hover()
  await checkIndicator(ranges, '全部')
  await checkIndicator(tabs, '最受欢迎')
  await page.setViewportSize({ width: 320, height: 690 })
  await afterPaint(page)
  await checkIndicator(ranges, '全部')
  await checkIndicator(tabs, '最受欢迎')
})

test('accent action text remains legible at both ends of each preset gradient', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  for (const scheme of ['深色', '浅色']) {
    await page.getByRole('radio', { name: scheme }).click()
    for (const swatch of await page.locator('button.swatch').all()) {
      await swatch.click()
      const ratios = await page.evaluate(() => {
        const probe = document.body.appendChild(document.createElement('span'))
        function light(name) {
          probe.style.color = 'var(' + name + ')'
          const [r, g, b] = getComputedStyle(probe).color.match(/\d+/g).map(channel => {
            const c = Number(channel) / 255
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
          })
          return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
        }
        const ink = light('--on-accent')
        const stops = [light('--accent-color'), light('--accent-2')]
        probe.remove()
        return stops.map(stop => Math.max(ink / stop, stop / ink))
      })
      assert.ok(ratios.every(value => value >= 4.5), scheme + await swatch.innerText() + ' ' + ratios)
    }
  }
})

test('[A6] scrubbing keeps video tools and the time preview in the selected theme', async t => {
  const clip = { data: { name: 't3_clock', title: 'Clock', width: 1280, height: 720, url: 'https://images.example/clock.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/clock.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').tap()
  await page.locator('video').evaluate(el => {
    Object.defineProperty(el, 'duration', { value: 7200 })
    el.dispatchEvent(new Event('loadedmetadata'))
  })
  const rail = page.getByRole('slider')
  const { y } = await rail.boundingBox()
  for (const colorScheme of ['dark', 'light']) {
    await page.emulateMedia({ colorScheme })
    await page.mouse.move(160, y + 28)
    await page.mouse.down()
    await page.mouse.move(235, y - 45)
    const preview = rail.locator('.preview')
    await preview.waitFor()
    assert.match(await preview.innerText(), /精调/)
    for (const selector of ['.preview', '.speed', '.playback-tools button', '.details > button']) {
      const [ink, filter] = await page.locator(selector).first().evaluate(el => {
        const surface = el.closest('.rm-glass, .rm-glass-before')
        const face = surface.matches('.rm-glass-before') ? '::before' : null
        return [getComputedStyle(el).color, getComputedStyle(surface, face).backdropFilter]
      })
      assert.match(filter, /blur/)
      assert.ok(ink.match(/\d+/g).every(c => colorScheme === 'dark' ? Number(c) > 220 : Number(c) < 100), ink)
    }
    await page.mouse.up()
    await page.mouse.move(120, 300)
    await preview.waitFor({ state: 'hidden' })
  }
  await page.setViewportSize({ width: 320, height: 680 })
  await afterPaint(page)
  const box = await rail.boundingBox()
  for (const x of [box.x + 1, box.x + box.width - 1]) {
    await page.mouse.move(x, box.y + 28)
    const hint = rail.locator('.preview')
    await hint.waitFor()
    const bounds = await hint.boundingBox()
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= 320)
    assert.match(await hint.innerText(), /120:00/)
  }
})

test('glass weight previews before commit, survives reload and resets independently', async t => {
  const { page, open } = await fixture(t, () => rows(2), true)
  await page.setViewportSize({ width: 360, height: 720 })
  await page.goto(homeUrl() + 'settings')
  const slider = page.getByRole('slider', { name: '玻璃厚度' })
  const surface = () => page.locator('header').evaluate(el => {
    const style = getComputedStyle(el, '::before')
    // Lens IDs depend on which controls mount first. Compare the actual
    // displacement settings across pages and verify the header owns the map.
    const filter = style.backdropFilter.replace(/url\("#([^"]+)"\)/, (_, id) => {
      const lens = document.getElementById(id)
      if (el.style.getPropertyValue('--glass-refraction') !== 'url(#' + id + ')' ||
        !lens?.querySelector('feImage')?.getAttribute('href')) throw Error('Invalid header lens')
      return lens.querySelector('feDisplacementMap').outerHTML
    })
    return [style.backgroundColor, filter]
  })
  await page.getByRole('radio', { name: '深色' }).tap()
  assert.equal(await slider.inputValue(), '25')
  const initial = await surface()
  await slider.evaluate(el => {
    el.value = '0'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const thin = await surface()
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.glass), undefined)
  assert.notEqual(thin[0], initial[0])
  assert.notEqual(thin[1], initial[1])
  await slider.dispatchEvent('pointercancel')
  assert.deepEqual(await surface(), initial)
  await slider.press('End')
  const thick = await surface()
  assert.notEqual(thick[0], thin[0])
  await page.reload()
  await page.waitForFunction(() => document.querySelector('input[type=range]')?.value === '100')
  assert.deepEqual(await surface(), thick)
  await open()
  await page.waitForSelector('#card-1 .shown')
  assert.deepEqual(await surface(), thick)
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('button', { name: '重置玻璃厚度' }).tap()
  assert.equal(await slider.inputValue(), '25')
  assert.deepEqual(await surface(), initial)
  await page.emulateMedia({ contrast: 'more' })
  await slider.press('Home')
  assert.equal((await surface())[1], 'none')
  await page.emulateMedia({ contrast: 'no-preference' })
  assert.deepEqual(await surface(), thin)
  await page.getByRole('button', { name: '恢复默认' }).tap()
  assert.equal(await slider.inputValue(), '25')
  assert.equal(await page.locator('html').getAttribute('data-scheme'), null)
})

test('related communities share the adjustable dock glass without opaque chips or a coloured open mark', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 360, height: 720 })
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['Moon', 'Sky', 'Stars', 'SpaceFlight', 'Telescope'] } }))
  const hub = page.getByRole('button', { name: '相关版块' })
  const row = page.locator('.related-row')
  const samples = []
  for (const key of ['Home', 'End']) {
    await page.goto(homeUrl() + 'settings')
    await page.getByRole('slider').press(key)
    await page.waitForFunction(k => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.glass === k, key === 'Home' ? 0 : 100)
    await open()
    await hub.tap()
    await row.waitFor()
    assert.equal(await hub.getAttribute('aria-expanded'), 'true')
    assert.equal(await hub.evaluate(el => getComputedStyle(el, '::after').boxShadow), 'none')
    const first = row.locator('button').first()
    assert.equal(await first.evaluate(el => getComputedStyle(el).backgroundColor), 'rgba(0, 0, 0, 0)')
    assert.ok((await first.boundingBox()).height >= 44)
    samples.push(await page.evaluate(() => ['.dock', '.related-row', 'header'].map(q =>
      getComputedStyle(document.querySelector(q), '::before').backgroundColor)))
    await row.locator('button').last().scrollIntoViewIfNeeded()
    await hub.tap()
    await row.waitFor({ state: 'detached' })
    await hub.tap()
    await page.touchscreen.tap(180, 300)
    await row.waitFor({ state: 'detached' })
    assert.equal(await page.locator('.overlay').count(), 0)
  }
  samples[0].forEach((color, i) => assert.notEqual(color, samples[1][i]))
})

test('a second settings tab updates open photo, menu, measurement and video surfaces', async t => {
  const clip = { data: { name: 't3_clip', title: 'Clip', width: 1280, height: 720, url: 'https://images.example/clip.mp4' } }
  const { page } = await fixture(t, () => [clip, ...rows(12)], true)
  const prefs = await page.context().newPage()
  prefs.setDefaultTimeout(5000)
  await prefs.goto(homeUrl() + 'settings')
  const slider = prefs.getByRole('slider')
  await prefs.getByRole('radio', { name: '深色' }).tap()
  await page.route('**/clip.mp4', route => route.fulfill({ path: 'tests/browser/white.mp4', contentType: 'video/mp4' }))
  await page.goto(homeUrl() + 'r/space?debug=1')
  const compare = async selectors => {
    const samples = []
    for (const key of ['Home', 'End']) {
      await slider.press(key)
      await page.waitForFunction(value => document.documentElement.style.getPropertyValue('--glass-weight') === value,
        key === 'Home' ? '0' : '1')
      await afterPaint(page)
      samples.push(await page.evaluate(list => list.map(q => {
        const node = document.querySelector(q)
        const style = getComputedStyle(node, node.classList.contains('rm-glass-before') ? '::before' : null)
        return style.backgroundColor
      }), selectors))
    }
    selectors.forEach((selector, i) => assert.notEqual(samples[0][i], samples[1][i], selector))
  }
  await page.waitForSelector('#card-1 .shown')
  await compare(['.play-badge', 'header', '.dock'])
  await page.locator('#card-1 .img').tap()
  await page.getByText('等待换帖', { exact: true }).waitFor()
  await page.getByRole('button', { name: '更多', exact: true }).tap()
  await compare(['.top-actions', '.close-btn', '.more-menu', '.brief span'])
  await page.locator('.more-btn').tap()
  await page.locator('.brief').tap()
  await compare(['.diagnostics section'])
  await page.keyboard.press('ArrowUp')
  await page.locator('.playback-tools').waitFor()
  await compare(['.playback-tools', '.details > button'])
})

test('glass lenses track their visible shape and release detached filters', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('.refresh-seg')
  const lens = selector => page.locator(selector).evaluate(node => {
    const ref = node.style.getPropertyValue('--glass-refraction')
    const map = document.getElementById(ref.slice(5, -1))?.querySelector('feImage')
    return map?.getAttribute('href')
  })
  await afterPaint(page)
  const bar = await lens('header')
  assert.match(bar ?? '', /^data:image\/png/)
  assert.notEqual(await lens('.dock'), bar)
  await page.getByRole('tab', { name: '最受欢迎' }).click()
  await afterPaint(page)
  assert.notEqual(await lens('header'), bar)
  await page.getByRole('tab', { name: '最佳' }).click()
  await afterPaint(page)
  assert.equal(await lens('header'), bar)
  const count = await page.locator('filter feDisplacementMap').count()
  await page.locator('#card-0 .img').click()
  await page.locator('.close-btn').waitFor()
  await afterPaint(page)
  assert.ok(await page.locator('filter feDisplacementMap').count() > count)
  await page.locator('.close-btn').click()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await afterPaint(page)
  assert.equal(await page.locator('filter feDisplacementMap').count(), count)
})

test('sort and range indicators stay visible through reversals and settle on the last choice', async t => {
  const { page, open } = await fixture(t)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open()
  await page.waitForSelector('.refresh-seg')
  const tabs = page.getByRole('tablist')
  const ranges = page.getByRole('radiogroup', { name: '时间范围' })
  for (const [group, first, last] of [[tabs, '热门', '最受欢迎'], [ranges, '本月', '本周']]) {
    await group.getByText(first, { exact: true }).click()
    const highlight = group.locator('.indicator')
    assert.equal(await highlight.count(), 1)
    // Look in the frame after the click. A slow machine may finish the move
    // before a separate call could see it.
    assert.ok(await group.getByText(last, { exact: true }).evaluate(async (node, row) => {
      node.click()
      await new Promise(requestAnimationFrame)
      return row.querySelector('.indicator').getAnimations().length
    }, await group.elementHandle()) > 0)
    await highlight.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)))
    await checkIndicator(group, last)
    assert.equal(await group.locator('.active').innerText(), last)
  }
  // Freeze mid-flight and reverse before the browser paints a new frame.
  const jump = await tabs.evaluate(async row => {
    const face = row.querySelector('.indicator')
    row.querySelector('button').click()
    await new Promise(requestAnimationFrame)
    const first = face.getAnimations()[0]
    first.pause()
    first.currentTime = 75
    const before = face.getBoundingClientRect()
    row.querySelectorAll('button')[3].click()
    await new Promise(requestAnimationFrame)
    const reverse = face.getAnimations()[0]
    reverse.pause()
    reverse.currentTime = 0
    const after = face.getBoundingClientRect()
    return Math.max(Math.abs(before.left - after.left), Math.abs(before.right - after.right))
  })
  assert.ok(jump < 1, 'unexpected jump on reversal: ' + jump)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await tabs.getByText('最佳').click()
  assert.equal(await tabs.locator('.indicator').evaluate(el => el.getAnimations().length), 0)
})

test('the selection hops as it lands without leaving its row', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const hop = (group, from, to) => group.evaluate(async (row, [from, to]) => {
    const face = row.querySelector('.indicator')
    const buttons = row.querySelectorAll('button')
    const settle = () => face.getAnimations().forEach(a => a.finish())
    buttons[from].click()
    await new Promise(requestAnimationFrame)
    settle()
    const height = face.getBoundingClientRect().height
    const middle = () => { const r = face.getBoundingClientRect(); return r.left + r.width / 2 }
    const start = middle()
    // Pause the travel animation when the selection commits. A slow next
    // frame can outlast the whole hop. Leave the separate glass lift alone.
    const travel = () => face.getAnimations().find(a => a.effect.getKeyframes().some(frame => 'translate' in frame))
    const capture = new MutationObserver(() => queueMicrotask(() => travel()?.pause()))
    capture.observe(buttons[to], { attributeFilter: ['aria-selected', 'aria-checked'] })
    buttons[to].click()
    await new Promise(requestAnimationFrame)
    capture.disconnect()
    const motion = travel()
    if (motion?.playState !== 'paused') throw Error('No paused selection movement')
    const { duration } = motion.effect.getTiming()
    // A custom property here would pull the movement off the compositor and
    // stall it while the new list renders.
    const animated = new Set(motion.effect.getKeyframes().flatMap(Object.keys))
    const bounds = row.getBoundingClientRect()
    const samples = []
    for (let time = 0; time < duration; time += 5) {
      motion.currentTime = time
      const r = face.getBoundingClientRect()
      samples.push({ grow: r.height / height, at: middle(), spill: Math.max(bounds.top - r.top, r.bottom - bounds.bottom) })
    }
    settle()
    const end = middle()
    const peak = samples.reduce((a, b) => b.grow > a.grow ? b : a)
    return {
      composited: animated.has('translate') && ![...animated].some(key => key.startsWith('--')),
      grow: peak.grow,
      left: Math.abs((end - peak.at) / (end - start)),
      spill: Math.max(...samples.map(s => s.spill)),
      settled: face.getBoundingClientRect().height / height
    }
  }, [from, to])
  const check = (result, grow) => {
    const detail = JSON.stringify(result)
    assert.ok(result.composited, detail)
    assert.ok(result.grow >= grow, detail)
    assert.ok(result.left < 0.15, detail)
    assert.ok(result.spill < 0.6, detail)
    assert.ok(Math.abs(result.settled - 1) < 0.001, detail)
  }
  await page.goto(homeUrl() + 'settings')
  check(await hop(page.getByRole('radiogroup', { name: '配色模式' }), 0, 2), 1.12)
  await open()
  const tabs = page.getByRole('tablist')
  for (const [from, to] of [[0, 1], [1, 0], [0, 3]]) check(await hop(tabs, from, to), 1.22)
  const ranges = page.getByRole('radiogroup', { name: '时间范围' })
  for (const [from, to] of [[0, 1], [5, 0]]) check(await hop(ranges, from, to), 1.22)
})

test('clear glass softens busy navigation more than floating icons in both themes', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><pattern id="stars" width="37" height="31" patternUnits="userSpaceOnUse"><rect width="37" height="31" fill="#101224"/><circle cx="13" cy="10" r="3" fill="white"/></pattern><rect width="1200" height="900" fill="url(#stars)"/></svg>'
  }))
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('slider').press('Home')
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.glass === 0)
  await open()
  await page.waitForSelector('#card-0 .shown')
  for (const y of [540, 450]) {
    await page.evaluate(top => window.scrollTo(0, top), y)
    await afterPaint(page)
  }
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await afterPaint(page)
    const [nav, dock] = await page.evaluate(() => ['header', '.dock'].map(q => {
      const style = getComputedStyle(document.querySelector(q), '::before')
      return parseFloat(style.backdropFilter.match(/blur\(([\d.]+)/)[1])
    }))
    assert.ok(nav >= 8 && nav > dock && dock >= 2, [nav, dock].join('/'))
    // Computed backdrop-filter alone does not prove the compositor blurred
    // anything. Compare an empty strip between the rows with bare stars.
    const shot = await page.screenshot({ clip: { x: 0, y: 0, width: 390, height: 180 } })
    const [glass, bare] = await page.evaluate(async data => {
      const img = new Image()
      img.src = 'data:image/png;base64,' + data
      await img.decode()
      const canvas = document.createElement('canvas')
      canvas.width = img.width
      canvas.height = img.height
      const ctx = canvas.getContext('2d')
      ctx.drawImage(img, 0, 0)
      return [42, 140].map(y => {
        const pixels = ctx.getImageData(130, y, 110, 14).data.filter((_, i) => i % 4 === 0)
        return Math.max(...pixels) - Math.min(...pixels)
      })
    }, shot.toString('base64'))
    assert.ok(bare > 120 && glass < bare / 3, [glass, bare].join('/'))
  }
})

test('[A2] WebKit copies stay blurred but stop bending edges while the feed scrolls', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.waitForSelector('#card-0 .shown')
  const copy = page.locator('.dock .rm-copy')
  if (!await page.evaluate(() => CSS.supports('-webkit-backdrop-filter', 'blur(1px)'))) {
    assert.equal(await copy.count(), 0)
    return
  }
  const filter = () => copy.evaluate(el => getComputedStyle(el).filter)
  assert.match(await filter(), /url\(.*blur\(3px\)/)
  const moving = await copy.evaluate(async el => {
    const seen = []
    // The edges bend again 160 ms after the last scroll. Skip any sample
    // that a slow frame delayed past that.
    for (let i = 0; i < 200 && seen.length < 20; i++) {
      const start = performance.now()
      window.scrollBy(0, i % 40 < 20 ? 20 : -20)
      await new Promise(requestAnimationFrame)
      await new Promise(requestAnimationFrame)
      const value = getComputedStyle(el).filter
      if (performance.now() - start < 150) seen.push(value)
    }
    return seen
  })
  assert.equal(moving.length, 20)
  assert.ok(moving.every(value => /blur\(3px\)/.test(value) && !value.includes('url(')), moving[0])
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.dock .rm-copy')).filter.includes('url('))
})

test('an edge in the photo stays where it is under the header glass', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="white"/><rect width="600" height="900"/></svg>'
  }))
  await open()
  await page.waitForSelector('#card-1 .shown')
  for (const y of [540, 450]) {
    await page.evaluate(top => window.scrollTo(0, top), y)
    await afterPaint(page)
  }
  // Refraction returns once the feed has rested. Measure the finished glass.
  await page.waitForFunction(() => document.querySelector('header').style.getPropertyValue('--glass-refraction') &&
    !document.querySelector('header .rm-copy')?.style.getPropertyValue('--glass-refraction'))
  await afterPaint(page)
  const shot = await page.screenshot({ clip: { x: 0, y: 0, width: 390, height: 180 } })
  const edges = await page.evaluate(async data => {
    const img = new Image()
    img.src = 'data:image/png;base64,' + data
    await img.decode()
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const ctx = canvas.getContext('2d')
    ctx.drawImage(img, 0, 0)
    // An empty strip between the rows, then the bare photo below the bar.
    return [48, 150].map(y => {
      const row = [...ctx.getImageData(130, y, 130, 1).data].filter((_, i) => i % 4 === 0)
      const middle = (Math.min(...row) + Math.max(...row)) / 2
      return 130 + row.findIndex(value => value > middle)
    })
  }, shot.toString('base64'))
  assert.ok(Math.abs(edges[0] - edges[1]) <= 3, edges.join('/'))
})

test('text on the clearest and the default glass stays legible over black and white photos', async t => {
  const { page } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  const ratio = (selector, host) => page.evaluate(([selector, host]) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
    const node = document.querySelector(selector)
    const face = getComputedStyle(document.querySelector(host), '::before').backgroundColor
    const { color, opacity } = getComputedStyle(node)
    const light = () => {
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map(c => c / 255)
        .map(c => c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
      return 0.2126 * r + 0.7152 * g + 0.0722 * b + 0.05
    }
    const fill = value => { ctx.fillStyle = value; ctx.fillRect(0, 0, 1, 1) }
    return Math.min(...['black', 'white'].map(photo => {
      ctx.globalAlpha = 1
      fill(photo)
      fill(face)
      const surface = light()
      ctx.globalAlpha = Number(opacity)
      fill(color)
      const ink = light()
      return Math.max(ink / surface, surface / ink)
    }))
  }, [selector, host])
  const low = []
  for (const glass of [0, 25]) {
    for (const scheme of ['深色', '浅色']) {
      await page.goto(homeUrl() + 'settings')
      await page.getByRole('radio', { name: scheme }).tap()
      await page.getByRole('slider').fill(String(glass))
      await page.waitForFunction(value => JSON.parse(localStorage.getItem('CapacitorStorage.theme.v2'))?.glass === value, glass)
      await page.goto(homeUrl() + 'r/space?debug=1')
      await page.waitForSelector('#card-0 .shown')
      const check = async (selector, host, least) => {
        const value = await ratio(selector, host)
        if (value < least) low.push([glass, scheme, selector, value.toFixed(2)].join(' '))
      }
      // The prefix is secondary. Fading it keeps the name first.
      await check('.name .prefix', 'header', glass ? 4.5 : 4)
      await check('[role=tab]:not(.active)', 'header', 4.5)
      await check('.bar-btn.measuring', 'header', 4.5)
      await check('.dock button', '.dock', 3)
      await page.locator('#card-0 .img').tap()
      await page.waitForSelector('[data-photo].visible')
      await check('[aria-label="1:1 原始大小"]', '.top-actions', 4.5)
      await check('.close-btn', '.close-btn', 3)
    }
  }
  assert.deepEqual(low, [])
})

test('a damaged saved glass weight falls back without losing the other choices', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  for (const glass of [999, -1, 'x']) {
    await page.evaluate(value => localStorage.setItem('CapacitorStorage.theme.v2',
      JSON.stringify({ scheme: 'light', accent: 'sky', customAccent: '', glass: value })), glass)
    await page.reload()
    await page.waitForSelector('html[data-scheme=light]')
    assert.equal(await page.getByRole('slider').inputValue(), '25')
    assert.equal(await page.evaluate(() => document.documentElement.style.getPropertyValue('--glass-weight')), '0.25')
  }
})

test('resetting the glass keeps keyboard focus on the slider', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  const slider = page.getByRole('slider')
  await slider.press('End')
  await page.getByRole('button', { name: '重置玻璃厚度' }).press('Enter')
  assert.equal(await slider.inputValue(), '25')
  assert.ok(await slider.evaluate(el => el === document.activeElement))
})

test('an open measurement panel is not overprinted by the first-use hint', async t => {
  const { page } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  const hint = page.locator('.hint')
  await hint.waitFor()
  await page.locator('.brief').tap()
  await page.locator('.diagnostics section').waitFor()
  assert.equal(await hint.evaluateAll(nodes => nodes.some(el => getComputedStyle(el).display !== 'none')), false)
})

test('forced colours keep a visible boundary around glass', async t => {
  const { page, open } = await fixture(t)
  await page.emulateMedia({ forcedColors: 'active' })
  await open()
  await page.waitForSelector('#card-0 .shown')
  if (!await page.evaluate(() => matchMedia('(forced-colors: active)').matches)) return
  for (const host of ['header', '.dock']) {
    assert.equal(await page.locator(host).evaluate(el => getComputedStyle(el, '::before').outlineStyle), 'solid')
  }
})

// Where the last borrowed photo was drawn, against where that photo is now.
const recordCopies = page => page.addInitScript(() => {
  const { drawImage } = CanvasRenderingContext2D.prototype
  CanvasRenderingContext2D.prototype.drawImage = function(source, ...args) {
    if (this.canvas.className === 'rm-copy') this.canvas.drawn = { source, args }
    return drawImage.call(this, source, ...args)
  }
  window.copyOffset = host => {
    const copy = document.querySelector(host + ' .rm-copy')
    const { source, args: [x, y] } = copy.drawn
    const box = copy.getBoundingClientRect(), photo = source.getBoundingClientRect()
    return Math.max(Math.abs(box.left + x - photo.left), Math.abs(box.top + y - photo.top))
  }
})
const borrowsPixels = page => page.evaluate(() => CSS.supports('-webkit-backdrop-filter', 'blur(1px)'))

test('WebKit copies include photos the grid draws as resized canvases', async t => {
  const { page, open } = await fixture(t, () => rows(40).map(({ data }) => ({
    data: { ...data, width: 3000, height: 2250, url: data.url.replace('.svg', '.jpg') }
  })), true)
  await page.setViewportSize({ width: 390, height: 844 })
  // A progressive JPEG header, with its resized browser decode simulated.
  await page.route('**/*.jpg', route => route.fulfill({
    contentType: 'image/jpeg', headers: { 'Access-Control-Allow-Origin': '*' },
    body: Buffer.from([255, 216, 255, 194, 0, 11, 8, 8, 202, 11, 184, 1, 1, 17, 0, 255, 217])
  }))
  await page.addInitScript(() => {
    const decode = window.createImageBitmap
    window.createImageBitmap = (file, options) => {
      if (file.type !== 'image/jpeg') return decode(file, options)
      const canvas = document.createElement('canvas')
      canvas.width = options.resizeWidth
      canvas.height = options.resizeHeight
      return decode(canvas)
    }
  })
  await open()
  if (!await borrowsPixels(page)) return
  await page.locator('#card-1 .overview.shown canvas').waitFor()
  await page.locator('.dock .rm-copy').waitFor({ state: 'visible' })
})

test('WebKit copies survive search and follow cards after the feed is replaced', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  if (!await borrowsPixels(page)) return
  await page.waitForSelector('#card-0 .shown')
  await page.evaluate(() => window.scrollTo(0, 600))
  await afterPaint(page)
  await page.evaluate(() => window.scrollBy(0, -120))
  const copies = page.locator('header:has(.sorts) .rm-copy, .dock .rm-copy')
  const visible = () => page.waitForFunction(() => {
    const layers = [...document.querySelectorAll('header .rm-copy, .dock .rm-copy')]
    return layers.length === 2 && layers.every(el => getComputedStyle(el).visibility === 'visible')
  })
  await visible()
  await page.getByRole('button', { name: '在版块内搜索' }).tap()
  await page.locator('dialog #searchbar').fill('moon')
  await page.locator('dialog .clear').tap()
  // Any finished transition repaints the copies while the dialog is up.
  await page.locator('dialog').dispatchEvent('transitionend')
  await afterPaint(page)
  await page.keyboard.press('Escape')
  await page.waitForSelector('dialog', { state: 'detached' })
  await afterPaint(page)
  assert.deepEqual(await copies.evaluateAll(nodes => nodes.map(el => getComputedStyle(el).visibility)), ['visible', 'visible'])

  await page.getByRole('tab', { name: '热门' }).tap()
  await page.waitForSelector('[role=tab]:nth-child(2)[aria-selected=true]')
  await page.waitForSelector('#card-0 .shown')
  await page.locator('.dock .rm-copy').waitFor({ state: 'visible' })
  // The dock must not borrow a previous grid image behind the viewer.
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.locator('.dock .rm-copy').waitFor({ state: 'hidden' })
})

test('WebKit copies track the photo while the header slides in and while it is pinched', async t => {
  const { page, open } = await fixture(t, () => rows(30).map(({ data }) => ({
    data: { ...data, width: 700, height: 1800 }
  })), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="1800"><rect width="700" height="1800" fill="navy"/></svg>'
  }))
  await recordCopies(page)
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  await open()
  if (!await borrowsPixels(page)) return
  await page.waitForSelector('#card-0 .shown')
  const slides = count => page.waitForFunction(n =>
    document.querySelector('header').getAnimations().length === n, count)
  for (const y of [300, 700, 1100]) {
    await page.evaluate(top => window.scrollTo(0, top), y)
    await afterPaint(page)
  }
  await page.waitForSelector('header.hidden')
  await slides(0)
  const offsets = await page.evaluate(async () => {
    const frame = () => new Promise(requestAnimationFrame)
    const header = document.querySelector('header')
    window.scrollBy(0, -80)
    while (!header.getAnimations().length) await frame()
    const [slide] = header.getAnimations()
    slide.pause()
    const seen = []
    for (const time of [60, 120, 200]) {
      slide.currentTime = time
      await frame()
      await frame()
      seen.push(window.copyOffset('header'))
    }
    slide.finish()
    return seen
  })
  assert.ok(offsets.every(value => value < 1), offsets.join())

  await page.touchscreen.tap(160, 420)
  await page.waitForSelector('img.fit.visible[data-photo]')
  await page.waitForFunction(() => !document.querySelector('.img-wrap').matches('.moving, .settling'))
  await page.locator('.close-btn .rm-copy').waitFor({ state: 'visible' })
  await page.waitForFunction(() => !document.querySelector('.close-btn').getAnimations().length)
  await afterPaint(page)
  const layer = page.locator('.overlay')
  const touches = span => [195 - span, 195 + span].map((clientX, identifier) => ({ clientX, clientY: 422, identifier }))
  await layer.dispatchEvent('touchstart', { touches: touches(40) })
  for (const span of [50, 60]) {
    await layer.dispatchEvent('touchmove', { touches: touches(span) })
    await afterPaint(page)
    const offset = await page.evaluate(() => window.copyOffset('.close-btn'))
    assert.ok(offset < 1, 'pinch ' + span + ': ' + offset)
  }
  await layer.dispatchEvent('touchcancel')
})

test('video progress and speed changes leave the photo glass idle', async t => {
  const clip = { data: { name: 't3_clock', title: 'Clock', width: 1280, height: 720, url: 'https://images.example/clock.mp4' } }
  const { page, open } = await fixture(t, () => [clip, ...rows(40)], true)
  if (!await borrowsPixels(page)) return t.skip('WebKit canvas copies only')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/clock.mp4', () => {})
  await open()
  await page.locator('#card-0 .img').tap()
  await page.locator('video').evaluate(video => {
    Object.defineProperty(video, 'duration', { value: 60 })
    Object.defineProperty(video, 'currentTime', { value: 15 })
    video.dispatchEvent(new Event('loadedmetadata'))
    video.dispatchEvent(new Event('play'))
  })
  await page.waitForFunction(() => document.querySelector('.close-btn .rm-copy') &&
    !document.querySelector('.close-btn').getAnimations().length)
  await afterPaint(page)
  await page.evaluate(() => {
    window.clears = 0
    const clear = CanvasRenderingContext2D.prototype.clearRect
    CanvasRenderingContext2D.prototype.clearRect = function (...args) {
      if (this.canvas.matches('.overlay .rm-copy')) window.clears++
      return clear.apply(this, args)
    }
    document.querySelector('video').dispatchEvent(new Event('timeupdate'))
  })
  await afterPaint(page)
  assert.equal(await page.locator('.overlay .dock').evaluate(el => el.style.getPropertyValue('--position')), '25%')
  await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
  const panel = page.locator('.video-gestures')
  await panel.dispatchEvent('touchstart', { touches: [{ clientX: 180, clientY: 300, identifier: 0 }] })
  await page.locator('.speed-feedback').waitFor()
  await panel.dispatchEvent('touchcancel')
  await page.locator('.speed-feedback').waitFor({ state: 'detached' })
  await afterPaint(page)
  assert.equal(await page.evaluate(() => window.clears), 0)
})

test('a fitted photo lends pixels to the toolbar and menu and releases them on return', async t => {
  const { page, open } = await fixture(t, () => rows(12).map(({ data }) => ({
    data: { ...data, width: 700, height: 1800 }
  })), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="1800"><rect width="700" height="1800" fill="skyblue"/><path d="M0 0L700 720V1800H0" fill="navy"/></svg>'
  }))
  await open()
  await page.waitForSelector('#card-0 .shown')
  const copies = await page.evaluate(() => CSS.supports('-webkit-backdrop-filter', 'blur(1px)'))
  await page.touchscreen.tap(160, 420)
  await page.locator('.more-btn').tap()
  await page.locator('.more-menu').waitFor()
  await page.waitForSelector('img.fit.visible[data-photo]')
  for (const host of ['.top-actions', '.close-btn', '.more-menu']) {
    const target = page.locator(host)
    assert.match(await target.evaluate(el => getComputedStyle(el, '::before').backdropFilter), /blur/)
    if (copies) await target.locator('.rm-copy').waitFor({ state: 'visible' })
  }
  await page.setViewportSize({ width: 844, height: 390 })
  if (copies) await page.locator('.close-btn .rm-copy').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  if (copies) await page.locator('.close-btn .rm-copy').waitFor({ state: 'visible' })
  await page.locator('.more-btn').tap()
  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  if (copies) await page.locator('.dock .rm-copy').waitFor({ state: 'visible' })
})

test('sort and range glass never use dark ink as a fill and clear during motion', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'no-preference' })
  await open()
  await page.getByRole('tab', { name: '最受欢迎' }).click()
  const tabs = page.getByRole('tablist')
  const ranges = page.getByRole('radiogroup', { name: '时间范围' })
  await ranges.waitFor()
  for (const group of [ranges, tabs]) {
    const values = await group.evaluate(async row => {
      const face = row.querySelector('.indicator')
      const ctx = document.createElement('canvas').getContext('2d')
      const sample = () => {
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = getComputedStyle(face, '::before').backgroundColor
        ctx.fillRect(0, 0, 1, 1)
        return [...ctx.getImageData(0, 0, 1, 1).data]
      }
      face.getAnimations().forEach(a => a.finish())
      const rest = sample()
      row.querySelector('button:not(.active)').click()
      await new Promise(requestAnimationFrame)
      const animations = face.getAnimations()
      for (const animation of animations) {
        animation.pause()
        animation.currentTime = 75
      }
      const moving = sample()
      animations.forEach(a => a.finish())
      return { rest, moving, settled: sample() }
    })
    assert.ok(values.rest.slice(0, 3).every(channel => channel > 240), JSON.stringify(values))
    assert.ok(values.moving[3] < values.rest[3])
    assert.deepEqual(values.settled, values.rest)
  }
})

// Hit-test real points instead of reading boxes: a chip may extend its tap area
// past its paint, and a neighbour may cover it. Native inputs are left out.
async function smallTaps(page, root) {
  await afterPaint(page)
  return page.locator(root).first().evaluate(node => [...node.querySelectorAll('button, a[href], [role=menuitem]')].flatMap(el => {
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2
    const y = box.y + box.height / 2
    if (!box.width || !el.checkVisibility({ visibilityProperty: true }) || !el.contains(document.elementFromPoint(x, y))) return []
    const missed = [[-21, 0], [21, 0], [0, -21], [0, 21]].filter(([dx, dy]) => {
      if (x + dx < 0 || x + dx >= innerWidth || y + dy < 0 || y + dy >= innerHeight) return false
      return !el.contains(document.elementFromPoint(x + dx, y + dy))
    })
    return missed.length ? [(el.ariaLabel || el.innerText).trim() + ' ' + Math.round(box.width) + '×' + Math.round(box.height)] : []
  }))
}

// The general size scan skips obscured controls. These actions must actually
// be available, including the transparent edge outside the glass.
async function viewerButton(page, name) {
  const button = page.getByRole('button', { name, exact: true })
  await button.waitFor()
  assert.ok(await button.evaluate(el => {
    const box = el.getBoundingClientRect()
    const x = box.x + box.width / 2, y = box.y + box.height / 2
    return el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) &&
      [[0, 0], [-21, 0], [21, 0], [0, -21], [0, 21]].every(([dx, dy]) =>
        el.contains(document.elementFromPoint(x + dx, y + dy)))
  }), name)
  return button
}

test('[A3 A5] touch zoom actions and the menu remain reachable after a photo change', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  for (const name of ['1:1 原始大小', '放大']) {
    const button = await viewerButton(page, name)
    await button.tap({ position: { x: 22, y: 2 } })
    await page.waitForSelector('.img-wrap.zoomed')
    await page.keyboard.press('Escape')
    await page.waitForSelector('.img-wrap:not(.zoomed)')
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector(name === '放大' ? '[data-photo][alt="sky2"].visible' : '[data-photo][alt="sky1"].visible')
  }
  const more = await viewerButton(page, '更多')
  await more.tap()
  await page.getByRole('menu').waitFor()
  await page.keyboard.press('Escape')
  assert.ok(await more.evaluate(el => el === document.activeElement))
  const close = await viewerButton(page, '返回')
  await close.tap()
  await page.waitForSelector('#card-2[data-returned] .img:focus')
})

test('[A5 A6] phone controls keep 44px taps while floating viewer glass stays at 36px', async t => {
  const clip = { data: { name: 't3_size', title: 'Size', width: 1280, height: 720, url: 'https://images.example/size.mp4' } }
  const { page } = await fixture(t, () => [rows(1)[0], clip, ...rows(40, 2)], true)
  await page.setViewportSize({ width: 390, height: 844 })
  const data = Promise.withResolvers()
  t.after(() => data.resolve())
  await page.route('**/size.mp4', async route => { await data.promise; await serveTone(route) })
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('slider').waitFor()
  assert.deepEqual(await smallTaps(page, '#app'), [])

  await page.goto(homeUrl() + 'r/space?q=a')
  await page.waitForSelector('#card-0 .shown')
  await page.locator('.query').waitFor()
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    assert.deepEqual(await smallTaps(page, 'header'), [], 'header at ' + width)
    assert.deepEqual(await smallTaps(page, '.dock'), [], 'dock at ' + width)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  assert.equal(await page.getByRole('button', { name: /多选|复制链接/ }).count(), 0)
  await page.getByRole('button', { name: '在版块内搜索' }).tap()
  await page.locator('dialog[open]').waitFor()
  assert.deepEqual(await smallTaps(page, 'dialog[open]'), [], 'search')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: '换帖测量' }).tap()
  const report = page.getByRole('dialog', { name: '换帖测量' })
  await report.getByRole('switch').tap()
  assert.deepEqual(await smallTaps(page, 'dialog[open]'), [], 'report')
  await report.getByRole('button', { name: '关闭报告' }).tap()

  const faces = selectors => page.evaluate(list => list.map(selector => {
    const node = document.querySelector(selector)
    const inner = node.matches('.rm-glass-before')
    const face = getComputedStyle(node, inner ? '::before' : null)
    // A native button background would show as a ring around the smaller glass.
    const ring = inner && getComputedStyle(node).backgroundColor !== 'rgba(0, 0, 0, 0)'
    return selector + ' ' + parseFloat(face.height) + (ring ? ' ring' : '')
  }), selectors)
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  assert.deepEqual(await faces(['.close-btn', '.top-actions']), ['.close-btn 36', '.top-actions 36'])
  await page.locator('.brief').tap()
  await page.getByText('查看报告').waitFor()
  assert.deepEqual(await smallTaps(page, '.overlay'), [], 'panel')
  await page.locator('.brief').tap()
  await page.getByRole('button', { name: '更多' }).tap()
  await page.locator('.more-menu').waitFor()
  assert.deepEqual(await smallTaps(page, '.overlay'), [], 'menu')
  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.locator('#card-1 .img').tap()
  await page.locator('.playback-tools').waitFor()
  assert.deepEqual(await smallTaps(page, '.overlay'), [])
  assert.deepEqual(await faces(['.details > button', '.playback-tools']), ['.details > button 36', '.playback-tools 36'])

  // The speed notice shares the top row. The measurement brief must not cover it.
  const brief = page.locator('.brief')
  const panel = page.locator('.video-gestures')
  const badge = page.locator('.speed-feedback [role=status]')
  const point = clientY => [{ clientX: 195, clientY, identifier: 0 }]
  assert.ok(await brief.isVisible())
  await panel.dispatchEvent('touchstart', { touches: point(300) })
  await badge.waitFor()
  assert.ok(!await brief.isVisible())
  const row = await page.locator('.close-btn').boundingBox()
  const box = await badge.boundingBox()
  assert.equal(box.height, 36)
  assert.equal(box.y + box.height / 2, row.y + row.height / 2)
  await panel.dispatchEvent('touchmove', { touches: point(380) })
  await panel.dispatchEvent('touchend', { changedTouches: point(380) })
  const unlock = page.getByRole('button', { name: /^解锁倍速/ })
  await unlock.waitFor()
  await badge.waitFor({ state: 'detached' })
  await brief.waitFor()
  const lock = await unlock.locator('svg').boundingBox()
  const tools = await page.locator('.playback-tools').boundingBox()
  assert.ok(lock.x - (tools.x + 4) >= 5, 'the lock keeps clear of the rounded end')
  // Devices without Apple's font draw wider digits. They must not push the lock.
  await unlock.evaluate(node => { node.style.letterSpacing = '2px' })
  assert.equal((await unlock.locator('svg').boundingBox()).x, lock.x)
  await unlock.evaluate(node => { node.style.letterSpacing = '' })
  await page.locator('.details > button').tap()
  // Before a first frame, the cover needs a real playback action. The
  // smaller, passive pause mark belongs to an already visible frame.
  const resume = page.getByRole('button', { name: '点按播放' })
  await resume.waitFor()
  assert.equal(await page.locator('.paused-mark').count(), 0)
  assert.deepEqual(await smallTaps(page, '.overlay'), [], 'resume with an outstanding request')
  await resume.tap()
  data.resolve()
  await page.waitForFunction(() => {
    const video = document.querySelector('.player video')
    return video?.currentTime > 0.2 && video.playbackRate === 2 && !document.querySelector('.img-wrap.covering')
  })
  await page.locator('.details > button').tap()
  await page.locator('.paused-mark').waitFor()
  assert.equal(await resume.count(), 0)
  assert.deepEqual(await faces(['.paused-mark']), ['.paused-mark 36'])
})

test('[A3 A4] viewer tools take precedence over a pending single tap', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  const more = page.locator('.more-btn')
  const box = await more.boundingBox()
  const tapMore = () => page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2)
  await page.clock.install()
  await page.clock.pauseAt(new Date(await page.evaluate(() => Date.now() + 1000)))
  await page.touchscreen.tap(195, 422)
  await page.clock.runFor(120)
  await tapMore()
  assert.equal(await page.getByRole('menu').isVisible(), true)
  await page.clock.runFor(400)
  assert.equal(await page.getByRole('menu').isVisible(), true)
  assert.equal(await more.getAttribute('aria-expanded'), 'true')
  assert.equal(await page.locator('.overlay.chrome-off').count(), 0)

  // Closing the menu must also leave the next tap free to hide the controls.
  await tapMore()
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  await page.touchscreen.tap(195, 422)
  await page.clock.runFor(400)
  assert.equal(await page.locator('.overlay.chrome-off').count(), 1)
})

test('[A3 A4 A6] viewer menu owns focus and navigation until Escape, Tab or activation', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: value => { window.copied = value } } })
  })
  await open()
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('[data-photo].visible')
  const more = page.locator('.more-btn')
  const items = page.getByRole('menuitem')
  const focused = node => node.evaluate(el => document.activeElement === el)
  await more.press('Enter')
  assert.ok(await focused(items.first()))
  // A wheel over the visible picture must not page underneath the menu.
  assert.equal(await page.locator('.photo-box').evaluate(node =>
    node.dispatchEvent(new WheelEvent('wheel', { bubbles: true, cancelable: true, deltaY: 120 }))), false)
  await page.keyboard.press('ArrowDown')
  assert.ok(await focused(items.last()))
  await page.keyboard.press('ArrowDown')
  assert.ok(await focused(items.first()))
  await page.keyboard.press('ArrowUp')
  assert.ok(await focused(items.last()))
  await page.keyboard.press('z')
  await page.keyboard.press('c')
  assert.equal(await page.evaluate(() => window.copied), undefined)
  assert.equal(await page.locator('.img-wrap.zoomed').count(), 0)
  await page.keyboard.press('Escape')
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  assert.ok(await focused(more))
  await page.keyboard.press('Enter')
  await page.keyboard.press('Tab')
  assert.equal(await items.count(), 0)
  assert.ok(await focused(page.locator('.close-btn')))
  await more.press('Enter')
  await page.keyboard.press('Shift+Tab')
  assert.ok(await focused(more))
  assert.equal(await items.count(), 0)
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  assert.equal(await page.evaluate(() => window.copied), 'https://images.example/sky0.svg')
  assert.ok(await focused(more))
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo][alt="sky1"].visible')
})

test('[A3 A4] a delayed copy cannot announce success for a different photo or a closed viewer', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: link => new Promise(resolve => { window.pendingCopy = { link, resolve } }) }
    })
  })
  await open()
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('[data-photo][alt="sky0"].visible')
  for (const [i, key] of ['ArrowDown', 'Escape'].entries()) {
    await page.keyboard.press('c')
    assert.equal(await page.evaluate(() => window.pendingCopy.link), 'https://images.example/sky' + i + '.svg')
    await page.keyboard.press(key)
    await page.waitForSelector(i ? '#card-1 .img:focus' : '[data-photo][alt="sky1"].visible')
    await page.evaluate(() => window.pendingCopy.resolve())
    await afterPaint(page)
    assert.equal(await page.getByText('已复制链接').count(), 0)
  }
})

test('[A3 A4] tapping a keyboard-opened viewer menu executes the item without a photo gesture', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'share', { value: undefined })
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: value => { window.copied = value } } })
  })
  await open()
  await page.locator('#card-0 .img').press('Enter')
  await page.waitForSelector('[data-photo].visible')
  const more = page.locator('.more-btn')
  await more.press('Enter')
  await page.getByRole('menuitem').first().tap()
  await afterPaint(page)
  assert.equal(await page.evaluate(() => window.copied), 'https://images.example/sky0.svg')
  assert.equal(await more.getAttribute('aria-expanded'), 'false')
  assert.equal(await page.locator('.overlay.chrome-off').count(), 0)
})

test('[A1] keyboard sort previews focus without a request until activation and ignores browser shortcuts', async t => {
  const { page, open, calls } = await fixture(t)
  await open()
  await page.waitForSelector('#card-0 .shown')
  const tabs = page.getByRole('tab')
  await tabs.first().focus()
  const focused = () => page.locator('.sorts button:focus').textContent({ timeout: 1000 })
  await page.keyboard.press('ArrowLeft')
  assert.equal(await focused(), '上升中')
  await page.keyboard.press('Home')
  assert.equal(await focused(), '最佳')
  await page.keyboard.press('End')
  await page.keyboard.press('ArrowLeft')
  assert.equal(await focused(), '最受欢迎')
  assert.equal(await tabs.first().getAttribute('aria-selected'), 'true')
  assert.equal(calls.length, 1)
  await page.keyboard.press('Enter')
  await page.waitForSelector('.ranges button[aria-checked=true]')
  await page.waitForSelector('#card-0 .shown')
  assert.equal(calls.length, 2)
  await page.keyboard.press('Tab')
  assert.equal(await page.locator('.ranges button:focus').textContent({ timeout: 1000 }), '今天')
  await page.keyboard.press('Control+ArrowRight')
  assert.equal(await page.locator('.ranges button:focus').textContent(), '今天')
  await page.keyboard.press('End')
  await page.waitForSelector('#card-0 .shown')
  assert.equal(await page.locator('.ranges button:focus').textContent(), '全部')
  assert.equal(calls.length, 3)
})

test('[A1 A2] keyboard opens related communities and Escape returns focus without navigating', async t => {
  const { page, open, calls } = await fixture(t)
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['Moon', 'Sky'] } }))
  await open()
  await page.waitForSelector('#card-0 .shown')
  const button = page.getByRole('button', { name: '相关版块' })
  await button.press('Enter')
  await page.locator('.related-row').waitFor()
  assert.equal(await page.locator('.related-row button:focus').count(), 1)
  assert.equal(await page.locator('.related-row button:focus').textContent(), 'r/Moon')
  await page.keyboard.press('Tab')
  assert.equal(await page.locator('.related-row button:focus').textContent(), 'r/Sky')
  await page.keyboard.press('Tab')
  assert.ok(await button.evaluate(node => node === document.activeElement))
  await page.keyboard.press('Shift+Tab')
  assert.equal(await page.locator('.related-row button:focus').textContent(), 'r/Sky')
  await page.keyboard.press('Escape')
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  assert.ok(await button.evaluate(node => node === document.activeElement))
  await button.press('Space')
  await page.locator('.related-row').waitFor()
  await page.keyboard.press('/')
  await page.waitForSelector('#searchbar:focus')
  await page.keyboard.press('Escape')
  await page.waitForSelector('#searchbar', { state: 'detached' })
  assert.equal(await button.getAttribute('aria-expanded'), 'false')
  assert.equal(calls.length, 1)
})

test('[A1 A2] closing related communities with a swipe leaves the next keyboard action intact', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['Moon', 'Sky'] } }))
  await open()
  const card = page.locator('#card-0')
  await card.locator('.shown').waitFor()
  const hub = page.getByRole('button', { name: '相关版块' })
  for (const [end, key] of [['pointercancel', 'Enter'], ['pointerup', 'Space']]) {
    await hub.tap()
    await page.locator('.related-row').waitFor()
    // A scroll cancels the pointer. A drag can also end without generating a click.
    const pointer = { pointerId: 9, pointerType: 'touch', isPrimary: true }
    await card.dispatchEvent('pointerdown', pointer)
    await card.dispatchEvent(end, pointer)
    assert.equal(await hub.getAttribute('aria-expanded'), 'false')
    await hub.press(key)
    assert.equal(await hub.getAttribute('aria-expanded'), 'true')
    assert.equal(await page.locator('.related-row button:focus').count(), 1)
    await page.keyboard.press('Escape')
  }
  await hub.tap()
  await card.tap()
  assert.equal(await hub.getAttribute('aria-expanded'), 'false')
  await afterPaint(page)
  assert.equal(await page.locator('.overlay, .masonry[aria-busy=true]').count(), 0)
  await card.tap()
  await page.waitForSelector('.overlay')
  assert.equal(calls.length, 1)
})

test('[A1 A2] a held Space on related communities survives touch feedback and yields to newer input', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['Moon', 'Sky'] } }))
  await open()
  const card = page.locator('#card-0')
  await card.locator('.shown').waitFor()
  const hub = page.getByRole('button', { name: '相关版块' })
  const expanded = () => hub.getAttribute('aria-expanded')
  await hub.tap()
  await page.locator('.related-row').waitFor()
  const pointer = { pointerId: 9, pointerType: 'touch', isPrimary: true }
  await card.dispatchEvent('pointerdown', pointer)
  await card.dispatchEvent('pointerup', pointer)
  assert.equal(await expanded(), 'false')
  // Chromium can clear the earlier tap's :active during a held key.
  await hub.press('Space', { delay: 250 })
  assert.equal(await expanded(), 'true')
  assert.equal(await page.locator('.related-row button:focus').textContent(), 'r/Moon')
  await page.keyboard.press('Escape')

  await page.keyboard.down('Space')
  await page.keyboard.down('Space')
  assert.equal(await expanded(), 'false')
  await page.keyboard.up('Space')
  assert.equal(await expanded(), 'true')
  await page.keyboard.press('Escape')
  await page.keyboard.down('Space')
  await page.locator('.refresh-seg').focus()
  await hub.focus()
  await page.keyboard.up('Space')
  assert.equal(await expanded(), 'false')
  assert.equal(await hub.evaluate(node => node.matches(':active')), false)
  await page.keyboard.down('Space')
  await page.keyboard.press('Escape')
  await page.keyboard.up('Space')
  assert.equal(await expanded(), 'false')
  assert.equal(await hub.evaluate(node => node.matches(':active')), false)
  await page.keyboard.down('Space')
  await hub.tap()
  await page.keyboard.up('Space')
  assert.equal(await expanded(), 'true')
  assert.equal(calls.length, 1)
})

test('[A3 A8] Back invalidates link feedback as soon as the viewer begins closing', async t => {
  const { page, open } = await fixture(t)
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => new Promise(resolve => { window.resolveLink = resolve }) }
    })
  })
  await open()
  const card = page.locator('#card-0 .img')
  for (const onBack of [true, false]) {
    await card.press('Enter')
    await page.waitForSelector('[data-photo].visible')
    await page.keyboard.press('c')
    if (onBack) {
      await page.evaluate(() => window.addEventListener('popstate', () => window.resolveLink(), { once: true }))
    } else {
      await page.evaluate(() => window.resolveLink())
      await page.locator('.overlay').getByText('已复制链接').waitFor()
    }
    await page.goBack()
    await page.waitForSelector('#card-0 .img:focus')
    await afterPaint(page)
    assert.equal(await page.getByText('已复制链接').count(), 0)
  }
})

async function checkNotice(page, text) {
  const notice = page.locator('.hint.edge-notice')
  const panel = page.locator('.diagnostics section')
  await notice.filter({ hasText: text }).waitFor()
  await panel.waitFor()
  await afterPaint(page)
  const boxes = await page.evaluate(() => {
    const rect = selector => {
      const el = document.querySelector(selector)
      if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return null
      const { left, top, right, bottom, width, height } = el.getBoundingClientRect()
      if (!width || !height || left < 0 || top < 0 || right > innerWidth || bottom > innerHeight ||
          el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1) return null
      return { left, top, right, bottom }
    }
    return [rect('.hint.edge-notice'), rect('.diagnostics section')]
  })
  const [a, b] = boxes
  assert.ok(a && b, 'both the notice and the complete panel must be visible')
  assert.ok(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top, JSON.stringify(boxes))
  const report = panel.getByText('查看报告')
  assert.ok(await report.evaluate(el => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
  }))
}

for (const first of ['notice', 'panel']) {
  test('[A1 A3 A7] measurement and the last-page warning share space through rotation, first ' + first, async t => {
    const failedPage = Promise.withResolvers()
    const retry = Promise.withResolvers()
    t.after(() => { failedPage.resolve(502); retry.resolve([]) })
    const { page, calls } = await fixture(t, n => n === 1 ? rows(2) : n === 2 ? failedPage.promise : retry.promise, true)
    const portrait = { width: first === 'notice' ? 320 : 390, height: first === 'notice' ? 568 : 844 }
    await page.setViewportSize(portrait)
    await page.goto(homeUrl() + 'r/space?debug=1')
    await page.locator('#card-0 .img').tap()
    await page.waitForSelector('[data-photo].visible[alt="sky0"]')
    await page.getByText('等待换帖', { exact: true }).waitFor()
    await page.keyboard.press('ArrowDown')
    await page.waitForSelector('[data-photo].visible[alt="sky1"]')
    const loading = page.locator('.overlay').getByRole('status', { name: '正在加载更多', exact: true })
    const brief = page.locator('.brief')
    const notice = page.locator('.overlay').getByText('下一页未能载入', { exact: false })
    await loading.waitFor()
    if (first === 'panel') await brief.tap()
    failedPage.resolve(502)
    await notice.waitFor()
    await loading.waitFor({ state: 'detached' })
    if (first === 'notice') await brief.tap()
    await page.locator('.diagnostics .live').waitFor()
    await checkNotice(page, '下一页未能载入')
    await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
    await checkNotice(page, '下一页未能载入')
    await page.setViewportSize({ width: 844, height: 390 })
    await checkNotice(page, '下一页未能载入')
    await page.setViewportSize(portrait)
    await brief.tap()
    await page.locator('.diagnostics section').waitFor({ state: 'detached' })
    await notice.waitFor()
    await brief.tap()
    await checkNotice(page, '下一页未能载入')
    assert.equal(calls.length, 2)
    await page.keyboard.press('ArrowDown')
    await loading.waitFor()
    await notice.waitFor({ state: 'detached' })
    assert.equal(calls.length, 3)
    retry.resolve([])
    await checkNotice(page, '已经是最后一个帖子')
    await loading.waitFor({ state: 'detached' })
    assert.equal(calls.length, 3)
  })
}

async function searchHistory(page, open) {
  await page.addInitScript(() => {
    const key = 'CapacitorStorage.searches'
    if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify(['moon', 'stars']))
  })
  await open()
  await page.waitForSelector('#card-0 .shown')
  await page.keyboard.press('/')
  await page.waitForSelector('dialog .pick')
}

async function checkButtonFeedback(page, target, minimum = 44) {
  const clip = await target.boundingBox()
  assert.ok(clip && clip.width >= minimum && clip.height >= minimum)
  const appearance = async () => {
    await afterPaint(page)
    await target.evaluate(el => Promise.all(el.getAnimations({ subtree: true }).map(a => a.finished)))
    return page.screenshot({ clip })
  }
  await page.mouse.move(24, 380)
  const rest = await appearance()
  await page.mouse.move(clip.x + clip.width / 2, clip.y + clip.height / 2)
  const hover = await appearance()
  await page.mouse.down()
  assert.ok(await target.evaluate(el => el.matches(':active')))
  const down = await appearance()
  assert.deepEqual(await target.boundingBox(), clip)
  await page.mouse.move(24, 380)
  await page.mouse.up()
  assert.ok(!rest.equals(hover), 'hover should visibly identify the target')
  assert.ok(!hover.equals(down), 'press should be distinguishable from hover')
  assert.equal(await page.evaluate(() => getSelection()?.toString()), '', 'dragging out must not select a button label')
  assert.ok(rest.equals(await appearance()), 'sliding out should release the decoration')
}

for (const control of ['clear all', 'history term', 'remove term']) {
  test('[A1] search history distinguishes hover, press and a cancelled press on ' + control, async t => {
    const { page, open, calls } = await fixture(t)
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    await searchHistory(page, open)
    await page.fill('#searchbar', 'mo')
    await page.locator('dialog .pick').filter({ hasText: 'stars' }).waitFor({ state: 'detached' })
    await page.mouse.click(24, 380)
    const target = page.locator('dialog').getByRole('button', {
      name: { 'clear all': '清除全部', 'history term': 'moon', 'remove term': '删除这条记录：moon' }[control],
      exact: true
    })
    await checkButtonFeedback(page, target)
    assert.equal(await page.locator('dialog .pick').innerText(), 'moon')
    assert.equal(calls.length, 1)
  })
}

test('[A1] enlarged search history supports touch, keyboard focus, undo and submission', async t => {
  const { page, open, calls } = await fixture(t, (_n, url) => rows(60, url.searchParams.get('q') || 'sky'), true)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.emulateMedia({ colorScheme: 'dark', contrast: 'more', reducedMotion: 'reduce' })
  await searchHistory(page, open)
  await page.evaluate(() => { document.documentElement.style.fontSize = '20px' })
  assert.deepEqual(await smallTaps(page, 'dialog'), [])
  const dialog = page.locator('dialog')
  await dialog.getByRole('button', { name: '删除这条记录：moon' }).press('Enter')
  await dialog.getByRole('button', { name: '删除这条记录：stars' }).waitFor()
  assert.equal(await dialog.locator('.remove:focus-visible').count(), 1)
  await dialog.getByRole('button', { name: '清除全部' }).tap()
  await dialog.getByText('还没有搜索记录').waitFor()
  await dialog.getByRole('button', { name: '撤销' }).tap()
  assert.equal(await dialog.locator('.pick').innerText(), 'stars')
  await dialog.locator('.pick').tap()
  await page.waitForSelector('#card-0 .shown[alt="stars0"]')
  assert.equal(calls.length, 2)
})

test('[A1] glass reset and the measurement switch show separate hover and press states', async t => {
  const { page, open } = await fixture(t)
  await page.goto(homeUrl() + 'settings')
  const slider = page.locator('#glass')
  const reset = page.getByRole('button', { name: '重置玻璃厚度' })
  await slider.waitFor()
  assert.ok(await reset.isDisabled())
  await slider.press('End')
  await checkButtonFeedback(page, reset)
  assert.equal(await slider.inputValue(), '100')
  await open()
  await page.getByRole('button', { name: '换帖测量' }).click()
  const toggle = page.getByRole('switch')
  await toggle.waitFor()
  await checkButtonFeedback(page, toggle)
  assert.equal(await toggle.getAttribute('aria-checked'), 'false')
})

test('[A1 A3] desktop viewer measurement, original size and menu keep stable feedback targets', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').click()
  await page.waitForSelector('[data-photo].visible')
  await checkButtonFeedback(page, page.locator('.brief'))
  await checkButtonFeedback(page, page.locator('.original-size'), 36)
  await page.locator('.more-btn').click()
  await checkButtonFeedback(page, page.getByRole('menuitem').first())
  assert.equal(await page.locator('.more-menu').count(), 1)
})

test('[A1 A3 A7] first-post feedback stays readable with measurement open and ends on navigation', async t => {
  const { page, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('[data-photo].visible')
  await page.locator('.brief').tap()
  await page.keyboard.press('ArrowUp')
  const hint = page.getByText('已经是第一个帖子')
  await hint.waitFor({ state: 'attached' })
  assert.ok(await hint.isVisible())
  await checkNotice(page, '已经是第一个帖子')
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(await hint.count(), 0)
  await page.locator('.more-btn').tap()
  await page.waitForSelector('.more-menu')
  assert.ok(!await page.locator('.diagnostics section').isVisible())
  await page.keyboard.press('Escape')
  await page.locator('.diagnostics section').waitFor()
  assert.equal(calls.length, 1)
})

test('[A1 A3 A8] a viewer result leaves the time-limited search undo usable across a photo change', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async () => {} } })
  })
  await searchHistory(page, open)
  await page.getByRole('button', { name: '清除全部' }).tap()
  await page.getByText('还没有搜索记录').waitFor()
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.locator('#card-0 .img').tap()
  const viewer = page.locator('.overlay')
  const undo = viewer.getByRole('button', { name: '撤销' })
  await undo.waitFor()
  await page.keyboard.press('c')
  await viewer.getByText('已复制链接').waitFor()
  assert.ok(await undo.isVisible())
  assert.equal(await viewer.locator('.toast').count(), 1)
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  assert.equal(await viewer.getByText('已复制链接').count(), 0)
  await undo.tap()
  await page.locator('.toast').waitFor({ state: 'detached' })
  assert.equal(await viewer.count(), 1)
  await page.goBack()
  await page.waitForSelector('#card-1 .img:focus')
  await page.keyboard.press('/')
  await page.getByRole('button', { name: 'moon', exact: true }).waitFor()
  assert.equal(calls.length, 1)
})

test('[A1 A8] undoing a history clear keeps a newer search after reload', async t => {
  const { page, calls, open } = await fixture(t, (_n, url) => rows(60, url.searchParams.get('q') || 'sky'))
  await searchHistory(page, open)
  await page.getByRole('button', { name: '清除全部' }).click()
  await page.fill('#searchbar', 'orion')
  await page.locator('#searchbar').press('Enter')
  await page.waitForSelector('#card-0 .shown[alt="orion0"]')
  await page.getByRole('button', { name: '撤销' }).click()
  const saved = await page.evaluate(async () => {
    const key = 'CapacitorStorage.searches'
    await navigator.locks?.request(key, () => {})
    return JSON.parse(localStorage.getItem(key))
  })
  assert.deepEqual(saved, ['moon', 'orion', 'stars'])
  await page.reload()
  await page.waitForSelector('#card-0 .shown[alt="orion0"]')
  await page.keyboard.press('/')
  await page.getByRole('button', { name: '清除搜索词' }).click()
  await page.getByRole('button', { name: 'moon', exact: true }).waitFor()
  assert.deepEqual(await page.locator('dialog .pick').allInnerTexts(), ['moon', 'orion', 'stars'])
  assert.equal(calls.length, 3)
})

test('[A1 A8] undo merges a search written from another tab without duplicates', async t => {
  const { page, open } = await fixture(t)
  await searchHistory(page, open)
  const other = await page.context().newPage()
  await other.goto(homeUrl() + 'r/space')
  await other.waitForSelector('#card-0 .shown')
  await page.getByRole('button', { name: '清除全部' }).click()
  await other.waitForFunction(() => localStorage.getItem('CapacitorStorage.searches') === '[]')
  await other.keyboard.press('/')
  await other.fill('#searchbar', 'orion')
  await other.locator('#searchbar').press('Enter')
  await page.getByRole('button', { name: 'orion', exact: true }).waitFor()
  await page.getByRole('button', { name: '撤销' }).click()
  await page.getByRole('button', { name: 'stars', exact: true }).waitFor()
  assert.deepEqual(await page.locator('dialog .pick').allInnerTexts(), ['moon', 'orion', 'stars'])
})

test('[A1 A2] short landscape keeps related communities tappable below time ranges', async t => {
  const { page, open, calls } = await fixture(t, undefined, true)
  await page.route('**/related.json*', route => route.fulfill({ json: { names: ['Moon', 'Cloud'] } }))
  await page.setViewportSize({ width: 568, height: 320 })
  await open()
  await page.getByRole('tab', { name: '最受欢迎' }).tap()
  await page.locator('.ranges').waitFor()
  await page.waitForSelector('#card-0 .shown')
  await page.getByRole('button', { name: '相关版块' }).tap()
  const moon = page.locator('.related-row button').first()
  await moon.waitFor()
  for (const size of [16, 20]) {
    await page.evaluate(px => { document.documentElement.style.fontSize = px + 'px' }, size)
    await afterPaint(page)
    assert.ok(await moon.evaluate(el => {
      const r = el.getBoundingClientRect()
      return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2))
    }), 'covered related community at font size ' + size)
  }
  const count = calls.length
  await moon.tap()
  await page.waitForURL(/\/r\/moon$/i)
  await page.waitForSelector('#card-0 .shown')
  assert.equal(calls.length, count + 1)
})

async function blockSearchWrites(page) {
  await page.evaluate(() => {
    const write = Storage.prototype.setItem
    window.allowSaving = () => { Storage.prototype.setItem = write }
    Storage.prototype.setItem = function (key, value) {
      if (key === 'CapacitorStorage.searches') throw new DOMException('full', 'QuotaExceededError')
      write.call(this, key, value)
    }
  })
}

test('[A1 A8] search undo keeps keyboard focus and survives a failed save with automatic recovery', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 320, height: 568 })
  await searchHistory(page, open)
  await blockSearchWrites(page)
  await page.keyboard.press('Tab')
  assert.ok(await page.getByRole('button', { name: '清除全部' }).evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  const retry = page.getByRole('button', { name: '重试', exact: true })
  const undo = page.getByRole('button', { name: '撤销', exact: true })
  await retry.waitFor()
  assert.ok(await undo.isVisible())
  await page.evaluate(() => { window.allowSaving(); window.dispatchEvent(new Event('focus')) })
  await page.waitForFunction(() => localStorage.getItem('CapacitorStorage.searches') === '[]')
  await retry.waitFor({ state: 'detached' })
  assert.ok(await undo.isVisible())
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
  await page.keyboard.press('Tab')
  assert.ok(await undo.evaluate(el => el === document.activeElement))
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'moon', exact: true }).waitFor()
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
  await page.waitForFunction(() => JSON.parse(localStorage.getItem('CapacitorStorage.searches')).includes('moon'))
})

for (const undo of [false, true]) {
  test('[A1 A8] replaying a failed clear keeps a query added by another tab, undo ' + undo, async t => {
    const { page, open } = await fixture(t)
    await searchHistory(page, open)
    const other = await page.context().newPage()
    await other.goto(homeUrl() + 'r/space')
    await other.waitForSelector('#card-0 .shown')
    await blockSearchWrites(page)
    await page.getByRole('button', { name: '清除全部' }).press('Enter')
    await page.getByRole('button', { name: '重试', exact: true }).waitFor()

    await other.keyboard.press('/')
    await other.fill('#searchbar', 'orion')
    await other.locator('#searchbar').press('Enter')
    const key = 'CapacitorStorage.searches'
    await page.waitForFunction(k => JSON.parse(localStorage.getItem(k)).includes('orion'), key)
    if (undo) await page.getByRole('button', { name: '撤销' }).press('Enter')
    await page.evaluate(() => { window.allowSaving(); window.dispatchEvent(new Event('focus')) })
    await page.getByRole('button', { name: '重试', exact: true }).waitFor({ state: 'detached' })
    const expected = undo ? ['moon', 'orion', 'stars'] : ['orion']
    const saved = await page.evaluate(async k => {
      await navigator.locks?.request(k, () => {})
      return JSON.parse(localStorage.getItem(k))
    }, key)
    assert.deepEqual(saved, expected)
    assert.deepEqual(await page.locator('dialog .pick').allInnerTexts(), expected)
    await other.reload()
    await other.keyboard.press('/')
    await other.getByRole('button', { name: '清除搜索词' }).click()
    await other.getByRole('button', { name: 'orion', exact: true }).waitFor()
    assert.deepEqual(await other.locator('dialog .pick').allInnerTexts(), expected)
  })
}

test('[A1 A8] keyboard undo after reopening search returns focus to the new field', async t => {
  const { page, open, calls } = await fixture(t)
  await searchHistory(page, open)
  await page.getByRole('button', { name: '清除全部' }).press('Enter')
  await page.keyboard.press('Escape')
  await page.locator('dialog').waitFor({ state: 'detached' })
  await page.keyboard.press('/')
  await page.getByRole('button', { name: '撤销' }).press('Enter')
  await page.getByRole('button', { name: 'moon', exact: true }).waitFor()
  assert.equal(await page.locator('#searchbar:focus').count(), 1)
  await page.keyboard.type('sta')
  assert.equal(await page.inputValue('#searchbar'), 'sta')
  assert.deepEqual(await page.locator('dialog .pick').allInnerTexts(), ['stars'])
  assert.equal(calls.length, 1)
})

test('[A1 A3] measurement actions use the panel glass, with distinct hover, press and release', async t => {
  const { page, calls } = await fixture(t)
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.locator('#card-0 .img').click()
  await page.getByText('等待换帖', { exact: true }).click()
  const panel = page.locator('.diagnostics section')
  await panel.getByRole('button', { name: '复制', exact: true }).waitFor()
  for (const label of ['查看报告', '复制']) {
    const target = panel.getByRole('button', { name: label, exact: true })
    const resting = await target.evaluate(el => {
      const style = getComputedStyle(el)
      return [style.backgroundImage, style.boxShadow, style.backgroundColor]
    })
    assert.deepEqual(resting, ['none', 'none', 'rgba(0, 0, 0, 0)'], label)
    await checkButtonFeedback(page, target)
  }
  assert.equal(await page.locator('dialog[open], .toast').count(), 0)
  assert.equal(calls.length, 1)
})

test('[A1 A3] measurement sheet has no accent perimeter and keeps keyboard focus on controls', async t => {
  const { page, open } = await fixture(t)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  const trigger = page.getByRole('button', { name: '换帖测量' })
  await trigger.press('Enter')
  const sheet = page.getByRole('dialog', { name: '换帖测量' })
  const close = sheet.getByRole('button', { name: '关闭报告' })
  await close.waitFor()
  await afterPaint(page)
  const box = await sheet.boundingBox()
  // Look directly in the two pixels above the straight part of the rim.
  const strip = await page.screenshot({ clip: { x: 44, y: Math.round(box.y) - 4, width: 302, height: 2 } })
  const tinted = await page.evaluate(async bytes => {
    const image = new Image()
    image.src = 'data:image/png;base64,' + bytes
    await image.decode()
    const ctx = document.createElement('canvas').getContext('2d')
    ctx.canvas.width = image.width
    ctx.canvas.height = image.height
    ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue('--accent-color')
    ctx.fillRect(0, 0, 1, 1)
    const accent = ctx.getImageData(0, 0, 1, 1).data
    ctx.drawImage(image, 0, 0)
    const pixels = ctx.getImageData(0, 0, image.width, image.height).data
    let total = 0
    for (let i = 0; i < pixels.length; i += 4)
      if ([0, 1, 2].every(c => Math.abs(accent[c] - pixels[i + c]) <= 4)) total++
    return total
  }, strip.toString('base64'))
  assert.equal(tinted, 0)
  assert.equal(await sheet.evaluate(el => getComputedStyle(el).outlineStyle), 'none')
  await close.focus()
  assert.equal(await close.evaluate(el => el.matches(':focus-visible') && getComputedStyle(el).outlineStyle !== 'none'), true)
  await page.keyboard.press('Escape')
  await sheet.waitFor({ state: 'detached' })
  assert.equal(await trigger.evaluate(node => document.activeElement === node), true)
})

test('[A1 A3] the measurement mode indicator and keyboard follow the selected option inside a modal', async t => {
  const { page } = await fixture(t)
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.getByRole('button', { name: '换帖测量' }).click()
  const group = page.getByRole('radiogroup', { name: '采集模式' })
  await group.getByRole('radio', { name: '日常' }).press('ArrowRight')
  assert.equal(await group.getByRole('radio', { name: '深度诊断' }).getAttribute('aria-checked'), 'true')
  assert.equal(await group.locator('[aria-checked=true]:focus-visible').count(), 1)
  await page.keyboard.press('Home')
  assert.equal(await group.getByRole('radio', { name: '日常' }).getAttribute('aria-checked'), 'true')
  assert.equal(await group.locator('.indicator').count(), 1)
})

test('[A1 A3] the measurement sheet shares live glass thickness with settings and honours higher contrast', async t => {
  const { page } = await fixture(t, undefined, true)
  const prefs = await page.context().newPage()
  await prefs.goto(homeUrl() + 'settings')
  const slider = prefs.getByRole('slider')
  await page.goto(homeUrl() + 'r/space?debug=1')
  await page.getByRole('button', { name: '换帖测量' }).tap()
  const sheet = page.getByRole('dialog', { name: '换帖测量' })
  await sheet.getByRole('switch').waitFor()
  const read = () => sheet.evaluate(el => {
    const s = getComputedStyle(el, el.classList.contains('rm-glass-before') ? '::before' : null)
    return { color: s.backgroundColor, filter: s.backdropFilter || s.webkitBackdropFilter }
  })
  for (const name of ['浅色', '深色']) {
    await prefs.getByRole('radio', { name }).tap()
    await page.waitForFunction(dark => document.documentElement.dataset.scheme === (dark ? 'dark' : 'light'), name === '深色')
    const samples = []
    for (const [key, weight] of [['Home', '0'], ['End', '1']]) {
      await slider.press(key)
      await page.waitForFunction(value => getComputedStyle(document.documentElement).getPropertyValue('--glass-weight').trim() === value, weight)
      await afterPaint(page)
      samples.push(await read())
    }
    assert.notEqual(samples[0].color, samples[1].color, name)
    assert.match(samples[0].filter, /blur\(/)
    assert.notEqual(samples[0].filter, samples[1].filter)
  }
  await page.emulateMedia({ contrast: 'more' })
  await afterPaint(page)
  const solid = await read()
  assert.equal(solid.filter, 'none')
  assert.match(solid.color, /^rgb\(/)
})

test('[A1 A3 A5] measurement borrows fitted photo glass only while present and releases it on exit', async t => {
  const { page } = await fixture(t, () => rows(40).map(({ data }) => ({ data: { ...data, width: 700, height: 1800 } })), true)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route('**/*.svg', route => route.fulfill({
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="700" height="1800"><rect width="700" height="1800" fill="skyblue"/><path d="M0 0L700 720V1800H0" fill="navy"/></svg>'
  }))
  await page.goto(homeUrl() + 'r/space?debug=1')
  const copies = await page.evaluate(() => CSS.supports('-webkit-backdrop-filter', 'blur(1px)'))
  await page.locator('#card-0 .img').tap()
  await page.waitForSelector('img.fit.visible[data-photo]')
  await page.getByText('等待换帖', { exact: true }).tap()
  await page.locator('.diagnostics section').waitFor()
  const ids = []
  for (const host of ['.brief span', '.diagnostics section']) {
    const layer = page.locator(host)
    await page.waitForFunction(q => document.querySelector(q)?.style.getPropertyValue('--glass-refraction'), host)
    const state = await layer.evaluate(el => ({
      filter: getComputedStyle(el, '::before').backdropFilter,
      map: el.style.getPropertyValue('--glass-refraction')
    }))
    assert.match(state.filter, /blur/)
    ids.push(state.map.match(/#(rm-lens-\d+)/)[1])
    if (copies) await layer.locator('.rm-copy').waitFor({ state: 'visible' })
  }
  await page.setViewportSize({ width: 844, height: 390 })
  if (copies) await page.locator('.brief .rm-copy').waitFor({ state: 'hidden' })
  await page.setViewportSize({ width: 390, height: 844 })
  if (copies) await page.locator('.brief .rm-copy').waitFor({ state: 'visible' })
  await page.locator('.brief').tap()
  await page.locator('.diagnostics section').waitFor({ state: 'detached' })
  await page.waitForFunction(id => !document.getElementById(id), ids[1])
  await page.locator('.close-btn').tap()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForFunction(id => !document.getElementById(id), ids[0])
  assert.equal(await page.locator('.diagnostics .rm-copy').count(), 0)
})

test('[A1 A3] a phone report without history fits its content and grows for the first result', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  await open()
  await page.getByRole('button', { name: '换帖测量' }).tap()
  const sheet = page.getByRole('dialog', { name: '换帖测量' })
  const toggle = sheet.getByRole('switch')
  await toggle.waitFor()
  const close = sheet.getByLabel('关闭报告')
  const checkSpace = () => sheet.evaluate(node => {
    const tip = node.querySelector('.scroll > p')
    const gap = node.getBoundingClientRect().bottom - tip.getBoundingClientRect().bottom
    return gap >= 0 && gap <= parseFloat(getComputedStyle(node).getPropertyValue('--tap'))
  })
  assert.ok(await checkSpace())
  await toggle.tap()
  await sheet.getByRole('radiogroup', { name: '采集模式' }).waitFor()
  assert.ok(await checkSpace())
  const empty = await sheet.boundingBox()
  await close.tap()
  await page.locator('#card-0 .img').tap()
  await page.getByText('等待换帖', { exact: true }).tap()
  await page.keyboard.press('ArrowDown')
  await page.waitForSelector('[data-photo].visible[alt="sky1"]')
  await page.getByText('查看报告').tap()
  await sheet.getByText('有效 1 / 1').waitFor()
  assert.ok((await sheet.boundingBox()).height > empty.height)
  await sheet.getByText('清空记录').tap()
  await sheet.getByText(/撤销清空/).tap()
  await sheet.getByText('有效 1 / 1').waitFor()
})

test('[A3 A6] lookup error retry uses the same glass action feedback and cancels on pointer exit', async t => {
  const unavailable = { data: { name: 't3_error', title: 'Offline', width: 160, height: 90,
    url: 'https://www.redgifs.com/watch/retry', thumbnail: 'https://images.example/still.svg' } }
  const { page, open } = await fixture(t, () => [unavailable, ...rows(60)])
  let requests = 0
  await page.route(url => url.pathname.endsWith('redgifs-poster.json'), r => {
    requests++
    return r.fulfill({ status: 502, body: '' })
  })
  await open()
  await page.locator('#card-0 .img').click()
  const button = page.getByRole('button', { name: '重新加载', exact: true })
  await button.waitFor()
  const alert = page.getByRole('alert').filter({ has: button })
  const centered = await alert.evaluate(el => {
    const { left, right } = el.getBoundingClientRect()
    return Math.abs(left + right - innerWidth) <= 1
  })
  assert.ok(centered)
  const previous = requests
  // Compare the same compositing layer before and after the press. On
  // Chromium its first hover can change text antialiasing by one level.
  await button.hover()
  await afterPaint(page)
  await checkButtonFeedback(page, button)
  assert.equal(requests, previous)
  assert.ok(await button.isVisible())
})

test('[A1 A3] slow and failed report imports keep a compact, dismissible phone sheet', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 390, height: 844 })
  const pending = Promise.withResolvers()
  t.after(() => pending.resolve())
  await page.route(/\/MeasurementReport-[^/]+\.js$/, async route => {
    await pending.promise
    await route.abort()
  })
  await open()
  const trigger = page.getByRole('button', { name: '换帖测量' })
  await trigger.tap()
  const report = page.getByRole('dialog', { name: '换帖测量' })
  const cancel = report.getByText('正在加载… 取消')
  await cancel.waitFor()
  const compact = () => report.evaluate(el => {
    const button = el.querySelector('button')
    const area = el.getBoundingClientRect(), target = button.getBoundingClientRect()
    return target.height >= 44 && area.bottom - target.bottom <= 44 && target.top - area.top <= 44
  })
  assert.ok(await compact())
  pending.resolve()
  const failure = report.getByText('测量报告加载失败，点此关闭')
  await failure.waitFor()
  assert.ok(await compact())
  await failure.tap()
  await report.waitFor({ state: 'detached' })
  assert.ok(await trigger.isVisible())
})

test('[A1 A3] measurement sheet uses one placement at the tablet breakpoint', async t => {
  const { page, open } = await fixture(t, undefined, true)
  await open()
  await page.getByRole('button', { name: '换帖测量' }).tap()
  const sheet = page.getByRole('dialog', { name: '换帖测量' })
  await sheet.getByRole('switch').waitFor()
  for (const width of [735, 736, 737, 735]) {
    await page.setViewportSize({ width, height: 414 })
    await afterPaint(page)
    const placement = await sheet.evaluate(node => {
      const { left, top, right, bottom } = node.getBoundingClientRect()
      const style = getComputedStyle(node)
      const centered = Math.abs(left + right - innerWidth) <= 1
      const side = Math.abs(right - innerWidth) <= 1 && top <= 1
      return { centered, side, anchored: Math.abs(bottom - innerHeight) <= 1, roundRight: parseFloat(style.borderTopRightRadius) > 0 }
    })
    assert.deepEqual(placement, { centered: width < 736, side: width >= 736, anchored: true, roundRight: width < 736 }, String(width))
  }
})

test('[A1] footprint settings require opt-in and keep visibility, retention and appearance independent', async t => {
  const { page } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 680 })
  await page.goto(homeUrl() + 'settings')
  const recording = page.getByRole('switch', { name: '记录浏览足迹' })
  const modes = page.getByRole('radiogroup', { name: '足迹标记方式' })
  const visible = modes.getByRole('radio', { name: '标记刷过' })
  const hidden = modes.getByRole('radio', { name: '不显示' })
  const days = page.getByRole('radiogroup', { name: '足迹保留时间' })
  const last = days.getByRole('radio', { name: '90 天' })
  const first = days.getByRole('radio', { name: '7 天' })
  const confirm = page.getByRole('dialog')
  assert.equal(await recording.getAttribute('aria-checked'), 'false')
  assert.equal(await modes.count(), 0)
  assert.equal(await visible.count(), 0)
  await recording.tap()
  assert.equal(await visible.getAttribute('aria-checked'), 'true')
  assert.equal(await last.getAttribute('aria-checked'), 'true')
  await hidden.press('Space')
  assert.equal(await hidden.getAttribute('aria-checked'), 'true')
  assert.equal(await recording.getAttribute('aria-checked'), 'true')
  await recording.tap()
  await page.reload()
  assert.equal(await recording.getAttribute('aria-checked'), 'false')
  assert.equal(await visible.getAttribute('aria-checked'), 'false')
  assert.equal(await hidden.getAttribute('aria-checked'), 'true')
  await recording.tap()
  assert.equal(await visible.getAttribute('aria-checked'), 'false')
  assert.equal(await hidden.getAttribute('aria-checked'), 'true')
  await last.press('Home')
  await confirm.getByRole('button', { name: '取消' }).waitFor()
  assert.equal(await last.getAttribute('aria-checked'), 'true')
  await page.keyboard.press('Escape')
  await confirm.waitFor({ state: 'detached' })
  assert.ok(await last.evaluate(el => document.activeElement === el))
  await first.tap()
  await confirm.getByRole('button', { name: '确认更改' }).tap()
  await confirm.waitFor({ state: 'detached' })
  assert.equal(await first.getAttribute('aria-checked'), 'true')
  await first.press('ArrowRight')
  await page.getByRole('radio', { name: '深色' }).tap()
  await page.getByRole('button', { name: '恢复默认' }).tap()
  await page.reload()
  assert.equal(await recording.getAttribute('aria-checked'), 'true')
  assert.equal(await visible.getAttribute('aria-checked'), 'false')
  assert.equal(await hidden.getAttribute('aria-checked'), 'true')
  await days.getByRole('radio', { name: '30 天', checked: true }).waitFor()
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
})

test('[A1 A8] footprint modes retain legacy choices and explain each marker on small screens', async t => {
  const { page, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 680 })
  await page.addInitScript(() => {
    if (localStorage.getItem('redditMatrix:footprints:show') !== null) return
    localStorage.setItem('redditMatrix:footprints:show', '1')
    localStorage.setItem('redditMatrix:footprints:recording', '1')
  })
  await page.goto(homeUrl() + 'settings')
  const modes = page.getByRole('radiogroup', { name: '足迹标记方式' })
  const seen = modes.getByRole('radio', { name: '标记刷过' })
  const unseen = modes.getByRole('radio', { name: '标记未刷过' })
  const off = modes.getByRole('radio', { name: '不显示' })
  const note = page.locator('#show-note')
  assert.equal(await seen.getAttribute('aria-checked'), 'true')
  assert.equal(await note.locator('.rm-footprint-dot').count(), 2)
  assert.equal(await note.locator('.partial').count(), 1)
  assert.equal(await note.getByRole('img', { name: '实心圆点' }).count(), 1)
  assert.equal(await note.getByRole('img', { name: '空心圆点' }).count(), 1)
  assert.match(await note.innerText(), /视频/)
  for (const [width, size] of [[320, 16], [320, 24], [390, 24]]) {
    await page.setViewportSize({ width, height: 680 })
    await page.evaluate(px => { document.documentElement.style.fontSize = px + 'px' }, size)
    await modes.evaluate(node => node.scrollIntoView({ block: 'center' }))
    assert.deepEqual(await smallTaps(page, '[aria-label="足迹标记方式"]'), [])
    assert.ok(await modes.getByRole('radio').evaluateAll(buttons => buttons.every(b =>
      b.scrollWidth <= b.clientWidth && b.getBoundingClientRect().height >= 44)))
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width)
  }
  await seen.press('ArrowRight')
  assert.ok(await unseen.evaluate(node => node === document.activeElement))
  assert.equal(await unseen.getAttribute('aria-checked'), 'true')
  assert.equal(await note.locator('.rm-footprint-dot').count(), 1)
  assert.match(await note.innerText(), /版块无足迹时不标记/)
  await unseen.press('ArrowRight')
  assert.equal(await off.getAttribute('aria-checked'), 'true')
  assert.equal(await note.locator('.rm-footprint-dot').count(), 0)
  assert.match(await note.innerText(), /续看/)
  assert.match(await note.innerText(), /仍会记录/)
  await unseen.tap()
  await page.reload()
  assert.equal(await unseen.getAttribute('aria-checked'), 'true')
  const peer = await page.context().newPage()
  await peer.goto(homeUrl() + 'settings')
  await peer.getByRole('radio', { name: '标记刷过' }).click()
  await modes.getByRole('radio', { name: '标记刷过', checked: true }).waitFor()
  await off.tap()
  await peer.getByRole('radio', { name: '不显示', checked: true }).waitFor()
  assert.equal(await page.getByRole('switch', { name: '记录浏览足迹' }).getAttribute('aria-checked'), 'true')
  assert.equal(calls.length, 0)
})

test('[A1 A8] footprint management confirms exact scope and allows cancellation before clearing', async t => {
  const { page, calls } = await fixture(t, undefined, true)
  await page.setViewportSize({ width: 320, height: 590 })
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('switch', { name: '记录浏览足迹' }).tap()
  const manage = page.getByRole('button', { name: '管理足迹' })
  const dialog = page.getByRole('dialog')
  const empty = page.getByText('还没有浏览足迹')
  const board = page.getByRole('button', { name: '清除 r/space 的足迹' })
  const all = page.getByRole('button', { name: '清除全部足迹' })
  await manage.tap()
  await empty.waitFor()
  await manage.tap()
  // Seed only this isolated fixture context, independently of the grid's visibility tests.
  await page.evaluate(() => new Promise((resolve, reject) => {
    const request = indexedDB.open('redditMatrix:footprints')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('photos', 'readwrite')
      for (const subreddit of ['space', 'northernwintermorning']) {
        tx.objectStore('photos').put({ subreddit, id: 't3_sky', at: Date.now() })
      }
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onabort = () => reject(tx.error)
    }
  }))
  await manage.tap()
  await board.press('Enter')
  await dialog.getByText(/r\/space/).waitFor()
  assert.deepEqual(await smallTaps(page, 'dialog[open]'), [])
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
  assert.ok(await board.evaluate(el => document.activeElement === el))
  await board.tap()
  // A rejected transaction keeps the exact confirmation open and permits a retry.
  await page.evaluate(() => {
    const original = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function (...args) {
      if (this.name !== 'redditMatrix:footprints') return original.apply(this, args)
      IDBDatabase.prototype.transaction = original
      throw new DOMException('Temporary failure', 'InvalidStateError')
    }
  })
  await dialog.getByRole('button', { name: '确认清除' }).tap()
  await dialog.getByRole('alert').waitFor()
  await dialog.getByText(/r\/space/).waitFor()
  await dialog.getByRole('button', { name: '确认清除' }).tap()
  await dialog.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: '清除 r/northernwintermorning 的足迹' }).waitFor()
  assert.equal(await board.count(), 0)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 320)
  await all.tap()
  await dialog.getByRole('button', { name: '取消' }).tap()
  assert.ok(await all.isVisible())
  await all.tap()
  await dialog.getByRole('button', { name: '确认清除' }).tap()
  await empty.waitFor()
  await page.reload()
  await manage.tap()
  await empty.waitFor()
  assert.equal(calls.length, 0)
})

test('[A1] footprint settings distinguish a blocked database from an empty list and retry without recording', async t => {
  const { page } = await fixture(t)
  await page.addInitScript(() => {
    localStorage.setItem('redditMatrix:footprints:recording', '0')
    localStorage.setItem('redditMatrix:footprints:show', '0')
    const open = IDBFactory.prototype.open
    IDBFactory.prototype.open = function (...args) {
      if (args[0] !== 'redditMatrix:footprints') return open.apply(this, args)
      IDBFactory.prototype.open = open
      throw new DOMException('Access blocked', 'SecurityError')
    }
  })
  await page.goto(homeUrl() + 'settings')
  await page.getByRole('button', { name: '管理足迹' }).click()
  await page.getByRole('alert').waitFor()
  const empty = page.getByText('还没有浏览足迹')
  assert.equal(await empty.count(), 0)
  await page.getByRole('button', { name: '重试' }).click()
  await empty.waitFor()
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.equal(await page.getByRole('switch', { name: '记录浏览足迹', checked: false }).count(), 1)
  assert.equal(await page.getByRole('radio', { name: '不显示', checked: true }).count(), 1)
})
