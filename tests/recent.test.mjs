import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, createPostIndexer
before(async () => {
  server = await createModuleServer()
  ;({ createPostIndexer } = await server.ssrLoadModule('/src/utils/viewer/posts.ts'))
})
after(() => server?.close())

const sky = [
  { id: 'phases_first', postName: 'phases' },
  { id: 'phases_last', postName: 'phases' },
  { id: 'earth', postName: 'earth' },
  { id: 'orbit', postName: 'orbit', embedUrl: 'https://example.org/orbit.webm' },
  { id: 'phases_new', postName: 'phases' }
]

for (const expanded of [false, true]) {
  test('picker keeps late gallery members in sequence with expanded=' + expanded, () => {
    const index = createPostIndexer(expanded)
    const first = index(sky.slice(0, 4))
    assert.deepEqual(first.members(1), [0, 1])
    assert.deepEqual(first.members(2), [])
    const next = index(sky)
    assert.deepEqual(next.members(1), [0, 1, 4])
    assert.deepEqual(next.members(4), [0, 1, 4])
    assert.equal(next.card(4), expanded ? 4 : 0)
    assert.equal(next.resume(0, new Map([['phases', 'phases_new']])), 4)
  })
}

test('recent photos promote existing media and retain at most forty different IDs per list', async () => {
  const { rememberPhoto } = await server.ssrLoadModule('/src/utils/viewer/recent.ts')
  const ids = []
  for (let i = 0; i < 41; i++) rememberPhoto(ids, 'star' + i)
  assert.deepEqual(ids, Array.from({ length: 40 }, (_, i) => 'star' + (40 - i)))
  rememberPhoto(ids, 'star1')
  rememberPhoto(ids, 'star1')
  assert.deepEqual(ids, ['star1', ...Array.from({ length: 39 }, (_, i) => 'star' + (40 - i))])
  const other = []
  rememberPhoto(other, 'moon')
  assert.deepEqual(other, ['moon'])
  assert.equal(ids[0], 'star1')
})

test('recent order survives index shifts while missing items and videos stay out', async () => {
  const { recentIndices } = await server.ssrLoadModule('/src/utils/viewer/recent.ts')
  const index = createPostIndexer(false)
  const ids = Object.freeze(['phases_new', 'phases_first', 'orbit', 'earth', 'unknown'])
  assert.deepEqual(recentIndices(index(sky), ids), [4, 0, 2])
  assert.deepEqual(recentIndices(index(sky.slice(2)), ids), [2, 0])
  assert.deepEqual(recentIndices(index([]), ids), [])
  assert.deepEqual(recentIndices(index(sky), []), [])
})
