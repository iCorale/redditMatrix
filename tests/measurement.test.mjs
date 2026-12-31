import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, probes, reports, playback, visits, progress
before(async () => {
  server = await createModuleServer()
  probes = await server.ssrLoadModule('/src/components/lightbox/measurement.svelte.ts')
  reports = await server.ssrLoadModule('/src/utils/viewer/report.ts')
  playback = await server.ssrLoadModule('/src/utils/viewer/videoMetrics.ts')
  progress = await server.ssrLoadModule('/src/utils/viewer/playback.ts')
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

test('only the live attempt consults its transfer when copying or leaving', t => {
  const clock = environment(t)
  const recorder = probes.createViewerDiagnostics()
  let download = 21
  const reads = []
  recorder.begin('same', 0, context, { ...photo, visible: false, readStages(retryAt) {
    reads.push(retryAt)
    return { download }
  } })
  clock.advance(100)
  const early = recorder.snapshot()
  assert.equal(early.content, undefined)
  assert.equal(early.download, 21)
  recorder.mark('same', 'failed')
  download = 42
  recorder.retry('same')
  clock.advance(50)
  const during = recorder.snapshot()
  assert.equal(during.download, 21)
  assert.equal(during.retry.download, 42)
  recorder.begin('same', 150, context, photo)
  download = 81
  assert.equal(recorder.snapshot().download, undefined)
  const saved = probes.records.snapshot().at(-1)
  assert.equal(saved.download, 21)
  assert.equal(saved.retry.download, 42)
  assert.equal(saved.retry.loadingMs, 50)
  assert.ok(!('readStages' in saved) && !('readStages' in early))
  assert.deepEqual(reads, [undefined, undefined, 100, 100])
  recorder.finish()
})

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
  const controller = new AbortController()
  t.after(() => controller.abort())
  const observer = playback.observePlayback(node, progress.observeMedia(node, controller.signal), () => events++)
  observer.present()
  observer.reveal()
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
  const ahead = progress.bufferAt(node)?.media
  assert.equal(ahead, undefined)
  recorder.begin('clip', 0, context, { ...clip, ahead })
  const p = surface(recorder, 'preload', {}, node)
  p.meter.present('presented')
  assert.equal(recorder.snapshot().ahead, undefined)
  assert.equal(recorder.snapshot().presented, undefined)
  p.detach()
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
  const controller = new AbortController()
  t.after(() => controller.abort())
  const media = progress.observeMedia(node, controller.signal)
  recorder.bind('old', node, media, 'new', selected).present('presented')
  recorder.mark('old', 'revealed')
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

test('the issue summary distinguishes a live playback action from an earlier refusal', async () => {
  const { attention, describeSample } = await server.ssrLoadModule('/src/utils/viewer/diagnostics.ts')
  const refused = { ...clip, phase: 'manual', trace: { prompt: 'permission', mutedFallbacks: 1 } }
  assert.equal(attention({ ...refused, mutedFallback: true }), '退静音、需点按')
  assert.equal(attention({ ...refused, manual: 1 }), '曾尝试静音、需点按')
  assert.equal(attention({ ...refused, manual: 1, phase: 'playing' }), '曾尝试静音、手动恢复')
  assert.equal(attention({ ...clip, manual: 1, phase: 'playing' }), '手动恢复')
  assert.equal(attention({ ...refused, ended: true }), '曾尝试静音、曾需点按')
  assert.equal(attention({ ...refused, retry: { ...clip, phase: 'playing' } }), '曾尝试静音、曾需点按')
  assert.match(describeSample(refused), /等待点按/)
  assert.match(describeSample({ ...refused, ended: true, mutedFallback: true }), /曾需点按 曾尝试静音/)
  assert.match(describeSample({ ...refused, retries: 1, retry: refused }), /曾需点按.*最近重试.*等待点按/)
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

const selected = { target: 2, locked: true, sound: true }
function surface(recorder, origin = 'preload', overrides = {}, existing) {
  const node = existing ?? Object.assign(new EventTarget(), {
    paused: false, seeking: false, readyState: 4, playbackRate: 2, currentTime: 1, muted: false,
    duration: 10, requestVideoFrameCallback() { throw Error('the recorder must not request a frame') },
    buffered: { length: 1, start: () => 0, end: () => 6 }, ...overrides
  })
  const events = new AbortController()
  const media = progress.observeMedia(node, events.signal)
  const meter = recorder.bind('clip', node, media, origin, selected)
  const sound = recorder.soundFor('clip')
  return {
    node, media, meter, sound,
    event(type) { node.dispatchEvent(new Event(type)) },
    frame(time) { media.frame(time); meter.frame?.(time) },
    detach() { recorder.detach(node); events.abort() }
  }
}

function videoMeasurement(deep = true) {
  const recorder = probes.createViewerDiagnostics(deep)
  recorder.begin('clip', performance.now(), context, clip)
  return recorder
}

test('waiting that predates the meter is split at reveal, independent from spinner and same-position events', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.event('waiting')
  clock.advance(240)
  rec.mark('clip', 'spinner')
  clock.advance(40)
  p.meter.present('presented')
  clock.advance(30)
  p.event('timeupdate')
  rec.mark('clip', 'revealed')
  clock.advance(70)
  p.event('waiting')
  p.event('timeupdate')
  p.frame(1)
  p.frame(1)
  clock.advance(20)
  p.frame(1.2)
  clock.advance(80)
  let s = rec.snapshot()
  assert.deepEqual([s.frameWaits, s.frameWaitMs, s.stalls, s.stallMs], [1, 30, 1, 90])
  assert.deepEqual([s.spinner, s.frameSpinners, s.bufferSpinners], [true, undefined, undefined])
  assert.equal(s.trace.advance.at, 400)
  p.event('waiting')
  clock.advance(221)
  rec.mark('clip', 'spinner')
  p.meter.interrupt('pause')
  p.node.paused = true
  p.event('pause')
  clock.advance(300)
  s = rec.snapshot()
  assert.deepEqual([s.stalls, s.stallMs, s.bufferSpinners], [2, 311, 1])
  assert.equal(s.trace.interrupted, undefined)
  rec.finish()
})

test('deep motion requires increasing consecutive presentations from the same active surface', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.meter.present('presented')
  p.frame(7.5)
  p.frame(7.5)
  p.frame(0.03)
  p.event('seeking')
  p.frame(8)
  p.event('seeked')
  p.frame(8.2)
  p.node.currentTime = 9
  p.event('timeupdate')
  p.node.paused = true
  p.event('pause')
  p.frame(8.4)
  p.node.paused = false
  p.frame(8.6)
  assert.equal(rec.snapshot().trace.advance, undefined)
  clock.advance(50)
  p.frame(8.8)
  const s = rec.snapshot()
  assert.equal(s.frame, 0)
  assert.deepEqual(s.trace.advance, { at: 50, kind: 'frame', origin: 'preload', segment: 1 })
  assert.deepEqual(s.trace.last.buffer, { media: 5, playable: 2.5, loop: false })
  rec.visibility(true)
  assert.equal(rec.snapshot().trace.interrupted, undefined)
  rec.finish()
})

for (const early of [true, false]) test('an authorized replacement owns its own reveal, advance and quality, early motion=' + early, t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  let first = 10, second = 300
  const a = surface(rec, 'preload', { getVideoPlaybackQuality: () => ({ droppedVideoFrames: 0, totalVideoFrames: first }) })
  a.meter.present('presented')
  a.frame(0)
  clock.advance(10)
  if (early) a.frame(0.02)
  first += 4
  a.detach()
  clock.advance(35)
  const b = surface(rec, 'authorized', { getVideoPlaybackQuality: () => ({ droppedVideoFrames: 0, totalVideoFrames: second }) })
  b.meter.present('presented')
  b.frame(4)
  first += 200
  a.meter.frame(10)
  a.meter.denied('permission')
  a.meter.manual()
  a.meter.seeking('commit')
  a.meter.present('data')
  a.sound({ type: 'ready' })
  second += 6
  const previous = rec.snapshot()
  assert.equal(previous.trace.advance?.at, early ? 10 : undefined)
  assert.equal(previous.trace.last.advance, undefined)
  assert.equal(previous.sound, undefined)
  assert.equal(previous.trace.manual, undefined)
  assert.equal(previous.seeks, 0)
  assert.equal(previous.trace.interrupted, undefined)
  assert.equal(previous.presented, 10)
  clock.advance(10)
  rec.mark('clip', 'revealed')
  b.frame(4.2)
  second += 5
  b.detach()
  const s = rec.snapshot()
  assert.equal(s.presented, 15)
  assert.equal(previous.trace.last.presented, 6)
  assert.equal(s.trace.replacements, 1)
  assert.equal(s.trace.count, 2)
  assert.equal(s.frameSource, 'presented')
  assert.deepEqual([s.trace.first.frame, s.trace.first.revealed, s.trace.first.presented], [0, undefined, 4])
  assert.deepEqual([s.trace.last.frame, s.trace.last.revealed, s.trace.last.presented], [45, 55, 11])
  assert.equal(s.trace.advance.segment, early ? 1 : 2)
  assert.equal(s.trace.last.advance.at, 55)
  rec.finish()
})

test('data-ready fallback uses two foreground clock samples and never requests presentation', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec, 'new', { requestVideoFrameCallback: undefined, buffered: { length: 0 } })
  p.meter.present('data')
  assert.equal(p.meter.frame, undefined)
  p.event('timeupdate')
  p.event('timeupdate')
  p.event('seeking')
  p.node.currentTime = 5
  p.event('seeked')
  p.event('timeupdate')
  assert.equal(rec.snapshot().trace.advance, undefined)
  clock.advance(60)
  p.node.currentTime = 5.4
  p.event('timeupdate')
  assert.equal(rec.snapshot().trace.last.buffer, undefined)
  assert.deepEqual(rec.snapshot().trace.advance, { at: 60, kind: 'clock', origin: 'new', segment: 1 })
  rec.finish()
})

