import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, probes, reports, playback, visits
before(async () => {
  server = await createModuleServer()
  probes = await server.ssrLoadModule('/src/components/lightbox/measurement.svelte.ts')
  reports = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  playback = await server.ssrLoadModule('/src/utils/viewer/videoMetrics.ts')
  visits = await server.ssrLoadModule('/src/utils/viewer/deepVisit.ts')
})
after(() => server?.close())

function environment(t) {
  let now = 0, raf = 0
  const frames = new Map()
  const globals = {
    document: Object.assign(new EventTarget(), { hidden: false }),
    performance: { now: () => now }, innerWidth: 390, innerHeight: 844, devicePixelRatio: 3,
    requestAnimationFrame(fn) { frames.set(++raf, fn); return raf },
    cancelAnimationFrame(id) { frames.delete(id) }
  }
  for (const [name, value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { value, configurable: true })
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, name, previous)
      else delete globalThis[name]
    })
  }
  return { advance(ms) { now += ms }, frames }
}

const start = { kind: 'video', start: 'tap', warm: false }
const context = { scope: 'post', direction: 'next', from: 'image', input: 'touch', viewport: '390×844@3' }
const photo = { kind: 'image', prepared: true, visible: true }
const clip = { kind: 'direct', prepared: false, visible: false }

