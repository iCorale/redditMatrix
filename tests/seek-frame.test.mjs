import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import { isResumeFrame, watchSeekFrame } from '../src/utils/seekFrame.ts'

class Video extends EventTarget {
  seeking = true
  paused = false
  HAVE_CURRENT_DATA = 2
  readyState = 2
  requestVideoFrameCallback(callback) { this.frame = callback; return 1 }
  cancelVideoFrameCallback() { this.frame = undefined }
  present(mediaTime, presentationTime) {
    const callback = this.frame
    this.frame = undefined
    callback(0, { mediaTime, presentationTime })
  }
}

test('a resumed element rejects queued frame zero on either side of seeked', () => {
  const video = new Video()
  video.currentTime = 5.24
  assert.equal(isResumeFrame(video, 5.24, 0), false)
  video.paused = true
  assert.equal(isResumeFrame(video, 5.24, 5.208), true)
  video.seeking = false
  assert.equal(isResumeFrame(video, 5.24, 0), false)
  assert.equal(isResumeFrame(video, 5.24, 5), true)
  video.paused = false
  video.currentTime = 0.02
  assert.equal(isResumeFrame(video, 5.24, 0), true)
  assert.equal(isResumeFrame(video, 0.02, 0), true)
})

test('a completed seek holds the target until a new frame is presented', async () => {
  const video = new Video(), events = []
  watchSeekFrame(video, 8, () => events.push('waiting'), () => events.push('ready'))
  video.seeking = false
  video.dispatchEvent(new Event('seeked'))
  video.present(2, 0)
  assert.deepEqual(events, [])
  await wait(320)
  assert.deepEqual(events, ['waiting'])
  video.present(8, performance.now())
  assert.deepEqual(events, ['waiting', 'ready'])
  assert.equal(video.frame, undefined)
})

test('replacing a seek ignores late events and the previous waiting timer', async () => {
  const video = new Video(), events = []
  const cancel = watchSeekFrame(video, 5, () => events.push('old waiting'), () => events.push('old ready'))
  const oldFrame = video.frame
  cancel()
  watchSeekFrame(video, 12, () => events.push('waiting'), () => events.push('ready'))
  oldFrame(0, { mediaTime: 5, presentationTime: performance.now() })
  video.seeking = false
  video.present(12, performance.now())
  await wait(320)
  assert.deepEqual(events, ['ready'])
})

test('the seeked handler accounts for a running clock during a main-thread delay, but rejects a missed target', t => {
  paints(t)
  let now = 100
  t.mock.method(performance, 'now', () => now)
  for (const [paused, speed, clock, reached] of [
    [false, 1, 5.14, true], [false, 2, 5.28, true],
    [false, 1, 5.8, false], [false, 1, 4.5, false], [true, 2, 5.28, false]
  ]) {
    const video = new Video()
    video.currentTime = 5
    video.playbackRate = speed
    video.paused = paused
    const results = []
    watchSeekFrame(video, 5, assert.fail, landed => results.push(landed))
    now += 140
    video.currentTime = clock
    video.seeking = false
    video.dispatchEvent(new Event('seeked'))
    video.present(clock, now)
    assert.deepEqual(results, [reached], JSON.stringify({ paused, speed, clock }))
  }
})

test('queued seeked honours the preceding rate, pause and a witnessed loop, without accepting a missed target', t => {
  const paint = paints(t)
  let now = 100
  t.mock.method(performance, 'now', () => now)
  for (const [scenario, reached] of [
    ['loop', true], ['slow', true], ['pause', true], ['non-loop', false],
    ['stale-frame', false], ['too-early', false], ['already-paused', false], ['miss', false]
  ]) {
    const video = new Video()
    video.duration = 14
    video.loop = scenario !== 'non-loop'
    const tail = ['loop', 'non-loop', 'stale-frame', 'too-early'].includes(scenario)
    const target = tail ? 13.9 : 1.1
    video.currentTime = target
    video.playbackRate = scenario === 'slow' ? 2 : 1
    video.paused = scenario === 'already-paused'
    const results = []
    watchSeekFrame(video, target, assert.fail, landed => results.push(landed), { from: 0.17 })
    now += scenario === 'too-early' ? 10 : 250
    video.present(tail ? 13.958 : 1.3, scenario === 'stale-frame' ? now - 300 : now - 5)
    if (scenario === 'slow') {
      video.playbackRate = 0.5
      video.dispatchEvent(new Event('ratechange'))
    }
    if (scenario === 'pause') video.paused = true
    video.seeking = false
    video.currentTime = tail ? 0.02 : scenario === 'miss' ? 4 : scenario === 'slow' ? 1.48 : 1.3
    if (video.paused) video.dispatchEvent(new Event('pause'))
    video.dispatchEvent(new Event('seeked'))
    if (!video.paused && video.frame) video.present(video.currentTime, now + 20)
    paint()
    paint()
    assert.deepEqual(results, [reached], scenario)
  }
})

