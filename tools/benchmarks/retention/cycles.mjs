import assert from 'node:assert/strict'
import { test } from 'node:test'
import { afterPaint, fixture, rows } from '../../../tests/browser/fixture.mjs'
import { serveTone } from '../../../tests/browser/tone.mjs'

const visitsPerMode = Number(process.env.VISITS || 22)
assert.ok(Number.isSafeInteger(visitsPerMode) && visitsPerMode > 0, 'VISITS must be a positive integer')

const list = Array.from({ length: 5 }, (_, i) => ({
  data: {
    name: 't3_cycle' + i,
    title: 'Cycle ' + i,
    url: 'https://images.example/release-' + i + '.mp4',
    width: 160,
    height: 90,
    thumbnail: 'https://images.example/still.svg'
  }
}))

// Keep only weak references. A collected JS wrapper tells us nothing about native decoder memory.
function observe() {
  localStorage.setItem('redditMatrix:sound', '1')
  const refs = { videos: [], ctx: [], nodes: [] }
  const create = document.createElement
  document.createElement = function (...args) {
    const el = create.apply(this, args)
    if (el instanceof HTMLVideoElement) refs.videos.push(new WeakRef(el))
    return el
  }
  const closed = new Set()
  window.AudioContext = class extends AudioContext {
    constructor(...args) {
      super(...args)
      const num = refs.ctx.push(new WeakRef(this))
      this.addEventListener('statechange', function () {
        if (this.state === 'closed') closed.add(num)
      })
    }
  }
  window.AudioWorkletNode = class extends AudioWorkletNode {
    constructor(...args) {
      super(...args)
      refs.nodes.push(new WeakRef(this))
    }
  }
  window.held = () => {
    const state = { closed: closed.size, staleAddress: 0, stray: 0, active: 0, playing: 0, attached: 0 }
    for (const [kind, items] of Object.entries(refs)) {
      const live = items.map((ref) => ref.deref()).filter(Boolean)
      state[kind] = [items.length, live.length]
      if (kind !== 'videos') continue
      for (const v of live) {
        if (v.hasAttribute('src')) state.stray++
        // A fully released bare element can retain currentSrc. Count it separately.
        if (v.currentSrc) state.staleAddress++
        if (
          v.src ||
          v.networkState !== 0 ||
          v.readyState !== 0 ||
          v.currentTime !== 0 ||
          v.buffered.length !== 0
        ) {
          state.active++
        }
        if (!v.paused) state.playing++
        if (v.isConnected) state.attached++
      }
    }
    return state
  }
}

for (const mode of ['off', 'deep']) {
  test('one tab, repeated closure with ' + mode + ' measurement', async (t) => {
    const { page, open, calls } = await fixture(t, () => [...list, ...rows(48)], true)
    const webkit = process.env.MATRIX_BROWSER === 'webkit'
    await page.setViewportSize({ width: 390, height: 844 })
    await page.addInitScript(observe)
    await page.route('**/release-*.mp4', serveTone)
    const chunks = new Set()
    page.on('request', (r) => {
      if (r.resourceType() === 'script') chunks.add(new URL(r.url()).pathname.split('/').pop())
    })
    await open()
    const report = page.getByRole('button', { name: '换帖测量' })
    if (mode === 'deep') {
      await report.tap()
      await page.getByRole('switch').tap()
      await page.getByRole('radio', { name: '深度诊断' }).tap()
      await page.getByRole('button', { name: '关闭报告' }).tap()
    }
    async function sampleAfterGC(tag) {
      let gc = true
      try {
        for (let j = 0; j < 3; j++) {
          await page.requestGC()
          await afterPaint(page)
        }
      } catch (error) {
        if (!/not supported|not implemented/i.test(error.message)) throw error
        gc = false
      }
      const state = await page.evaluate(() => window.held())
      console.log('LIFETIME ' + JSON.stringify({ mode, tag, gc, ...state }))
    }

    for (let i = 1; i <= visitsPerMode; i++) {
      await page.locator('#card-0 .img').tap()
      for (const k of [0, 1, 2]) {
        if (k) await page.keyboard.press('ArrowDown')
        await page.waitForFunction((k) => {
          const v = document.querySelector('.player video')
          return (
            v?.src.endsWith('/release-' + k + '.mp4') &&
            !v.paused &&
            v.currentTime > 0.08 &&
            v.readyState >= 2
          )
        }, k)
        if (k === 0) {
          await page.getByLabel('播放速度').selectOption({ label: '1.5×' })
          await page.waitForFunction(() => document.querySelector('.player video')?.playbackRate === 1.5)
        }
      }
      await page.goBack()
      await page.waitForSelector('.overlay', { state: 'detached' })
      await page.waitForSelector('#card-2 .img:focus')
      await page
        .waitForFunction(() => {
          const h = window.held()
          return h.active === 0 && h.closed === h.ctx[0]
        })
        .catch(async (e) => {
          console.log('LATER', i, JSON.stringify(await page.evaluate(() => window.held())))
          throw e
        })
      await afterPaint(page)
      const s = await page.evaluate(() => window.held())
      console.log('AT_RETURN ' + JSON.stringify({ mode, i, ...s }))
      assert.ok(s.videos[0] >= 3 * i)
      assert.deepEqual([s.stray, s.active, s.playing, s.attached], [0, 0, 0, 0])
      assert.equal(s.ctx[0], webkit ? i : 0)
      assert.equal(s.closed, s.ctx[0])
      if (i === 1 || i % 5 === 0 || i === visitsPerMode) await sampleAfterGC(i)
    }
    assert.equal(calls.length, 1)
    if (mode === 'off') {
      assert.ok(
        ![...chunks].some((n) =>
          /diagnosticTools|measurement\.svelte|CopyReport|MeasurementReport/.test(n)
        )
      )
    } else {
      await report.tap()
      const dialog = page.getByRole('dialog', { name: '换帖测量' })
      // Short runs have no expansion button to wait on. Read counts only once the report is visible.
      const recent = dialog.getByText('最近记录', { exact: true })
      await recent.waitFor()
      if (visitsPerMode > 2) {
        await dialog.getByRole('button', { name: /查看更早/ }).tap()
        await dialog.getByRole('button', { name: '收起更早访问' }).waitFor()
      }
      const visits = await dialog.locator('.visits details').allTextContents()
      const records = await dialog.locator('details:not(.visits details)').count()
      console.log('WINDOW ' + JSON.stringify({ N: visitsPerMode, visits: visits.length, records }))
      assert.equal(visits.length, Math.min(visitsPerMode, 20))
      assert.equal(records, Math.min(2 * visitsPerMode, 40))
      for (const visit of visits) {
        const [, created, used, , unused] = visit.match(
          /预热视频 (\d+)，接管 (\d+)，已备 (\d+)，未用释放 (\d+)/
        )
        assert.equal(+created, +used + +unused)
        const [, out, into] = visit.match(/视频 (\d+)\/(\d+)/)
        assert.equal(out, into)
        assert.match(visit, /在途 0/)
        assert.match(visit, /在场 0/)
      }
      await dialog.getByText('清空记录').tap()
      await dialog.getByText(/撤销清空/).tap()
      await recent.waitFor()
      assert.equal(await dialog.locator('details:not(.visits details)').count(), records)
      await dialog.getByRole('button', { name: '关闭报告' }).tap()
    }
    await sampleAfterGC('final')
  })
}
