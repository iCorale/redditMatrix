import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { origin as siteOrigin } from '../../../tests/browser/fixture.mjs'
import { profile, rate, soundFixture } from './fixture.mjs'

if (process.env.MATRIX_BROWSER !== 'webkit') {
  throw new Error('首开和原生顺序对照仅支持 WebKit，请设置 MATRIX_BROWSER=webkit。')
}
const bare = process.env.VERSION === 'bare'

test('WebKit fresh process, cold open, ' + profile + ' ' + process.env.VERSION, async t => {
  const { page, open, calls, origin, stats, beats, observed } = await soundFixture(t, { startup: true })
  if (bare) {
    // Same local front end and media host, with no app or prefetch.
    const home = siteOrigin + '/first-only-control.html'
    await page.route(home, r =>
      r.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><div id="card-0"><button class="img">Play</button></div><div class="player"></div>'
      })
    )
    await page.goto(home)
    await page.evaluate(origin => {
      document.querySelector('button').onclick = () => {
        const v = document.createElement('video')
        v.preload = 'auto'
        v.loop = true
        v.playsInline = true
        v.width = 390
        document.querySelector('.player').append(v)
        v.defaultPlaybackRate = 1.001
        v.src = origin + '/1.mp4'
        v.playbackRate = 1.001
        const observe = () => {
          if (!window.logs[0].advance) v.requestVideoFrameCallback(observe)
        }
        observe()
        v.play()
      }
    }, origin)
  } else await open()
  await page.locator('#card-0 .img').tap()
  const result = async () => {
    const r = await page.evaluate(() => {
      window.timing.done = true
      return { timing: window.timing, snapshot: window.capture() }
    })
    const click = r.timing.click
    r.observed = observed.map(([ms, ...rest]) => [ms - click, ...rest])
    r.media = stats
      .filter(x => x.file === '/1.mp4')
      .map(obj =>
        Object.fromEntries(
          Object.entries(obj).map(([k, x]) => [
            k,
            typeof x === 'number' && k !== 'bytes' ? x - click : x
          ])
        )
      )
    r.beats = beats.filter(([at]) => at >= click).map(([at, gap]) => [at - click, gap])
    console.log('STARTUP ' + JSON.stringify({ version: process.env.VERSION, profile, ...r }))
    return r
  }
  try {
    await page.waitForFunction(() => window.logs[0]?.advance !== undefined, null, { timeout: 15000 })
    if (!bare) {
      await page.getByLabel('播放速度').selectOption({ label: String(rate) + '×' })
      await page.waitForFunction(
        () => document.querySelector('.player video')?.playbackRate === 1.5,
        null,
        { timeout: 4000 }
      )
    }
    await delay(260)
  } catch (error) {
    await result()
    throw error
  }
  const { snapshot } = await result()
  assert.ok(
    snapshot.current.running && snapshot.current.advance !== undefined && snapshot.peakPlaying === 1
  )
  assert.equal(snapshot.current.errors, 0)
  if (!bare) {
    assert.equal(snapshot.current.speed, rate)
    assert.equal(calls.length, 1)
    await page.goBack()
    await page.waitForSelector('.overlay', { state: 'detached' })
  } else
    await page.evaluate(() => {
      const v = document.querySelector('video')
      v.pause()
      v.removeAttribute('src')
      v.load()
      v.remove()
    })
  assert.equal((await page.evaluate(() => window.capture())).active, 0)
})