test('every intervention cuts short the first automatic advance, including before a video is bound', t => {
  environment(t)
  for (const why of ['pause', 'seek', 'background', 'manual', 'closed', 'switch', 'failed']) {
    const rec = videoMeasurement()
    const p = surface(rec)
    p.meter.present('presented')
    p.frame(0)
    if (why === 'closed') rec.finish()
    else if (why === 'switch') rec.begin('other', 0, context, photo)
    else if (why === 'failed') rec.playbackError('clip')
    else if (why === 'background') {
      rec.visibility(true)
      p.frame(1)
      rec.visibility(false)
    } else if (why === 'manual') {
      p.meter.denied('permission')
      p.meter.interrupt('pause')
      p.meter.manual()
    } else p.meter.interrupt(why)
    p.frame(2)
    const sample = ['closed', 'switch'].includes(why) ? probes.records.snapshot().at(-1) : rec.snapshot()
    assert.equal(sample.trace.interrupted, why)
    assert.equal(sample.trace.advance, undefined, why)
    if (why === 'manual') assert.equal(sample.trace.manual, 1)
    rec.finish()
  }
  const lookup = videoMeasurement()
  lookup.visibility(true)
  lookup.visibility(false)
  lookup.mark('clip', 'failed')
  assert.equal(lookup.snapshot().trace.interrupted, 'background')
  lookup.finish()
})

