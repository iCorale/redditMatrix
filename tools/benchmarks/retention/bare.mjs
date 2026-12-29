import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fixture, homeUrl } from '../../../tests/browser/fixture.mjs'
import { serveTone } from '../../../tests/browser/tone.mjs'

test('standalone retained URL vs missing release', async (t) => {
  const { page } = await fixture(t)
  await page.route('**/probe.html', (r) =>
    r.fulfill({ contentType: 'text/html', body: '<!doctype html><body><main></main></body>' })
  )
  await page.route('**/*.mp4', serveTone)
  await page.goto(homeUrl() + 'probe.html')
  const records = await page.evaluate(async () => {
    const create = async (n) => {
      const v = document.createElement('video')
      v.muted = true
      v.playsInline = true
      document.body.append(v)
      v.src = 'https://images.example/' + n + '.mp4'
      await v.play()
      return v
    }
    const released = await create('released')
    const control = await create('leaking')
    const sample = (v) => ({
      src: v.getAttribute('src'),
      current: v.currentSrc,
      paused: v.paused,
      attached: v.isConnected,
      network: v.networkState,
      ready: v.readyState,
      buffer: v.buffered.length,
      at: v.currentTime
    })
    const release = (v) => {
      v.pause()
      v.remove()
      v.removeAttribute('src')
      v.load()
    }
    // Sample at the same fixed delay after detaching both, then after clearing both sources.
    const snapshot = () => [sample(released), sample(control)]
    const settle = () => new Promise((resolve) => void setTimeout(resolve, 500))
    const before = snapshot()
    release(released)
    control.pause()
    control.remove()
    await settle()
    const after = snapshot()
    release(control)
    await settle()
    return { before, after, both: snapshot() }
  })
  console.log('BARE_VIDEO', JSON.stringify(records))
  const busy = (v) =>
    v.src !== null ||
    !v.paused ||
    v.attached ||
    v.network !== 0 ||
    v.ready !== 0 ||
    v.buffer !== 0 ||
    v.at !== 0
  assert.ok(records.before.every(busy))
  assert.equal(busy(records.after[0]), false)
  assert.equal(busy(records.after[1]), true)
  assert.ok(!records.both.some(busy))
})
