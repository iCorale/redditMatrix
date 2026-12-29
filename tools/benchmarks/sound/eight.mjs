import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { afterPaint } from '../../../tests/browser/fixture.mjs'
import { profile, rate, soundFixture } from './fixture.mjs'

const engine = process.env.MATRIX_BROWSER || 'chrome'
const count = 8,
  dwell = 4000

test('eight distinct posts, audible intent, ' + profile + ' ' + rate + 'x', async t => {
  const { page, open, calls, jobs, stats, pending } = await soundFixture(t)
  await open()
  await page.locator('#card-0 .img').tap()
  try {
    await page.waitForFunction(() => window.logs[0]?.advance !== undefined)
  } catch (error) {
    // Preserve the 5 second limit and collect the state if a first start stalls.
    console.log(
      'AT_TIMEOUT ' +
        JSON.stringify({
          stats,
          ...(await page.evaluate(() => ({
            snapshot: window.capture(),
            events: window.events,
            visibility: document.visibilityState
          })))
        })
    )
    await delay(450)
    console.log('AFTER_TIMEOUT ' + JSON.stringify(await page.evaluate(() => window.capture())))
    throw error
  }
  if (rate !== 1) await page.getByLabel('播放速度').selectOption({ label: String(rate) + '×' })
  const panel = page.locator('.overlay')
  const point = y => [{ clientX: 180, clientY: y, identifier: 0 }]
  for (let id = 1; id <= count; id++) {
    const start = await page.evaluate(() => window.capture())
    if (start.current?.id !== id) throw Error('missing selection ' + JSON.stringify(start))
    await delay(Math.max(0, dwell - (start.now - start.at)))
    const { current, active } = await page.evaluate(() => window.capture())
    console.log('CLIP ' + JSON.stringify({ current, active }))
    assert.equal(current.current, id)
    assert.equal(current.playing, 1)
    assert.equal(current.running, true)
    assert.equal(current.errors, 0)
    assert.equal(current.status, undefined)
    assert.ok(current.advance !== undefined)
    if (Math.abs(current.speed - rate) >= 0.002) {
      // Record any delayed application without changing this point-in-time assertion.
      await delay(300)
      console.log(
        'LATECHECK ' +
          JSON.stringify(
            await page.evaluate(() => ({ snapshot: window.capture(), events: window.events }))
          )
      )
    }
    assert.ok(Math.abs(current.speed - rate) < 0.002)
    assert.ok(current.seconds > 0.2)
    assert.equal(current.rewinds, 0)
    if (id === count) break
    await page.evaluate(id => {
      window.pending = id
    }, id + 1)
    await panel.dispatchEvent('touchstart', { touches: point(560) })
    await panel.dispatchEvent('touchmove', { touches: point(180) })
    await panel.dispatchEvent('touchend', { changedTouches: point(180) })
    await page.waitForFunction(id => window.logs[id - 1]?.advance !== undefined, id + 1, {
      timeout: 8000
    })
  }
  const clipsLog = await page.evaluate(() => window.logs)
  await page.goBack()
  await page.waitForSelector('.overlay', { state: 'detached' })
  await page.waitForSelector('#card-7 .img:focus')
  await afterPaint(page)
  const closed = await page.evaluate(() => window.capture())
  for (let i = 0; i < 100 && (jobs.size || pending.size); i++) await delay(20)
  assert.equal(calls.length, 1)
  assert.equal(closed.active, 0)
  assert.equal(closed.playing, 0)
  console.log('EVENTS ' + JSON.stringify(await page.evaluate(() => window.events)))
  assert.equal(pending.size, 0)
  assert.equal(jobs.size, 0)
  assert.equal(closed.peakPlaying, 1)
  const changes = clipsLog.slice(1)
  console.log(
    'SWEEPOUT ' +
      JSON.stringify({
        engine,
        profile,
        rate,
        count,
        dwell,
        warm: changes.filter(x => x.warm).length,
        origin: changes.filter(x => x.active === x.pred).length,
        frames: changes.map(x => x.frame),
        progress: changes.map(x => x.advance),
        spins: changes.map(x => x.spins),
        interrupted: clipsLog.filter(x => x.waits).length,
        requests: stats.length,
        bytes: stats.reduce((total, x) => total + x.bytes, 0),
        assignments: closed.assigned,
        alive: closed.active,
        playing: closed.playing,
        jobs: jobs.size,
        pending: pending.size,
        peak: closed.peak,
        peakPlaying: closed.peakPlaying,
        fullFetches: stats.filter(x => !x.range).length,
        mutedWithoutWorklet: clipsLog.filter(x => x.muted && x.enabled !== false).length,
        unmuted: clipsLog.filter(x => !x.muted).length
      })
  )
})