test('muted fallback stays on one segment, sound output is distinct from the native mute flag and clock', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.meter.present('presented')
  clock.advance(40)
  p.node.muted = true
  p.meter.muted()
  p.meter.state('waiting', selected, true)
  const muted = rec.snapshot()
  assert.deepEqual([muted.trace.count, muted.trace.mutedFallbacks, muted.trace.last.output], [1, 1, 'muted'])
  p.node.muted = false
  p.meter.state('waiting', selected, false)
  clock.advance(40)
  p.sound({ type: 'prepare' })
  clock.advance(60)
  p.sound({ type: 'ready' })
  p.sound({ type: 'jump', following: true })
  assert.equal(rec.snapshot().trace.last.output, 'native')
  clock.advance(20)
  p.node.muted = true
  p.sound({ type: 'takeover' })
  p.meter.state('playing', { ...selected, target: 1, locked: false }, false)
  assert.equal(rec.snapshot().trace.last.actual, 2)
  clock.advance(100)
  p.node.playbackRate = 1.001
  p.event('ratechange')
  p.sound({ type: 'jump', following: false })
  const s = rec.snapshot()
  assert.deepEqual([s.sound.prepare, s.sound.ready, s.sound.takeover, s.sound.jumps, s.sound.following], [80, 140, 160, 2, 1])
  assert.equal(s.trace.last.output, 'independent')
  assert.equal(s.trace.last.muted, true)
  assert.equal(s.trace.last.actual, 1.001)
  assert.equal(s.trace.last.appliedAt, 260)
  p.node.muted = false
  p.sound({ type: 'failure', reason: '处理器失败' })
  assert.equal(rec.snapshot().trace.last.output, 'native')
  assert.equal(rec.snapshot().sound.failure, '处理器失败')
  assert.equal(s.trace.last.output, 'independent')
  rec.finish()
})

