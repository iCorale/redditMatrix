import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { test } from 'node:test'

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
