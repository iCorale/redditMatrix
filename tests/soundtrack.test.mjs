import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { setImmediate as flush } from 'node:timers/promises'
import { createModuleServer } from './support/modules.mjs'

let server, createSoundtrack, createRateSwitch, createAudioSession, mediaRate, watchPlayback
class Video extends EventTarget {
  audioTracks = [{ enabled: true }]
  src = 'https://media.redgifs.com/Test.mp4?a=b'
  currentTime = 1
  duration = 10
  readyState = 4
  buffered = { length: 1, start: () => 0, end: () => 10 }
  playbackRate = mediaRate(1)
  muted = false
  paused = false
  pause() { this.paused = true; this.emit('pause') }
  emit(type) { this.dispatchEvent(new Event(type)) }
}

before(async () => {
  globalThis.HTMLMediaElement = class { get audioTracks() { return [] } }
  Object.defineProperty(navigator, 'platform', { value: 'iPhone', configurable: true })
  server = await createModuleServer()
  const load = name => server.ssrLoadModule('/src/utils/viewer/' + name + '.ts')
  ;({ createRateSwitch, mediaRate } = await load('playbackRate'))
  ;({ watchPlayback } = await load('clipQueue'))
  ;({ createAudioSession } = await load('audioSession'))
  ;({ createSoundtrack } = await load('soundtrack'))
})
after(() => server?.close())

function setup(t, options = {}) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const messages = [], events = [], requests = [], nodes = [], ramps = []
  const video = Object.assign(new Video(), options.video)
  const buffer = { numberOfChannels: 1, getChannelData: () => new Float32Array(4800) }
  globalThis.fetch = async (url, { signal }) => {
    requests.push({ url, signal })
    return options.fetch?.(url) ?? new Response('clip')
  }
  globalThis.AudioContext = class extends EventTarget {
    state = 'running'
    currentTime = 0
    baseLatency = 0.01
    outputLatency = 0.09
    audioWorklet = { addModule: async () => {} }
    async decodeAudioData() { await options.decode; return buffer }
    async suspend() { this.state = 'suspended' }
    async close() { this.state = 'closed' }
    async resume() { this.state = 'running' }
    createGain() {
      return { gain: { setValueAtTime() {}, linearRampToValueAtTime: (...args) => ramps.push(args) },
        connect() {}, disconnect() { this.disconnected = true } }
    }
  }
  globalThis.AudioWorkletNode = class {
    constructor() { nodes.push(this) }
    connect(gain) { this.gain = gain; return gain }
    disconnect() { this.disconnected = true }
    port = {
      postMessage(data, transfer) {
        if (data.type === 'init') assert.equal(transfer[0], data.channels[0].buffer)
        messages.push(data)
      },
      close() {}
    }
  }
  const session = createAudioSession()
  session.activate()
  const track = createSoundtrack(video, session, createRateSwitch(), options.nextVideo ?? (() => undefined), e => events.push(e))
  t.after(() => { track.dispose(true); session.close() })
  const receive = data => nodes.at(-1).port.onmessage({ data })
  const ready = async () => { t.mock.timers.tick(0); await flush(); receive({ type: 'ready' }) }
  video.emit('playing')
  t.mock.timers.tick(0)
  return { video, track, session, ctx: session.context, messages, events, requests, nodes, ramps, receive, ready }
}