test('detail retention preserves the first, most recent, worst and exact total over 500 draws', t => {
  environment(t)
  for (const deep of [false, true]) {
    const recorder = probes.createViewerDiagnostics(deep)
    recorder.begin('private', 0, context, photo)
    recorder.mark('private', 'frame')
    for (let i = 1; i <= 500; i++) recorder.detail('private', {
      path: 'region', scale: 1, x: i / 500, y: 0.5, ms: i === 2 ? 999 : i, denominator: 1
    })
    const sample = recorder.snapshot()
    const cap = deep ? 64 : 16
    assert.equal(sample.details.length, cap)
    assert.equal(sample.details[0].ordinal, 1)
    assert.equal(sample.details[1].ordinal, 502 - cap)
    assert.equal(sample.details.at(-1).ordinal, 500)
    const text = reports.diagnosticsReport([sample], 'test')
    assert.match(text, /首 1 慢 999 共 500/)
    assert.match(text, /^  #500 分块/m)
    assert.doesNotMatch(text, /private|^  #2 分块/m)
    recorder.finish()
  }
})

test('visits are bounded and a cleared active snapshot cannot be rewritten by a late return', t => {
  environment(t)
  const { records } = probes
  for (let n = 0; n < 23; n++) {
    const v = visits.createVisit(start)
    records.addVisit(v.summary)
    v.interrupt()
  }
  const last = visits.createVisit(start)
  records.addVisit(last.summary)
  last.mounted(20)
  assert.equal(records.visits.length, 20)
  records.clear()
  last.closing()
  last.returned({ getBoundingClientRect: () => ({ top: 21, bottom: 100 }), contains: () => true }, true)
  records.undo()
  assert.equal(last.summary.state, 'returned')
  assert.equal(records.visits.at(-1).state, 'interrupted')
  assert.equal(records.visits.at(-1).drift, undefined)
})

test('old sound and animation callbacks cannot cross a retry or a return to the same post', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  recorder.begin('same', 0, context, clip)
  const oldSound = recorder.soundFor('same')
  const oldFrame = [...clock.frames.values()][0]
  clock.advance(100)
  recorder.mark('same', 'failed')
  assert.equal(recorder.retry('other'), false)
  assert.equal(recorder.retry('same'), true)
  const recovery = recorder.soundFor('same')
  oldSound({ type: 'ready' })
  oldFrame(150)
  assert.equal(recorder.snapshot().retry.longFrames, 0)
  assert.equal(recorder.snapshot().retry.sound, undefined)
  clock.advance(40)
  recovery({ type: 'ready' })
  recorder.mark('same', 'frame', 'presented')
  recorder.mark('same', 'frame', 'presented')
  assert.equal(recorder.snapshot().recoveries, 1)
  assert.equal(recorder.snapshot().retry.sound.ready, 40)
  const sample = recorder.snapshot()
  assert.equal(sample.outcome, 'failed')
  assert.equal(sample.frame, undefined)
  assert.equal(sample.retry.frame, 40)
  recorder.begin('other', 140, context, photo)
  recorder.begin('same', 140, context, clip)
  recovery({ type: 'jump' })
  assert.equal(recorder.snapshot().sound, undefined)
  recorder.finish()
  assert.equal(clock.frames.size, 0)
})

test('quality snapshots survive a counter reset, interrupted waits and hidden video frames', t => {
  const clock = environment(t)
  const node = Object.assign(new EventTarget(), { currentTime: 1, readyState: 4 })
  let total = 10, lost = 2, events = 0
  node.getVideoPlaybackQuality = () => ({ totalVideoFrames: total, droppedVideoFrames: lost })
  const observer = playback.observePlayback(node, () => true, () => events++)
  total = 30
  lost = 4
  node.dispatchEvent(new Event('waiting'))
  clock.advance(60)
  assert.equal(observer.snapshot().stallMs, 60)
  assert.equal(observer.snapshot().presented, 20)
  assert.equal(observer.snapshot().presented, 20)
  total = lost = 0
  assert.equal(observer.snapshot().qualityReset, true)
  total = 50
  lost = 5
  observer.visibility(true)
  clock.advance(500)
  total += 200
  observer.visibility(false)
  total += 20
  const final = observer.stop()
  assert.equal(final.qualityReset, true)
  assert.equal(final.presented, 90)
  assert.equal(final.dropped, 7)
  assert.equal(final.stalls, 1)
  assert.equal(final.stallMs, 60)
  const count = events
  node.dispatchEvent(new Event('waiting'))
  assert.equal(events, count)
})

test('a failed optional media probe cannot break a switch or invent a zero buffer', t => {
  environment(t)
  const node = new EventTarget()
  Object.defineProperty(node, 'buffered', { get() { throw Error('unavailable') } })
  node.getVideoPlaybackQuality = () => { throw Error('unavailable') }
  const recorder = probes.createViewerDiagnostics()
  recorder.begin('clip', 0, context, { ...clip, node })
  recorder.mark('clip', 'frame', 'presented')
  recorder.watch('clip', node)
  assert.equal(recorder.snapshot().ahead, undefined)
  assert.equal(recorder.snapshot().presented, undefined)
  recorder.finish()
})

test('deep rate diagnostics preserve the triggering rates and ignore loops, seeks and later unrelated frames', t => {
  const clock = environment(t)
  const v = visits.createVisit(start)
  v.mounted()
  const node = { playbackRate: 1, loop: true, duration: 10 }
  v.frame(node, 5)
  node.playbackRate = 2
  v.frame(node, 5.2)
  v.frame(node, 5.1)
  assert.deepEqual(v.summary.backstep, { ms: 100, from: 5.2, to: 5.1, fromRate: 1, toRate: 2 })
  v.frame(node, 9.9)
  v.frame(node, 0.1)
  v.frame(node, 7)
  node.seeking = true
  v.frame(node, 1)
  node.seeking = false
  v.frame(node, 4)
  node.playbackRate = 1
  v.frame(node, 4.2)
  clock.advance(1100)
  v.frame(node, 1)
  assert.equal(v.summary.rates, 2)
  assert.equal(v.summary.backstep.ms, 100)
  v.interrupt()
  document.hidden = true
  document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(v.summary.background, undefined)
})

test('foreground percentiles use nearest ranks, retain zero, and have independent denominators', () => {
  const group = Array.from({ length: 20 }, (_, frame) => ({ ...clip, frame, context }))
  group.push({ ...clip, frame: 104, frameSource: 'data', content: 30 },
    { ...clip, background: true, frame: 140, content: 110 },
    { ...clip, outcome: 'failed', content: 0, retries: 1, retry: { ...clip, frame: 10 } },
    { ...clip, ended: true, content: 7 },
    { ...clip, frame: 999, context: { ...context, scope: 'gallery' } })
  const stats = reports.groupStats(group)
  assert.equal(stats.length, 2)
  const first = stats[0]
  assert.equal(first.times.length, 20)
  assert.equal(first.content, 3)
  assert.deepEqual([first.median, first.p90, first.p95, first.max], [9, 17, 18, 19])
  assert.match(first.outcomes, /数据就绪回退 1/)
  assert.equal(stats[1].max, 999)
  const text = reports.diagnosticsReport(group, 'test')
  assert.match(text, /有效 20\/24/)
  assert.match(text, /见 3\/24 有值/)
  assert.match(text, /帧 9\/17/)
})

test('the next synchronous handover does not extend an open buffering episode', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  const node = new EventTarget()
  recorder.begin('old', 0, context, clip)
  recorder.mark('old', 'frame', 'presented')
  recorder.mark('old', 'revealed')
  recorder.watch('old', node)
  clock.advance(40)
  node.dispatchEvent(new Event('waiting'))
  clock.advance(240)
  recorder.begin('new', 80, context, photo)
  assert.equal(probes.records.snapshot().at(-1).stallMs, 40)
  assert.equal(recorder.snapshot().handoff, 200)
  recorder.finish()
})

