import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'
import { searchAdapter } from './support/search.mjs'

const parserPath = process.env.MATRIX_PARSER
const options = { skip: parserPath ? false : 'MATRIX_PARSER is not set' }
const parser = { URL }
if (parserPath) {
  const source = readFileSync(parserPath, 'utf8')
  runInNewContext(source.split('const argument = typeof $argument')[0], parser)
}

test('broken partials are retryable, known empty pages and text-only listings end normally', options, () => {
  const { parsePosts, parseSearchPosts } = parser
  for (const parse of [parsePosts, parseSearchPosts]) {
    assert.equal(parse('<html><body>temporarily unavailable</body></html>'), null)
    assert.equal(parse('<faceplate-loader></faceplate-loader>').length, 0)
  }
  const loader = '<faceplate-loader></faceplate-loader>'
  assert.equal(parsePosts(loader + '<shreddit-post'), null)
  assert.equal(parseSearchPosts(loader + '<search-telemetry-tracker data-th'), null)
  assert.equal(parsePosts('<shreddit-post id="t3_a" post-type="image"'), null)
  assert.equal(parsePosts('<shreddit-post id="t3_a" post-type="text"></shreddit-post>').length, 0)
  assert.equal(parseSearchPosts('<search-telemetry-tracker data-thingid="t3_a">'), null)
  assert.equal(parseSearchPosts('<shreddit-search-no-results></shreddit-search-no-results>').length, 0)
})

test('an unreadable neighbour never discards an already parsed picture', options, () => {
  const item = '<shreddit-post id="t3_a" post-type="image" content-href="https://i.redd.it/moon.jpg"></shreddit-post>'
  const result = parser.parsePosts(item + '<shreddit-post id="t3_b"')
  assert.equal(result.length, 1)
  assert.equal(result[0].data.name, 't3_a')
  const tracker = '<search-telemetry-tracker data-thingid="t3_b"><img src="https://preview.redd.it/moon.jpg"></search-telemetry-tracker>'
  const search = parser.parseSearchPosts(tracker + '<search-telemetry-tracker data-thingid="t3_c">')
  assert.equal(search.length, 1)
  assert.equal(search[0].data.name, 't3_b')
})

test('a successful empty continuation can contain the same loader as a restricted shell', options, () => {
  const shell = '<faceplate-loader name="SubredditFeedPage_abc"></faceplate-loader>'
  const end = '<ac-track data-faceplate-tracking-context="{&quot;action_info&quot;:{&quot;success&quot;:true}}" san="feed|scroll|end"></ac-track>'
  const after = 't3_last'
  assert.equal(parser.parsePosts(shell + end, after).length, 0)
  assert.equal(parser.parsePosts(shell + end), null)
  assert.equal(parser.parsePosts(shell, after), null)
  assert.equal(parser.parsePosts(shell + end.replace('true', 'false'), after), null)
  assert.equal(parser.parsePosts(shell + end.replace('true', '?'), after), null)
  assert.equal(parser.parsePosts(shell + end + '<shreddit-post', after), null)
  assert.equal(parser.parsePosts('<html>' + shell + end + '</html>', after), null)
  assert.equal(parser.parsePosts(shell + end + 'Prove your humanity', after), null)
})

const moon = 'https://www.reddit.com/r/space/search.json?q=moon&sort=best'
const start = moon + '&rm_page=start'
const more = (ref, after = 't3_moon') => moon + '&after=' + after + '&rm_page=' + ref

test('search snapshots with the same last post keep different continuations and explicit ends', options, async () => {
  const firsts = ['first', '', 'third']
  const cursors = []
  const { request } = searchAdapter(cursor => {
    cursors.push(cursor)
    return cursor ? { names: [cursor] } : { names: ['moon'], next: firsts.shift() }
  })
  const first = await request(start)
  const second = await request(start)
  const third = await request(start)
  const next = await request(more(first.data.rm_page))
  assert.equal(next.data.children[0]?.data.name, 't3_first')
  assert.equal((await request(more(second.data.rm_page))).data.children.length, 0)
  assert.equal((await request(more(third.data.rm_page))).data.children[0]?.data.name, 't3_third')
  assert.deepEqual(cursors, [null, null, null, 'first', 'third'])
})