test('takeover stays at the old rate for 100ms and a release keeps native sound off', async t => {
  const { track, video, ready, messages, ramps, events } = setup(t)
  await ready()
  assert.equal(video.muted, false)
  assert.equal(messages.at(-1).pos, 1 + mediaRate(1) * 0.1)
  track.set(2)
  assert.deepEqual(ramps, [[1, 0.01]])
  assert.deepEqual(events.map(e => e.type), ['prepare', 'ready', 'takeover', 'change'])
  assert.ok(video.muted && !video.audioTracks[0].enabled)
  t.mock.timers.tick(99)
  assert.equal(video.playbackRate, mediaRate(1))
  track.set(1)
  t.mock.timers.tick(1)
  assert.equal(video.playbackRate, mediaRate(1))
  assert.ok(video.muted && !video.audioTracks[0].enabled)
  track.set(1.5)
  assert.equal(video.playbackRate, 1.5)
  assert.equal(messages.at(-1).rate, 1.5)
  track.dispose(false)
  assert.equal(events.at(-1).type, 'off')
  assert.ok(video.muted && video.audioTracks[0].enabled)
  assert.equal(messages.at(-1).type, 'dispose')
})

test('early fallback can hand off at 2x and only the latest speed takes effect', async t => {
  const { video, track, ready, events, messages } = setup(t)
  track.set(2)
  assert.equal(video.audioTracks[0].enabled, false)
  t.mock.timers.tick(100)
  assert.equal(video.playbackRate, 2)
  assert.equal(video.audioTracks[0].enabled, true)
  assert.ok(events.some(e => e.reason === '未备好'))
  await ready()
  assert.equal(messages.at(-1).rate, 2)
  track.set(1)
  t.mock.timers.tick(60)
  track.set(1.25)
  track.set(1.5)
  t.mock.timers.tick(40)
  assert.equal(video.playbackRate, 1.5)
  assert.equal(video.muted, true)
})

test('paused or seeking changes do not take over', async t => {
  const { video, track, ready } = setup(t)
  await ready()
  video.pause()
  track.set(2)
  assert.equal(video.playbackRate, 2)
  video.paused = false
  video.seeking = true
  track.set(1)
  assert.equal(video.playbackRate, mediaRate(1))
  assert.equal(video.muted, false)
})

test('waiting stops follow, stale positions cannot move resumed audio, only sustained large drift jumps', async t => {
  const { track, video, ready, messages, receive } = setup(t)
  await ready()
  track.set(2)
  const token = messages.at(-1).token
  video.emit('waiting')
  assert.equal(messages.at(-1).playing, false)
  video.emit('playing')
  const sync = messages.at(-1)
  const position = { type: 'position', token, pos: 4, step: 1, at: 0 }
  receive(position)
  assert.equal(messages.at(-1), sync)
  position.token = sync.token
  video.currentTime = 0.01
  for (let i = 0; i < 15; i++) receive({ ...position, pos: 0.228 })
  assert.equal(messages.at(-1).value, 0.9)
  receive({ ...position, pos: 10.09 })
  assert.ok(Math.abs(messages.at(-1).value - 1.02) < 1e-6)
  receive(position)
  assert.equal(messages.at(-1).type, 'trim')
  for (let i = 0; i < 15; i++) receive(position)
  assert.equal(messages.at(-1).jump, true)
})

for (const failure of ['interrupted', 'processor']) test(failure + ' returns sound to native playback', async t => {
  const { video, track, ready, ctx, nodes, events } = setup(t)
  await ready()
  track.set(2)
  if (failure === 'processor') nodes[0].onprocessorerror()
  else {
    ctx.state = 'interrupted'
    ctx.dispatchEvent(new Event('statechange'))
    t.mock.timers.tick(499)
    assert.equal(video.muted, true)
    t.mock.timers.tick(1)
  }
  assert.deepEqual(events.at(-1), { type: 'failure', reason: failure === 'processor' ? '处理器失败' : '音频中断' })
  assert.ok(!video.muted && video.audioTracks[0].enabled)
  t.mock.timers.tick(100)
  assert.equal(video.playbackRate, 2)
})

test('Redgifs tries mobile first, then original and cancels a late decode on leave', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const { video, track, requests, nodes } = setup(t, {
    decode: promise, fetch: url => url.includes('-mobile') ? new Response('', { status: 404 }) : undefined
  })
  await flush()
  assert.deepEqual(requests.map(r => r.url), ['https://media.redgifs.com/Test-mobile.mp4?a=b', video.src])
  track.dispose(true)
  assert.ok(requests[1].signal.aborted)
  assert.ok(video.paused)
  video.muted = false
  resolve()
  await flush()
  assert.equal(nodes.length, 0)
  assert.equal(video.muted, false)
})