test('retrying on the same node and undo after clear restore values, never the old binding', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.meter.present('presented')
  p.frame(0)
  rec.playbackError('clip')
  assert.ok(rec.retry('clip'))
  const q = surface(rec, 'current', {}, p.node)
  q.meter.present('presented')
  p.meter.frame(1)
  p.meter.denied('unknown')
  q.frame(0.1)
  q.frame(0.2)
  const retry = rec.snapshot()
  assert.equal(retry.trace.interrupted, 'failed')
  assert.equal(retry.retry.trace.advance.at, 0)
  assert.equal(retry.retry.trace.interrupted, undefined)
  probes.records.clear(rec)
  clock.advance(200)
  p.meter.muted()
  q.meter.manual()
  q.sound({ type: 'prepare' })
  probes.records.undo()
  const saved = probes.records.snapshot().at(-1)
  assert.equal(saved.retry.trace.manual, undefined)
  assert.equal(saved.retry.sound, undefined)
  assert.equal(saved.trace.mutedFallbacks, undefined)
  assert.doesNotMatch(JSON.stringify(saved), /clip|currentTime|playbackRate|children|AbortController/)
})

test('ordinary measurement records playback status but no per-segment history, deep visits count distinct elements', t => {
  environment(t)
  const rec = videoMeasurement(false)
  const p = surface(rec)
  p.meter.present('presented')
  p.meter.state('waiting', selected, false)
  assert.equal(rec.snapshot().phase, 'waiting')
  assert.equal(p.meter.frame, undefined)
  p.frame(0)
  p.frame(0.1)
  assert.equal(rec.snapshot().phase, 'playing')
  assert.equal(rec.snapshot().trace, undefined)
  rec.finish()
  const visit = visits.createVisit(start)
  visit.mountedVideo(p.node)
  visit.mountedVideo(new EventTarget())
  visit.mountedVideo(p.node)
  assert.equal(visit.summary.videos, 3)
  assert.equal(visit.summary.distinctVideos, 2)
  visit.interrupt()
})

test('deep visit totals outlive the row window and retries, preserving genuine zero and incomplete causes', t => {
  environment(t)
  const visit = visits.createVisit(start)
  const rec = probes.createViewerDiagnostics(visit.summary)
  const history = []
  for (let i = 0; i < 50; i++) {
    rec.begin('clip', 0, context, clip)
    const p = surface(rec)
    p.meter.present('presented')
    p.frame(0)
    if (i === 0) {
      p.meter.denied('permission')
      p.meter.manual()
      p.frame(0.1)
    } else if (i === 1) {
      rec.playbackError('clip')
      rec.retry('clip')
      const q = surface(rec)
      q.meter.present('presented')
      q.frame(0)
      q.frame(0.1)
    }
    p.frame(0.2)
    p.frame(0.3)
    rec.finish()
    history.push(probes.records.snapshot().at(-1))
  }
  const v = visit.summary
  assert.equal(probes.records.snapshot().length, 40)
  assert.deepEqual([v.videoSwitches, v.frameAdvances, v.clockAdvances, v.interrupted], [50, 48, 0, { manual: 1, failed: 1 }])
  const report = reports.diagnosticsReport(history.slice(0, 3), 'test', [v])
  assert.match(report, /自动帧前进 1\/3 · 中位 \/ P95 0\/0 ms/)
  assert.match(report, /未完成 · 等待点按 1 · 失败 1/)
  // The same reason in group and visit totals is historical even when
  // the user has resumed. It only interrupted the automatic measurement.
  assert.equal(report.match(/自动前进未完成 · 等待点按 1 · 失败 1/g)?.length, 2)
  assert.match(report, /换帖视频首试 50 · 帧前进 48 · 时钟前进 0/)
  assert.match(report, /恢复后第 1 段帧前进 0 ms/)
  assert.match(report, /最近重试播放/)
  assert.equal(report.match(/首试播放 · 从换帖起算（ms）/g)?.length, 3)
  assert.equal(report.match(/最近重试播放 · 从重试起算（ms）/g)?.length, 1)
  assert.equal(report.match(/实际 2× · 确认于 0 ms/g)?.length, 4)
  visit.interrupt()
})