test('search snapshots reject missing or mismatched references and retain readable posts on write failure', options, async () => {
  let calls = 0
  const { request, stored, store } = searchAdapter(cursor => {
    calls++
    return cursor ? { names: [cursor] } : { names: ['moon'], next: 'first' }
  })
  const legacy = await request(moon)
  assert.equal(legacy.data.rm_page, undefined)
  assert.equal((await request(moon + '&after=t3_moon')).data.children[0].data.name, 't3_first')
  const first = await request(start)
  const url = more(first.data.rm_page)
  assert.equal(await request(url.replace('best', 'new')), null)
  assert.equal(await request(more(first.data.rm_page, 't3_other')), null)
  assert.equal(await request(more('start')), null)
  assert.equal(calls, 3)
  const backup = new Map(stored)
  stored.clear()
  assert.equal(await request(url), null)
  assert.equal(calls, 3)
  for (const [key, value] of backup) stored.set(key, value)
  const write = store.write
  for (const fail of [() => false, () => { throw Error('storage unavailable') }]) {
    store.write = fail
    const loaded = await request(start)
    assert.equal(loaded.data.children[0].data.name, 't3_moon')
    assert.equal(loaded.data.rm_page, 'lost')
    assert.equal(await request(more(loaded.data.rm_page)), null)
    const continued = await request(url)
    assert.equal(continued.data.children[0].data.name, 't3_first')
    assert.equal(continued.data.rm_page, 'lost')
    assert.equal(await request(more(continued.data.rm_page, 't3_first')), null)
  }
  store.write = write
  assert.equal((await request(url)).data.children[0].data.name, 't3_first')
})

test('search snapshots accept the last displayed name when the page filters a trailing record', options, async () => {
  const { request } = searchAdapter(cursor => cursor
    ? { names: [cursor] } : { names: ['moon', 'filtered'], next: 'orbit' })
  const first = await request(start)
  assert.equal(first.data.children[1].data.name, 't3_filtered')
  const continuation = await request(more(first.data.rm_page))
  assert.equal(continuation.data.children[0].data.name, 't3_orbit')
})

test('search snapshots keep the retry and its parent when an abandoned continuation arrives last', options, async () => {
  const delayed = Promise.withResolvers()
  const replies = [delayed.promise, { names: ['moon'], next: 'accepted' }]
  const { request } = searchAdapter(cursor => {
    if (!cursor) return { names: ['moon'], next: 'repeat' }
    return cursor === 'repeat' ? replies.shift() : { names: [cursor] }
  })
  const first = await request(start)
  const url = more(first.data.rm_page)
  const late = request(url)
  const retry = await request(url)
  delayed.resolve({ names: ['moon'], next: 'abandoned' })
  await late
  assert.notEqual(retry.data.rm_page, first.data.rm_page)
  const next = await request(more(retry.data.rm_page))
  assert.equal(next.data.children[0].data.name, 't3_accepted')
})

test('search snapshots survive deep paging elsewhere and fail safely after bounded storage is recycled', options, async () => {
  const { request, stored } = searchAdapter(cursor =>
    ({ names: ['moon'], next: String(Number(cursor) + 1) }))
  const first = await request(start)
  const url = more(first.data.rm_page)
  let current = await request(start)
  for (let i = 0; i < 100; i++) current = await request(more(current.data.rm_page))
  assert.equal((await request(url)).data.children[0].data.name, 't3_moon')
  for (let i = 0; i < 62; i++) await request(start)
  assert.ok((await request(url)).data.children.length)
  await request(start)
  assert.equal(await request(url), null)
  assert.ok(stored.size <= 65)
})

test('search snapshots keep the parent and seven newest branches when a slot fills', options, async () => {
  let branches = 0
  const { request } = searchAdapter(cursor => {
    if (!cursor) return { names: ['moon'], next: 'orbit' }
    assert.equal(cursor, 'orbit')
    branches++
    return { names: ['moon'] }
  })
  const parent = await request(start)
  const url = more(parent.data.rm_page)
  const refs = []
  for (let i = 0; i < 8; i++) refs.push((await request(url)).data.rm_page)
  assert.equal(new Set(refs).size, 8)
  assert.equal(await request(more(refs[0])), null)
  for (const ref of refs.slice(1)) {
    const end = await request(more(ref))
    assert.equal(end.data.children.length, 0)
    assert.equal(end.data.rm_page, null)
  }
  assert.equal((await request(url)).data.children[0].data.name, 't3_moon')
  assert.equal(branches, 9)
})