test('no audio track means immediate speed and no preparation or fallback', async t => {
  const { video, track, requests, events } = setup(t, { video: { audioTracks: [] } })
  track.set(2)
  await flush()
  assert.equal(video.playbackRate, 2)
  assert.deepEqual([requests, events], [[], []])
})

for (const limit of ['duration', 'header', 'stream']) test('rejects excess ' + limit, async t => {
  const { track, requests, nodes, events } = setup(t, {
    video: { duration: limit === 'duration' ? 121 : 10 },
    fetch: () => limit === 'stream' ? new Response(new Uint8Array(24 * 1024 * 1024 + 1))
      : new Response('', { headers: { 'Content-Length': '30000000' } })
  })
  await flush()
  track.set(2)
  assert.equal(nodes.length, 0)
  assert.equal(requests.length, limit === 'duration' ? 0 : 1)
  assert.ok(events.some(e => e.reason === '超限'))
})

test('waiting and thin buffers postpone the request even as more bytes arrive', async t => {
  const buffered = { length: 1, start: () => 0, end: () => 1.3 }
  const { requests, video } = setup(t, { video: { buffered, src: 'https://media.redgifs.com/Test-mobile.mp4?q' } })
  video.emit('waiting')
  buffered.end = () => 7
  video.emit('progress')
  assert.equal(requests.length, 0)
  video.emit('playing')
  t.mock.timers.tick(0)
  await flush()
  assert.deepEqual(requests.map(r => r.url), [video.src])
})

test('a brief interruption relocks at the playhead and disposal ignores queued messages', async t => {
  const { ready, video, track, ctx, nodes, messages, events } = setup(t)
  await ready()
  track.set(2)
  ctx.state = 'suspended'
  ctx.dispatchEvent(new Event('statechange'))
  t.mock.timers.tick(400)
  video.currentTime = 5
  ctx.state = 'running'
  ctx.dispatchEvent(new Event('statechange'))
  t.mock.timers.tick(500)
  assert.ok(video.muted && !video.audioTracks[0].enabled)
  assert.equal(messages.at(-1).pos, 5.2)
  const stale = nodes[0].port.onmessage
  const token = messages.at(-1).token
  track.dispose(true)
  const length = events.length
  stale({ data: { type: 'ready' } })
  stale({ data: { type: 'position', token, pos: 3, at: 0, step: 1 } })
  assert.equal(messages.at(-1).type, 'dispose')
  assert.equal(events.length, length)
})

test('an idle viewer releases the playback category and reuses one context until close', t => {
  navigator.audioSession = { type: 'ambient' }
  t.after(() => { delete navigator.audioSession })
  const { session, ctx } = setup(t)
  assert.equal(navigator.audioSession.type, 'playback')
  session.suspend()
  assert.equal(ctx.state, 'suspended')
  assert.equal(navigator.audioSession.type, 'ambient')
  session.activate()
  assert.equal(session.context, ctx)
  assert.equal(navigator.audioSession.type, 'playback')
  session.close()
  assert.equal(ctx.state, 'closed')
  assert.equal(navigator.audioSession.type, 'ambient')
})

