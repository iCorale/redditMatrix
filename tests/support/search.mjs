import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

// Run the actual listing adapter with local search partials and an isolated store.
export function searchAdapter(upstream) {
  const source = readFileSync(process.env.MATRIX_PARSER, 'utf8')
  const stored = new Map()
  const store = {
    read: key => stored.get(key),
    write(value, key) {
      assert.match(key, /^[a-zA-Z0-9._-]{1,128}$/)
      stored.set(key, value)
      return true
    }
  }
  const parser = { $persistentStore: store }
  runInNewContext(source.split('const argument = typeof $argument')[0], parser)
  parser.fetchListing = async input => {
    const url = new URL(input)
    assert.equal(url.pathname, '/svc/shreddit/r/space/search/')
    assert.equal(url.searchParams.get('q'), 'moon')
    assert.equal(url.searchParams.has('rm_page'), false)
    const page = await upstream(url.searchParams.get('cursor'), url.searchParams.get('sort'))
    if (typeof page === 'number') return { status: page }
    const text = page.names.map(name =>
      '<search-telemetry-tracker data-thingid="t3_' + name + '">{"title":"' + name +
      '"}<img src="https://preview.redd.it/' + name + '.jpg"></search-telemetry-tracker>'
    ).join('') || '<shreddit-search-no-results></shreddit-search-no-results>'
    return { status: 200, text: text + (page.next ? '<a href="?cursor=' + encodeURIComponent(page.next) + '"></a>' : '') }
  }
  return { stored, store, request: url => parser.listingFor(String(url)) }
}
