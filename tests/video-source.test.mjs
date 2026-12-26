import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

const webb = 'https://cdn.esawebb.org/archives/videos/hd_1080p25_screen/weic2601b.mp4'
const nasa = 'https://svs.gsfc.nasa.gov/vis/a000000/a005500/a005570/Earth_wAtmos_spin_02_1080p60.mp4'
const other = 'https://example.com/clips/aurora.mp4'
const adult = 'http://files.example.org/night.webm'
const photo = 'https://i.redd.it/space.jpg'
let server, getPosts, videoSource
before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false },
    appType: 'custom'
  })
  ;({ getPosts } = await server.ssrLoadModule('/src/utils/api.ts'))
  ;({ videoSource } = await server.ssrLoadModule('/src/utils/videoSource.ts'))
})
after(() => server?.close())

test('any direct mp4 or webm is playable', () => {
  for (const url of [webb, nasa, other, adult, 'https://cdn.example.com/a/b.WEBM?lang=en']) {
    assert.equal(videoSource(url), new URL(url).href)
  }
})

test('pages and images stay out of the video player', () => {
  for (const url of [
    photo, 'https://svs.gsfc.nasa.gov/5570/',
    'https://cdn.esawebb.org/archives/videos/poster.jpg?file=clip.mp4',
    'https://v.redd.it/abc', 'https://youtu.be/xyz', 'invalid.mp4'
  ]) assert.equal(videoSource(url), null)
})

test('mixed subreddit results keep the poster separate from every direct video', async (t) => {
  const rows = [
    { url: photo },
    { url: webb, over_18: false },
    { url: other, over_18: false },
    { url: adult },
    { url: 'https://www.redgifs.com/watch/exampleclip' },
    { url: 'https://v.redd.it/abc.mp4' }
  ].map((row, i) => ({
    data: { name: 't3_id' + i, title: 'Post ' + i, over_18: !!row.over_18, url: row.url, thumbnail: photo }
  }))
  t.mock.method(globalThis, 'fetch', async () => Response.json({ data: { children: rows } }))
  const posts = await getPosts('space', '', '')
  assert.equal(posts[0].embedUrl, undefined)
  assert.equal(posts[1].url, photo)
  assert.equal(posts[1].embedUrl, webb)
  assert.equal(posts[1].postName, 't3_id1')
  assert.equal(posts[2].embedUrl, other)
  assert.equal(posts[3].embedUrl, adult)
  assert.equal(posts[4].embedUrl, 'https://www.redgifs.com/ifr/exampleclip')
  assert.equal(posts.length, 5)
})

test('feed and search exclude marked posts before loading media or recording covers', async t => {
  const children = [true, false].map((flag, i) => ({
    data: { name: 't3_sky' + i, title: 'Sky', url: photo, over_18: flag }
  }))
  const requests = []
  t.mock.method(globalThis, 'fetch', async url => {
    requests.push(new URL(url))
    return Response.json({ data: { children } })
  })
  for (const query of ['', 'sky']) {
    const posts = await getPosts('space', query, '')
    assert.deepEqual(posts.map(p => p.id), ['t3_sky1'])
  }
  for (const { searchParams } of requests) {
    assert.equal(searchParams.has('include_over_18'), false)
    assert.equal(searchParams.has('nsfw'), false)
  }
})