function pausedClock() {
  const video = new Video(), events = []
  let selected = true
  Object.assign(video, {
    currentTime: 5.25, paused: true, readyState: 4, isConnected: true, ownerDocument: new EventTarget(),
    videoTracks: [{
      get selected() { return selected },
      set selected(value) { selected = value; events.push(value) }
    }]
  })
  return { video, events, watch: (from = 0.25) => watchSeekFrame(video, 5.25, () => events.push('slow'), () => events.push('done'),
    { from, available: () => !video.gap }) }
}

function paints(t) {
  const queue = new Set()
  globalThis.requestAnimationFrame = fn => { queue.add(fn); return fn }
  globalThis.cancelAnimationFrame = fn => queue.delete(fn)
  t.after(() => {
    delete globalThis.requestAnimationFrame
    delete globalThis.cancelAnimationFrame
  })
  return () => {
    for (const fn of [...queue]) {
      queue.delete(fn)
      fn()
    }
  }
}

for (const first of [true, false]) test('a clock-only seeked cannot release a cached paused seek before presentation, early=' + first, t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const paint = paints(t)
  const { video, events, watch } = pausedClock()
  watch()
  if (!first) {
    t.mock.timers.tick(300)
    t.mock.timers.tick(600)
    assert.deepEqual(events, ['slow', false, true])
  }
  video.seeking = false
  video.dispatchEvent(new Event('seeked'))
  video.present(0.25, 0)
  video.present(0.25, performance.now())
  paint()
  paint()
  assert.ok(!events.includes('done'))
  if (first) t.mock.timers.tick(300)
  t.mock.timers.tick(600)
  assert.deepEqual(events, first ? ['slow', false, true] : ['slow', false, true, false, true])
  video.present(5.25, performance.now())
  t.mock.timers.tick(3000)
  assert.equal(events.at(-1), 'done')
})

test('a long jump to a sparse frame ends promptly without accepting an old, overlapping or future frame', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  paints(t)
  for (const from of [0.25, 5.08, 11]) {
    const { video, events, watch } = pausedClock()
    watch(from)
    video.seeking = false
    video.dispatchEvent(new Event('seeked'))
    video.present(0, performance.now())
    video.present(4.25, performance.now())
    video.present(5.5, performance.now())
    assert.deepEqual(events, [])
    video.present(5, performance.now())
    if (from === 5.08) {
      assert.deepEqual(events, [])
      video.present(5.24, performance.now())
    }
    t.mock.timers.tick(3000)
    assert.deepEqual(events, ['done'])
  }
})

test('a paused seek with no additional frame gets its paint fallback after bounded recovery', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const paint = paints(t)
  const { video, events, watch } = pausedClock()
  watch()
  video.seeking = false
  video.dispatchEvent(new Event('seeked'))
  for (const ms of [300, 600, 600]) t.mock.timers.tick(ms)
  paint()
  assert.deepEqual(events, ['slow', false, true])
  paint()
  assert.deepEqual(events, ['slow', false, true, 'done'])
})

test('a stalled paused seek refreshes one selected video track once and still waits for the decoder', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { video, events, watch } = pausedClock()
  watch()
  t.mock.timers.tick(300)
  assert.deepEqual(events, ['slow'])
  video.present(0.25, performance.now())
  t.mock.timers.tick(599)
  assert.deepEqual(events, ['slow'])
  t.mock.timers.tick(1)
  t.mock.timers.tick(5000)
  assert.deepEqual(events, ['slow', false, true])
  assert.equal(video.currentTime, 5.25)
  assert.ok(video.paused && video.seeking)
  video.seeking = false
  video.present(5.25, performance.now())
  assert.deepEqual(events, ['slow', false, true, 'done'])
})

test('a delayed track refresh cannot overtake a frame, a change of source, visibility, selection or data', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  for (const change of [
    v => v.present(5.25, performance.now()),
    v => v.ownerDocument.dispatchEvent(new Event('visibilitychange')),
    v => v.dispatchEvent(new Event('play')),
    v => { v.videoTracks[0] = { selected: true } },
    v => { v.videoTracks.push({ selected: false }) },
    v => { v.gap = true }, v => { v.readyState = 2 }, v => { v.currentTime = 4 },
    v => { v.isConnected = false }, v => { v.error = {} }, v => { v.seeking = false },
    v => { v.paused = false }, (_v, cancel) => cancel()
  ]) {
    const { video, events, watch } = pausedClock()
    const cancel = watch()
    t.mock.timers.tick(300)
    change(video, cancel)
    t.mock.timers.tick(1000)
    assert.deepEqual(events, ['slow'], String(change))
    cancel()
  }
  const { video, events, watch } = pausedClock()
  video.gap = true
  const cancel = watch()
  t.mock.timers.tick(300)
  video.gap = false
  t.mock.timers.tick(1000)
  assert.deepEqual(events, ['slow'])
  cancel()
})