test('old animation frames never restart after a new motion or after closing', t => {
  const clock = environment(t)
  const v = visits.createVisit(start)
  v.mounted(20)
  v.drag()
  v.animate()
  const [drag, step] = [...clock.frames.values()]
  v.animate()
  step(450)
  assert.equal(v.summary.gap, undefined)
  v.closing()
  assert.equal(clock.frames.size, 0)
  clock.advance(500)
  drag(500)
  step(500)
  assert.equal(v.summary.dragMs, undefined)
  assert.equal(v.summary.gap, undefined)
  assert.equal(clock.frames.size, 0)
  v.interrupt()
})

test('deep initial failure and unsupported frame signals do not look like successful timed frames', t => {
  const clock = environment(t)
  const v = visits.createVisit(start)
  v.mounted()
  clock.advance(50)
  v.firstFrame(true, false)
  clock.advance(1000)
  v.firstFrame(false, true)
  assert.equal(v.summary.firstMs, undefined)
  assert.match(reports.describeVisit(v.summary).join(' '), /首项失败 50 ms/)
  v.interrupt()
})

test('waiting, failure, retry and interruption stop at their own event boundaries', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  recorder.begin('bad', 0, context, clip)
  const late = [...clock.frames.values()][0]
  clock.advance(45)
  const pending = recorder.snapshot()
  recorder.mark('bad', 'failed')
  clock.advance(700)
  late(745)
  assert.equal(recorder.snapshot().longFrames, 0)
  assert.equal(pending.loadingMs, 45)
  assert.equal(recorder.snapshot().loadingMs, 45)
  recorder.retry('bad')
  clock.advance(200)
  recorder.begin('other', 845, context, photo)
  const record = probes.records.snapshot().at(-1)
  assert.equal(record.loadingMs, 45)
  assert.equal(record.retry.loadingMs, 100)
  const report = reports.diagnosticsReport([record], 'test')
  assert.match(report, /等待 45 ms/)
  assert.match(report, /等待 100 ms.*重试中断/)
  recorder.finish()
})

