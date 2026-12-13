import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, getPosts
before(async () => {
  server = await createModuleServer()
  ;({ getPosts } = await server.ssrLoadModule('/src/utils/api.ts'))
})
after(() => server?.close())

function mockPage(t, children) {
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { children } }))
  return getPosts('space', '', '')
}

test('Best omits time and Top keeps its time range on later pages', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async input => {
    const { pathname, searchParams } = new URL(input)
    requests.push([pathname, searchParams.get('t'), searchParams.get('after')])
    return Response.json({ data: { children: [] } })
  })
  await getPosts('space', '', '')
  await getPosts('space', '', '', 'top')
  await getPosts('space', '', 't3_moon', 'top', 'hour')
  await getPosts('space', '', '', 'best', 'hour')
  assert.deepEqual(requests, [
    ['/r/space/best.json', null, null],
    ['/r/space/top.json', 'day', null],
    ['/r/space/top.json', 'hour', 't3_moon'],
    ['/r/space/best.json', null, null]
  ])
})

test('one malformed child must not discard neighbouring images or produce an undefined cursor', async t => {
  const photo = { name: 't3_a', title: 'Moon', url: 'https://images.example/moon.png' }
  const posts = await mockPage(t, [null, {}, { data: photo }, { data: { url: photo.url } }])
  assert.deepEqual(posts.map(p => p.postName), ['t3_a'])
})

test('a page with no readable children is a retryable failure', async t => {
  assert.equal(await mockPage(t, [{ data: { name: 't3_b' } }]), false)
})

test('an actual empty listing is the end', async t => {
  assert.deepEqual(await mockPage(t, []), [])
})

test('missing gallery metadata is not an empty page', async t => {
  const result = await mockPage(t, [{ data: {
    name: 't3_album', title: 'Moon', url: 'https://www.reddit.com/gallery/album',
    is_gallery: true, gallery_data: { items: [{ media_id: 'moon' }] }, media_metadata: {}
  } }])
  assert.equal(result, false)
})

test('malformed gallery previews do not hide a valid original or change its post cursor', async t => {
  const original = 'https://i.redd.it/moon.png'
  const posts = await mockPage(t, [{ data: {
    name: 't3_album', title: 'Moon', url: 'https://www.reddit.com/gallery/album',
    is_gallery: true,
    gallery_data: { items: [null, { media_id: 'moon' }] },
    media_metadata: {
      moon: { status: 'valid', e: 'Image', m: 'image/png', s: { u: original, x: 900, y: 600 }, p: [{}] }
    }
  } }])
  assert.equal(posts.length, 1)
  assert.equal(posts[0].postName, 't3_album')
  assert.equal(posts[0].fullUrl, original)
  assert.equal(posts[0].url, original)
  assert.equal(posts[0].id, 't3_album_moon')
})

test('non-string titles and non-finite dimensions cannot escape the response boundary', async t => {
  const posts = await mockPage(t, [{ data: {
    name: 't3_star', title: { text: 'Star' }, url: 'https://images.example/star.png',
    width: 'Infinity', height: 20, preview: { images: false }
  } }])
  assert.equal(posts[0].title, '')
  assert.equal(posts[0].width, undefined)
  assert.equal(posts[0].height, undefined)
})