test('a ready processor with a blocked context still uses native fallback', async t => {
  const { track, ready, ctx, events, video } = setup(t)
  ctx.state = 'suspended'
  await ready()
  track.set(2)
  assert.equal(video.muted, false)
  assert.equal(video.audioTracks[0].enabled, false)
  t.mock.timers.tick(100)
  assert.equal(video.audioTracks[0].enabled, true)
  assert.equal(video.playbackRate, 2)
  assert.equal(events.at(-1).reason, '音频未运行')
  ctx.state = 'running'
  ctx.dispatchEvent(new Event('statechange'))
  assert.equal(video.muted, false)
  assert.equal(events.some(event => event.type === 'takeover'), false)
  track.set(1.5)
  t.mock.timers.tick(100)
  assert.equal(video.playbackRate, 1.5)
  assert.equal(video.muted, true)
  assert.equal(video.audioTracks[0].enabled, false)
  assert.equal(events.filter(event => event.type === 'takeover').length, 1)
})

test('enabling sound with a late response from the same URL cannot revive an abandoned request', async t => {
  const { promise, resolve } = Promise.withResolvers()
  const { track, session, video, requests, nodes } = setup(t, { fetch: () => promise })
  track.dispose(false)
  assert.ok(requests[0].signal.aborted && video.muted)
  video.muted = false
  const next = createSoundtrack(video, session, createRateSwitch(), () => undefined)
  t.after(() => next.dispose(true))
  t.mock.timers.tick(0)
  resolve(new Response('only the live reader can consume this body'))
  await flush()
  assert.equal(nodes.length, 1)
  assert.equal(video.muted, false)
})

for (const reason of ['解码失败', '下载失败']) test('native playback survives ' + reason, async t => {
  const src = 'https://i.imgur.com/clip.mp4?x=1'
  const { track, requests, events, nodes, video } = setup(t, {
    video: { src },
    fetch: () => reason === '下载失败' ? new Response('', { status: 503 }) : undefined,
    decode: { then(_, reject) { reject(new DOMException('AAC', 'EncodingError')) } }
  })
  await flush()
  assert.deepEqual(requests.map(r => r.url), [src])
  assert.equal(nodes.length, 0)
  track.set(1.5)
  assert.equal(events.at(-1).reason, reason)
  assert.equal(video.audioTracks[0].enabled, false)
  t.mock.timers.tick(100)
  assert.equal(video.playbackRate, 1.5)
  assert.ok(!video.muted && video.audioTracks[0].enabled)
})

test('leaving during takeover pauses before re-enabling the native track and drops the pending speed', async t => {
  const { track, video, ready, messages } = setup(t)
  await ready()
  track.set(2)
  const order = []
  video.addEventListener('pause', () => {
    order.push(messages.at(-1).type, video.muted, video.audioTracks[0].enabled)
  })
  track.dispose(true)
  assert.deepEqual(order, ['dispose', true, false])
  assert.ok(video.paused && !video.muted && video.audioTracks[0].enabled)
  t.mock.timers.tick(100)
  assert.equal(video.playbackRate, mediaRate(1))
})

test('a new audible source resumes the unlocked context without a gesture after fallback', async t => {
  const { ready, track, ctx, session, video } = setup(t)
  await ready()
  track.set(2)
  await ctx.suspend()
  ctx.dispatchEvent(new Event('statechange'))
  t.mock.timers.tick(500)
  assert.equal(video.muted, false)
  track.dispose(true)
  const next = new Video()
  const nextTrack = createSoundtrack(next, session, createRateSwitch(), () => undefined)
  t.after(() => nextTrack.dispose(true))
  assert.equal(ctx.state, 'running')
  await ready()
  nextTrack.set(2)
  assert.ok(next.muted && !next.audioTracks[0].enabled)
})

test('timeupdate restores following after waiting even when WebKit omits playing', async t => {
  const { ready, track, video, messages } = setup(t)
  await ready()
  track.set(2)
  t.mock.timers.tick(100)
  video.readyState = 2
  video.emit('waiting')
  video.emit('timeupdate')
  assert.equal(messages.at(-1).playing, false)
  video.readyState = 4
  video.currentTime = 3
  video.emit('timeupdate')
  assert.equal(messages.at(-1).playing, true)
  assert.equal(messages.at(-1).pos, 3.2)
  const count = messages.length
  video.emit('timeupdate')
  assert.equal(messages.length, count)
  video.pause()
  video.emit('timeupdate')
  assert.equal(messages.at(-1).playing, false)
})