test('backgrounding preserves the completed handover and any cover already seen in front', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  for (const phase of ['initially hidden', 'before cover', 'after cover', 'after frame']) {
    document.hidden = phase === 'initially hidden'
    recorder.begin('clip', performance.now() - 10, context, { ...clip, visible: phase === 'after cover' })
    clock.advance(30)
    if (phase === 'after frame') recorder.mark('clip', 'frame', 'presented')
    document.hidden = true
    recorder.visibility(true)
    clock.advance(5000)
    document.hidden = false
    recorder.visibility(false)
    recorder.mark('clip', 'content')
    recorder.visibility(true)
    recorder.visibility(false)
    recorder.mark('clip', 'frame', 'presented')
    recorder.mark('clip', 'revealed')
    const [stats] = reports.groupStats([recorder.snapshot()])
    assert.equal(stats.handoffs, phase === 'initially hidden' ? 0 : 1, phase)
    assert.equal(stats.content, ['after cover', 'after frame'].includes(phase) ? 1 : 0, phase)
    assert.equal(stats.times.length, phase === 'after frame' ? 1 : 0, phase)
    assert.equal(stats.revealed, 0, phase)
  }
  recorder.finish()
})

test('data readiness by itself cannot count as visible content', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  for (const visible of [false, true]) {
    recorder.begin('clip', performance.now(), context, { ...clip, visible })
    clock.advance(110)
    recorder.mark('clip', 'frame', 'data')
    const sample = recorder.snapshot()
    assert.equal(sample.content, visible ? 0 : undefined)
    const [group] = reports.groupStats([sample])
    assert.equal(group.content, visible ? 1 : 0)
    assert.equal(group.times.length, 0)
  }
  recorder.finish()
})

test('a short clip can rewind during a speed change without crossing its loop boundary', t => {
  environment(t)
  const v = visits.createVisit(start)
  v.mounted()
  const node = { playbackRate: 1, loop: true, duration: 0.75 }
  v.frame(node, 0.33)
  node.playbackRate = 2
  v.rate(node)
  v.frame(node, 0.41)
  v.frame(node, 0.3)
  assert.equal(v.summary.backstep?.ms, 110)
  v.frame(node, 0.74)
  v.frame(node, 0.01)
  assert.equal(v.summary.backstep.ms, 110)
  assert.equal(v.summary.rates, 1)
  v.interrupt()
})

test('a late poster behind the data-ready player is not the first visible content', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  for (const hide of [false, true]) {
    recorder.begin('slow', performance.now(), context, { ...clip, cover: true })
    clock.advance(110)
    recorder.mark('slow', 'frame', 'data')
    if (hide) {
      recorder.visibility(true)
      clock.advance(4000)
      recorder.visibility(false)
    }
    clock.advance(5)
    recorder.mark('slow', 'content')
    recorder.mark('slow', 'revealed')
    const sample = recorder.snapshot()
    assert.equal(sample.content, undefined)
    const [stats] = reports.groupStats([sample])
    assert.equal(stats.content, 0)
    assert.equal(stats.revealed, hide ? 0 : 1)
  }
  recorder.finish()
})

test('long animation frames and dropped video frames stay visible together in a switch', async () => {
  const { attention } = await server.ssrLoadModule('/src/utils/viewer/diagnostics.ts')
  const issues = attention({ ...clip, longFrames: 2, dropped: 4, presented: 80 })
  assert.match(issues, /长帧/)
  assert.match(issues, /丢帧/)
  assert.equal(attention({ ...clip, dropped: 4 }), '丢帧')
})

test('a foreground long frame survives hiding while the hidden gap and late callback are excluded', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  recorder.begin('photo', 0, context, photo)
  const [id, first] = [...clock.frames][0]
  clock.frames.delete(id)
  clock.advance(67)
  first(performance.now())
  const late = [...clock.frames.values()][0]
  assert.equal(recorder.snapshot().longFrames, 1)
  recorder.visibility(true)
  assert.equal(clock.frames.size, 0)
  clock.advance(130)
  recorder.visibility(false)
  late(performance.now())
  recorder.mark('photo', 'frame')
  assert.equal(recorder.snapshot().longFrames, 1)
  assert.equal(recorder.snapshot().worstFrame, 67)
  assert.equal(reports.groupStats([recorder.snapshot()])[0].times.length, 0)
  assert.equal(clock.frames.size, 0)
  recorder.finish()
})
