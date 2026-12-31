import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, zoomLevels, zoomWindow
before(async () => {
  server = await createModuleServer()
  ;({ zoomLevels, zoomWindow } = await server.ssrLoadModule('/src/utils/viewer/zoom.ts'))
})
after(() => server?.close())

test('reading is offered only for a long image within the current zoom budget', () => {
  function canRead(width, height, loaded = true, limited = false) {
    return zoomLevels(width, height, 390, 844, 3, 0, loaded, true, 32_000_000, limited).canRead
  }
  assert.equal(canRead(1080, 8000), true)
  assert.equal(canRead(1080, 8000, false), false)
  assert.equal(canRead(1080, 8000, true, true), false)
  assert.equal(canRead(2400, 2000), false)
  assert.equal(canRead(1080, 2160), false)
  assert.equal(canRead(0, 0), false)
})

test('fit width, physical pixels and a multiple of fit are different zoom states', () => {
  const read = (width, reading = false) => zoomLevels(1080, 8000, 390, 844, 3, width, true, true, 32_000_000, false, reading)
  assert.equal(read(0).scaleLabel, '')
  assert.equal(read(390, true).scaleLabel, '适宽')
  assert.equal(read(360).scaleLabel, '1:1')
  assert.equal(read(360, true).scaleLabel, '1:1')
  assert.equal(read(2.5 * 844 * 1080 / 8000).scaleLabel, '2.5×')
  const wide = zoomLevels(3000, 12000, 390, 844, 3, 390, true, true, 32_000_000, false, true)
  assert.equal(wide.zoomReturnsToFit, true)
  assert.equal(wide.originalSize, false)
})

test('the navigator bounds the viewed rectangle on both axes and during overscroll', () => {
  assert.deepEqual(zoomWindow(0.5, 0.5, 800, 400, 1600, 1600), {
    left: 0.25, top: 0.375, width: 0.5, height: 0.25
  })
  assert.deepEqual(zoomWindow(-1, 2, 800, 400, 600, 1600), {
    left: 0, top: 0.75, width: 1, height: 0.25
  })
  assert.deepEqual(zoomWindow(2, 0, 800, 400, 1600, 300), {
    left: 0.5, top: 0, width: 0.5, height: 1
  })
})