test('only first and last binding and a single advance survive repeated replacements', t => {
  environment(t)
  const rec = videoMeasurement()
  for (let i = 0; i < 100; i++) {
    const p = surface(rec, i ? 'authorized' : 'preload')
    p.meter.present('presented')
    if (i === 3) {
      p.frame(0)
      p.frame(0.1)
    }
    p.detach()
  }
  const s = rec.snapshot()
  assert.deepEqual([s.trace.count, s.trace.first.origin, s.trace.last.origin], [100, 'preload', 'authorized'])
  assert.equal(s.trace.advance.segment, 4)
  assert.equal(s.trace.replacements, 99)
  assert.equal((JSON.stringify(s.trace).match(/soundAtStart/g) ?? []).length, 2)
  assert.match(reports.diagnosticsReport([s], 'test'), /共 100 段.*第 4 段帧前进 0 ms/)
  rec.finish()
})

test('only automatic frame ranks exclude an intervention before the frame, without losing completed timings', t => {
  const clock = environment(t)
  for (const deep of [false, true]) for (const reason of ['pause', 'seek', 'manual']) {
    const rec = videoMeasurement(deep)
    const p = surface(rec)
    rec.mark('clip', 'content')
    if (reason === 'manual') p.meter.denied('permission')
    else p.meter.interrupt(reason)
    clock.advance(12000)
    if (reason === 'manual') p.meter.manual()
    clock.advance(30)
    p.meter.present('presented')
    rec.mark('clip', 'revealed')
    const sample = rec.snapshot()
    assert.equal(sample.frame, 12030)
    assert.equal(sample.content, 0)
    assert.equal(sample.retries, undefined)
    const [group] = reports.groupStats([sample])
    assert.deepEqual(group.times, [])
    assert.equal(group.content, 1)
    assert.equal(group.revealed, 0)
    assert.match(group.outcomes, /首帧前干预 1/)
    const text = reports.diagnosticsReport([sample], 'test')
    assert.match(text, /^#\d+ .*见 0 帧 12030.*首帧前干预/m)
    if (reason === 'manual') assert.match(text, /手动恢复 1 次/)
    rec.finish()
    const next = videoMeasurement(deep)
    const q = surface(next)
    q.meter.present('presented')
    q.meter.denied('permission')
    q.meter.manual()
    assert.deepEqual(reports.frameStats([next.snapshot()]).times, [0])
    next.finish()
  }
})

test('each new sound track has its own preparation, takeover and fault times on the same video', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.meter.present('presented')
  clock.advance(50)
  p.sound({ type: 'prepare' })
  clock.advance(50)
  p.sound({ type: 'ready' })
  clock.advance(30)
  p.node.muted = true
  p.sound({ type: 'takeover' })
  const original = rec.snapshot()
  p.sound({ type: 'off' })
  p.meter.state('playing', { ...selected, sound: false }, false)
  clock.advance(770)
  p.sound({ type: 'ready' })
  assert.equal(rec.snapshot().sound.ready, 100)
  p.node.muted = false
  const next = rec.soundFor('clip')
  p.meter.state('playing', selected, false)
  const initializing = rec.snapshot()
  for (const session of [initializing.sound, initializing.trace.last]) {
    assert.equal(session.prepare, undefined)
    assert.equal(session.ready, undefined)
    assert.equal(session.takeover, undefined)
  }
  clock.advance(50)
  next({ type: 'prepare' })
  clock.advance(80)
  next({ type: 'ready' })
  const ready = rec.snapshot()
  assert.equal(ready.trace.last.takeover, undefined)
  assert.equal(ready.trace.last.output, 'native')
  assert.equal(original.trace.last.takeover, 130)
  assert.match(reports.diagnosticsReport([ready], 'test'), /准备 950 · 已备 1030/)
  assert.doesNotMatch(reports.diagnosticsReport([ready], 'test'), /接管 130/)
  next({ type: 'failure', reason: '处理器失败' })
  assert.equal(rec.snapshot().trace.last.fallback, '处理器失败')
  next({ type: 'off' })
  rec.soundFor('clip')
  next({ type: 'takeover' })
  const final = rec.snapshot()
  assert.equal(final.trace.last.fallback, undefined)
  assert.equal(final.sound.failure, undefined)
  assert.equal(final.sound.takeovers, 1)
  assert.deepEqual(final.sound.failures, { 处理器失败: 1 })
  assert.equal(final.trace.last.output, 'native')
  assert.match(reports.diagnosticsReport([final], 'test'), /累计接管 1 次.*音轨失败 处理器失败 1/)
  rec.finish()
})

