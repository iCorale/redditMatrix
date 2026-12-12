import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { test } from 'node:test'
import { transformWithEsbuild } from 'vite'

const file = new URL('../src/utils/videoScrub.ts', import.meta.url)
const { code } = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname)
const { beginDrag, moveDrag } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

test('a tap seeks by rail width, a slightly off-centre grab keeps the current position', () => {
  assert.equal(beginDrag(200, 700, 400, 0.2).fraction, 0.5)
  assert.equal(beginDrag(208, 700, 400, 0.5).fraction, 0.5)
  assert.equal(beginDrag(0, 700, 400, 0.01).fraction, 0)
  assert.equal(beginDrag(400, 700, 400, 0.99).fraction, 1)
})

test('lifting to finer modes never jumps, only new horizontal motion is scaled', () => {
  let drag = beginDrag(100, 400, 400, 0)
  const to = (x, y) => { drag = moveDrag(drag, x, y) }
  to(100, 350)
  assert.equal(drag.fraction, 0.25)
  assert.equal(drag.gain, 0.5)
  to(200, 350)
  assert.equal(drag.fraction, 0.375)
  to(200, 280)
  assert.equal(drag.fraction, 0.375)
  assert.equal(drag.gain, 0.25)
  to(200, 240)
  assert.equal(drag.fraction, 0.375)
  assert.equal(drag.gain, 0.1)
  to(360, 240)
  assert.ok(Math.abs(drag.fraction - 0.415) < 1e-9)
  assert.equal(drag.gain, 0.1)
})

test('descending to the bar draws the playhead onto the finger', () => {
  let drag = beginDrag(0, 500, 400, 0)
  drag = moveDrag(drag, 0, 340)
  assert.equal(drag.gain, 0.1)
  drag = moveDrag(drag, 200, 340)
  assert.ok(Math.abs(drag.fraction - 0.05) < 1e-9)
  drag = moveDrag(drag, 200, 420)
  assert.equal(drag.gain, 0.5)
  assert.ok(Math.abs(drag.fraction - 0.275) < 1e-9)
  drag = moveDrag(drag, 200, 500)
  assert.equal(drag.fraction, 0.5)
  assert.equal(drag.gain, 1)
  drag = moveDrag(drag, 240, 500)
  assert.equal(drag.fraction, 0.6)
})

test('a captured drag can leave either edge and responds immediately on reversal', () => {
  let drag = beginDrag(240, 100, 400, 0)
  drag = moveDrag(drag, 440, 100)
  assert.equal(drag.fraction, 1)
  drag = moveDrag(drag, 400, 100)
  assert.equal(drag.fraction, 0.9)
  drag = moveDrag(drag, -10, 100)
  assert.equal(drag.fraction, 0)
})
