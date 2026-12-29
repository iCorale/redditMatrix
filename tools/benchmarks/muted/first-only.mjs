import { test } from 'node:test'
import { compareGrid } from './grid.mjs'

test('alternate cold grid only, same Chromium process', async t => {
  await compareGrid(t, {
    label: 'COLD',
    pairs: 60,
    downloads: 0,
    measure: page => page.evaluate(() => window.experience.firstMs)
  })
})