for (const error of [false, true]) test('only a failed processor disconnects before the last block, error=' + error, async t => {
  const { ready, track, nodes } = setup(t)
  await ready()
  track.set(2)
  const node = nodes[0]
  if (error) node.onprocessorerror()
  else track.dispose(false)
  assert.equal(!!node.disconnected, error)
  assert.equal(!!node.gain.disconnected, error)
})

test('the 2s crossing gives a later playback observer the first request and reports the wait', t => {
  let end = 1.2, next
  const { video, track, requests, events } = setup(t, {
    video: { playbackRate: 1.5, buffered: { length: 1, start: () => 0, end: () => end } },
    nextVideo: () => next
  })
  const stop = watchPlayback(video, level => {
    if (level === 'healthy') next ??= { networkState: 2, readyState: 3 }
  })
  t.after(stop)
  t.mock.timers.tick(7000)
  assert.equal(requests.length, 0)
  end = 4
  video.emit('progress')
  t.mock.timers.tick(0)
  assert.ok(next)
  assert.equal(requests.length, 0)
  track.set(2)
  assert.equal(events.at(-1).reason, '等下一条')
  t.mock.timers.tick(100)
  end = 6
  next.readyState = 4
  video.emit('timeupdate')
  t.mock.timers.tick(0)
  assert.equal(requests.length, 1)
  next = { networkState: 2, readyState: 0 }
  video.emit('progress')
  track.set(1)
  assert.equal(events.at(-1).reason, '未备好')
  t.mock.timers.tick(6000)
  assert.equal(requests.length, 1)
  assert.equal(requests[0].signal.aborted, false)
  track.dispose(true)
  assert.equal(requests[0].signal.aborted, true)
})

for (const next of [undefined, { networkState: 2, readyState: 4 }, { networkState: 2, readyState: 0, error: {} }])
  test('absent, ready or failed neighbour lets audio start immediately: ' + JSON.stringify(next), t => {
    const { requests } = setup(t, { nextVideo: () => next })
    assert.equal(requests.length, 1)
  })

for (const networkState of [0, 3]) test('audio waits while the neighbour selects a source, state=' + networkState, t => {
  const next = { networkState, readyState: 0, preload: 'auto' }
  const { video, requests } = setup(t, { nextVideo: () => next })
  assert.equal(requests.length, 0)
  next.networkState = 2
  video.emit('progress')
  t.mock.timers.tick(5999)
  assert.equal(requests.length, 0)
  t.mock.timers.tick(1)
  assert.equal(requests.length, 1)
})

for (const change of ['loading', 'metadata', 'replacement']) test('auto needs 500ms of uninterrupted idle after ' + change, t => {
  let now = 0
  t.mock.method(performance, 'now', () => now)
  let next = { networkState: 1, readyState: 1, preload: 'metadata' }
  const { video, requests } = setup(t, { nextVideo: () => next })
  function check(ms) {
    now += ms
    t.mock.timers.tick(ms)
    video.emit('timeupdate')
    t.mock.timers.tick(0)
    return requests.length
  }
  assert.equal(check(600), 0)
  next.preload = 'auto'
  assert.equal(check(0), 0)
  assert.equal(check(499), 0)
  if (change === 'replacement') next = { ...next }
  else if (change === 'loading') next.networkState = 2
  else next.preload = 'metadata'
  assert.equal(check(1), 0)
  next.networkState = 1
  next.preload = 'auto'
  assert.equal(check(0), 0)
  assert.equal(check(499), 0)
  assert.equal(check(1), 1)
})

const loading = () => ({ networkState: 2, readyState: 3 })

