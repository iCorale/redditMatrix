import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { createModuleServer } from './support/modules.mjs'

let server, createAppHistory, sameVisit, createVisits
before(async () => {
  server = await createModuleServer()
  ;({ createAppHistory, sameVisit } = await server.ssrLoadModule('/src/utils/history.ts'))
  ;({ createVisits } = await server.ssrLoadModule('/src/store/visits.ts'))
})
after(() => server?.close())

function session() {
  const location = new URL('https://app.example/base/r/space/?q=night+sky')
  const entries = [{ state: { existing: true }, href: location.href }]
  const history = {
    get state() { return entries.at(-1).state },
    replaceState(state) { entries.at(-1).state = state },
    pushState(state, _, url) {
      if (url) location.href = url.href
      entries.push({ state, href: location.href })
    },
    back() {
      entries.pop()
      location.href = entries.at(-1).href
    }
  }
  return { entries, history, location, app: createAppHistory({ history, location }, '/base/') }
}

test('the viewer reuses its entry and a stale viewer cannot change a later visit', () => {
  const { app, history, entries } = session()
  const original = app.read()
  assert.equal(app.push(original, '/r/space?q=night%20sky'), undefined)
  assert.equal(history.state.existing, true)
  const viewer = app.viewer()
  viewer.open('first')
  viewer.open('next')
  assert.equal(entries.length, 2)
  assert.ok(sameVisit(app.read(), original))
  assert.equal(viewer.current(), 'next')
  viewer.close()
  assert.equal(entries.length, 1)
  const other = app.push(original, '/r/moon')
  const later = app.push(other, '/r/space?q=night%20sky')
  assert.ok(!sameVisit(original, later))
  app.viewer().open('latest')
  viewer.open('stale')
  viewer.close()
  assert.equal(entries.length, 4)
  assert.equal(history.state.rmLightbox, 'latest')
  assert.equal(history.state.rmFeed, later.entry)
})

test('a throttled history write leaves a usable in-memory visit and viewer', () => {
  const { app, history } = session()
  history.replaceState = history.pushState = () => { throw new Error('throttled') }
  assert.ok(app.read().entry)
  const viewer = app.viewer()
  viewer.open('sky')
  assert.equal(viewer.current(), undefined)
  assert.equal(viewer.sameFeed(), true)
})

test('a denied history push falls back to the target URL without creating a phantom visit', () => {
  const { history, app, entries, location } = session()
  const active = app.read()
  const targets = []
  location.assign = url => targets.push(String(url))
  history.pushState = () => { throw new DOMException('throttled', 'SecurityError') }
  assert.equal(app.push(active, '/r/moon?q=night%20sky'), undefined)
  assert.deepEqual(targets, ['https://app.example/base/r/moon?q=night%20sky'])
  assert.equal(entries.length, 1)
  assert.ok(sameVisit(app.read(), active))
})

test('visits are scoped to the layout, retain six entries and only reuse matching sources', () => {
  const { saveVisit, readVisit } = createVisits()
  const source = { subreddit: 'space', query: '', sort: 'best' }
  const save = id => saveVisit(id, { source, list: { posts: [{ id }] } })
  for (let i = 0; i < 6; i++) save(String(i))
  save('0')
  save('6')
  assert.equal(readVisit('1', 'space', '', false), undefined)
  assert.equal(readVisit('0', 'space', '', false).list.posts[0].id, '0')
  assert.equal(readVisit('6', 'other', '', false), undefined)
  assert.equal(readVisit('new', 'space', '', true).list.posts[0].id, '6')
  assert.equal(createVisits().readVisit('6', 'space', '', false), undefined)
})

test('history positions count pages and viewers but keep replacements in the same slot', () => {
  const { app, history, entries, location } = session()
  const first = app.read()
  assert.equal(history.state.rmPosition, 0)
  assert.equal(history.state.existing, true)
  const viewer = app.viewer()
  viewer.open('one')
  viewer.open('two')
  assert.equal(history.state.rmPosition, 1)
  assert.equal(history.state.rmFeed, first.entry)
  const saved = entries.at(-1)
  viewer.close()
  assert.deepEqual(app.traversal(), { from: 1, to: 0, next: first })
  entries.push(saved)
  assert.deepEqual(app.traversal(), { from: 0, to: 1, next: first })
  assert.equal(viewer.current(), 'two')
  viewer.close()
  app.traversal()
  const home = app.push(first, '/')
  assert.equal(history.state.rmPosition, 1)
  assert.equal(history.state.rmLightbox, undefined)
  const reloaded = createAppHistory({ history, location }, '/base/')
  assert.deepEqual(reloaded.read(), home)
  reloaded.push(home, '/settings')
  assert.equal(history.state.rmPosition, 2)
  history.back()
  history.back()
  assert.deepEqual(reloaded.traversal(), { from: 2, to: 0, next: first })
})
