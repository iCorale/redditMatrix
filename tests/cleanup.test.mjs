import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { runInNewContext } from 'node:vm'

test('retiring the old worker unregisters it without deleting other applications’ caches', async () => {
  const keys = new Set(['other-app', 'workbox-precache-v2-https://example.com/other/'])
  const events = {}
  let finished, unregistered = false
  runInNewContext(readFileSync('assets/sw.js', 'utf8'), {
    self: {
      addEventListener(type, fn) { events[type] = fn },
      registration: { async unregister() { unregistered = true } }
    },
    caches: { keys: async () => [...keys], delete: async name => keys.delete(name) }
  })
  events.activate({ waitUntil(promise) { finished = promise } })
  await finished
  assert.equal(unregistered, true)
  assert.equal(keys.size, 2)
})
