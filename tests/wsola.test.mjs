import assert from 'node:assert/strict'
import { test } from 'node:test'

const hz = 48000
let Processor
globalThis.sampleRate = hz
globalThis.currentTime = 0
globalThis.AudioWorkletProcessor = class {
  port = { postMessage() {}, close() {} }
}
globalThis.registerProcessor = (_, type) => { Processor = type }
await import('../src/utils/viewer/wsola.ts')

function play(rate, seconds = 1, duration = 1) {
  const processor = new Processor()
  const send = data => processor.port.onmessage({ data })
  const channels = [Float32Array.from({ length: seconds * hz }, (_, i) => Math.sin(i * 440 * 2 * Math.PI / hz + 1))]
  send({ type: 'init', channels, duration })
  const sync = (pos, jump = false) => send({ type: 'sync', pos, rate, at: 0, playing: true, jump })
  sync(0)
  function render(frames) {
    const out = new Float32Array(frames)
    assert.equal(processor.process([], [[out]]), true)
    return out
  }
  return { render, processor, sync, send }
}

function smooth(out) {
  for (let i = 1; i < out.length; i++)
    assert.ok(Math.abs(out[i] - out[i - 1]) < 0.075, 'discontinuity at ' + i)
}

for (const rate of [0.5, 0.75, 1.001, 1.25, 1.5, 1.75, 2]) {
  test('WSOLA preserves pitch and wraps on the video clock at ' + rate, () => {
    const { render, processor } = play(rate)
    const out = render(Math.ceil(hz / rate))
    smooth(out)
    const cycles = out.reduce((sum, x, i) => sum + Number(x > 0 && out[i - 1] <= 0), 0)
    assert.ok(Math.abs(cycles - 440 / rate) < 3)
    assert.ok(processor.pos < rate + 0.001 || hz - processor.pos < 0.001)
  })
}

test('short audio pads with silence and long audio truncates at the loop seam', () => {
  for (const length of [0.436, 1.5]) {
    const { render, processor } = play(1, length, 0.803)
    const out = render(hz)
    smooth(out)
    assert.equal(processor.pos, hz - 0.803 * hz)
    if (length < 1) assert.ok(out.slice(0.48 * hz, 0.78 * hz).every(x => x === 0))
    assert.ok(out.slice(-1000).some(x => x > 0.8))
  }
})

test('a hard correction overlaps the old wave, resume fades from silence and dispose drops PCM', () => {
  const { render, processor, send, sync } = play(2)
  const before = render(4213)
  sync(0.701, true)
  const after = render(3000)
  smooth([...before, ...after])
  assert.ok(after.slice(0, 100).some(x => x > 0.8))
  send({ type: 'sync', playing: false })
  smooth([after.at(-1), ...render(128), 0])
  assert.ok(render(128).every(x => x === 0))
  sync(0.38)
  const resumed = render(3000)
  assert.equal(resumed[0], 0)
  smooth(resumed)
  send({ type: 'dispose' })
  assert.equal(processor.channels.length, 0)
  const final = new Float32Array(128)
  assert.equal(processor.process([], [[final]]), false)
  smooth([resumed.at(-1), ...final, 0])
  assert.equal(processor.process([], []), false)
})

for (const dispose of [false, true]) test('stopping at arbitrary phases fades in one block, dispose=' + dispose, () => {
  for (const frames of [1024, 1111, 1280, 1931, 3157]) {
    const { render, processor, send } = play(1.5)
    const last = render(frames).at(-1)
    send(dispose ? { type: 'dispose' } : { type: 'sync', playing: false })
    if (dispose) assert.equal(processor.channels.length, 0)
    const out = new Float32Array(128)
    assert.equal(processor.process([], [[out]]), !dispose)
    smooth([last, ...out, 0])
    assert.equal(out.at(-1), 0)
    assert.ok(Math.abs(out[63] - last / 2) < 0.01)
    if (!dispose) assert.ok(render(128).every(x => x === 0))
  }
})