test('the six second deadline starts at eligibility and repeated progress does not extend it', t => {
  const { video, requests } = setup(t, { nextVideo: loading, video: { readyState: 2 } })
  t.mock.timers.tick(8000)
  video.readyState = 4
  video.emit('playing')
  t.mock.timers.tick(0)
  t.mock.timers.tick(3000)
  video.emit('progress')
  t.mock.timers.tick(2999)
  assert.equal(requests.length, 0)
  t.mock.timers.tick(1)
  assert.equal(requests.length, 1)
})

for (const leaving of [true, false]) test('leaving or muting cancels the next video deadline, leaving=' + leaving, t => {
  const { track, requests } = setup(t, { nextVideo: loading })
  t.mock.timers.tick(5999)
  track.dispose(leaving)
  t.mock.timers.tick(1000)
  assert.equal(requests.length, 0)
})

for (const event of ['pause', 'waiting']) test('deadline cannot start audio during ' + event, t => {
  const { video, requests } = setup(t, { nextVideo: loading })
  t.mock.timers.tick(5999)
  if (event === 'pause') video.pause()
  else video.emit(event)
  t.mock.timers.tick(1)
  assert.equal(requests.length, 0)
  video.paused = false
  video.emit('playing')
  t.mock.timers.tick(0)
  assert.equal(requests.length, 1)
})

test('a pause, seek or buffer gap cannot provide the progress used to recover from waiting', t => {
  const { video, requests } = setup(t, { video: { src: 'https://images.example/tone.mp4', readyState: 2 } })
  let level
  t.after(watchPlayback(video, value => { level = value }))
  const update = () => {
    video.emit('timeupdate')
    t.mock.timers.tick(0)
    return [level, requests.length]
  }
  video.emit('waiting')
  video.readyState = 4
  for (const state of ['paused', 'seeking']) {
    video[state] = true
    video.currentTime++
    assert.deepEqual(update(), ['blocked', 0])
    video[state] = false
    assert.deepEqual(update(), ['blocked', 0])
  }
  video.buffered.start = () => 5
  video.currentTime++
  assert.deepEqual(update(), ['blocked', 0])
  video.buffered.start = () => 0
  assert.deepEqual(update(), ['blocked', 0])
  video.currentTime += 0.25
  assert.deepEqual(update(), ['healthy', 1])
})

test('waiting survives a seek that sends timeupdate after clearing seeking but before seeked', t => {
  const { video, requests } = setup(t, { video: { src: 'https://images.example/tone.mp4', readyState: 2 } })
  let level
  t.after(watchPlayback(video, value => { level = value }))
  video.emit('waiting')
  video.seeking = true
  video.emit('seeking')
  video.currentTime = 4
  video.readyState = 4
  video.seeking = false
  for (const type of ['timeupdate', 'seeked', 'timeupdate']) {
    video.emit(type)
    t.mock.timers.tick(0)
    assert.deepEqual([level, requests.length], ['blocked', 0], type)
  }
  video.currentTime += 0.2
  video.emit('timeupdate')
  t.mock.timers.tick(0)
  assert.deepEqual([level, requests.length], ['healthy', 1])
})

test('an active worklet cannot run ahead on a same-position update or across a known gap', async t => {
  const { ready, track, video, messages } = setup(t)
  await ready()
  track.set(2)
  t.mock.timers.tick(100)
  const follows = () => messages.filter(e => e.type === 'sync').at(-1).playing
  video.emit('waiting')
  video.emit('timeupdate')
  assert.equal(follows(), false)
  video.buffered.start = () => 5
  video.currentTime += 0.25
  video.emit('timeupdate')
  assert.equal(follows(), false)
  video.buffered.start = () => 0
  video.emit('timeupdate')
  assert.equal(follows(), false)
  video.currentTime += 0.25
  video.emit('timeupdate')
  assert.equal(follows(), true)
  video.emit('waiting')
  video.buffered = { length: 0 }
  video.currentTime += 0.25
  video.emit('timeupdate')
  assert.equal(follows(), true)
})