test('a seek can finish before presentation without starting quality or buffering totals early', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  let reads = 0
  const p = surface(rec, 'preload', {
    getVideoPlaybackQuality() {
      reads++
      return { totalVideoFrames: 40, droppedVideoFrames: 6 }
    }
  })
  p.event('waiting')
  clock.advance(20)
  p.meter.interrupt('seek')
  p.meter.seeking('commit')
  clock.advance(80)
  let pending = rec.snapshot()
  assert.equal(pending.loadingMs, 100)
  assert.equal(pending.seeks, 1)
  assert.equal(pending.seekMs, 80)
  assert.equal(pending.presented, undefined)
  assert.equal(reads, 0)
  p.meter.seeking('settled')
  clock.advance(25)
  p.meter.present('presented')
  clock.advance(25)
  p.event('playing')
  pending = rec.snapshot()
  assert.deepEqual([pending.seeks, pending.seekMs, pending.frameWaitMs, pending.stalls], [1, 80, 25, 0])
  assert.equal(pending.frame, 125)
  assert.equal(pending.presented, 0)
  assert.equal(pending.trace.interrupted, 'seek')
  p.detach()
  rec.finish()
})

test('handover snapshots preserve a real zero buffer and round media seconds once', t => {
  environment(t)
  const rec = probes.createViewerDiagnostics()
  for (const [ahead, expected] of [[0, 0], [3.26, 3.3], [undefined, undefined]]) {
    rec.begin('clip', performance.now(), context, { ...clip, ahead, ready: 2 })
    const sample = rec.snapshot()
    assert.equal(sample.ready, 2)
    assert.equal(sample.ahead, expected)
    assert.equal('node' in sample, false)
  }
  rec.finish()
})

test('a wait that outlasts the committed seek starts at presentation of the target', t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.meter.present('presented')
  rec.mark('clip', 'revealed')
  clock.advance(10)
  p.meter.interrupt('seek')
  p.meter.seeking('commit')
  p.node.seeking = true
  p.event('seeking')
  clock.advance(70)
  p.node.currentTime = 5
  p.node.seeking = false
  p.node.readyState = 2
  p.event('timeupdate')
  p.event('seeked')
  p.event('waiting')
  p.frame(5)
  assert.equal(rec.snapshot().stalls, 0)
  p.meter.seeking('settled')
  clock.advance(920)
  p.node.readyState = 4
  p.event('playing')
  const s = rec.snapshot()
  assert.deepEqual([s.seeks, s.seekMs, s.stalls, s.stallMs, s.frameWaits], [1, 70, 1, 920, 0])
  p.detach()
  rec.finish()
})

for (const outcome of ['pause', 'background', 'preview', 'replace']) {
  test('finishing a seek cannot invent a stall during ' + outcome, t => {
    const clock = environment(t)
    const rec = videoMeasurement()
    const p = surface(rec)
    p.meter.present('presented')
    rec.mark('clip', 'revealed')
    p.meter.interrupt('seek')
    p.meter.seeking('commit')
    clock.advance(15)
    p.event('waiting')
    if (outcome === 'pause') {
      p.node.paused = true
      p.event('pause')
      p.meter.seeking('settled')
    } else if (outcome === 'background') {
      rec.visibility(true)
      p.meter.seeking('settled')
      rec.visibility(false)
    } else p.meter.seeking(outcome === 'preview' ? 'preview' : 'commit')
    clock.advance(80)
    p.event('playing')
    p.meter.seeking('settled')
    const s = rec.snapshot()
    assert.deepEqual([s.frameWaits, s.stalls, s.stallMs], [0, 0, 0])
    assert.equal(s.seeks, outcome === 'replace' ? 2 : 1)
    assert.equal(s.seekMs, outcome === 'replace' ? 95 : 15)
    p.detach()
    rec.finish()
  })
}

for (const fresh of [false, true]) test('only a fresh foreground wait can span the first frame after returning, fresh=' + fresh, t => {
  const clock = environment(t)
  const rec = videoMeasurement()
  const p = surface(rec)
  p.event('waiting')
  clock.advance(10)
  rec.visibility(true)
  clock.advance(45)
  rec.visibility(false)
  if (fresh) p.event('waiting')
  clock.advance(45)
  p.meter.present('presented')
  clock.advance(400)
  p.event('playing')
  const s = rec.snapshot()
  assert.equal(s.background, true)
  assert.deepEqual([s.frameWaits, s.frameWaitMs, s.stallMs], fresh ? [1, 400, 0] : [0, 0, 0])
  rec.finish()
})
