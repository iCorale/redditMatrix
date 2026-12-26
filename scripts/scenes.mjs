import { existsSync, readFileSync } from 'node:fs'
import { matchesGlob } from 'node:path'
import ts from 'typescript'
import pkg from '../package.json' with { type: 'json' }

// Unit files are cheap. The browser subset opts in by prefix, e.g. [A4 A7].
// Keep engine assignments in the same place as deploy.sh and the full review.
export const units = {
  A1: ['state', 'listing', 'viewer', 'measurement'],
  A2: ['state', 'feed-scale'],
  A3: ['viewer', 'history', 'measurement'],
  A4: ['viewer', 'listing', 'measurement'],
  A5: ['state', 'photo-fallback', 'jpeg', 'measurement'],
  A6: ['viewer', 'video-source', 'video-scrub', 'seek-frame', 'soundtrack', 'wsola', 'measurement'],
  A7: ['listing', 'state', 'partial'],
  A8: ['history', 'state', 'feed-scale', 'cleanup', 'measurement']
}

const unitPath = name => name === 'jpeg' ? 'tools/jpeg/region.test.mjs' : 'tests/' + name + '.test.mjs'
const engines = new Map()
for (const [engine, command] of [['webkit', 'test:portable'], ['chromium', 'test:rest']]) {
  for (const file of pkg.scripts[command]?.match(/tests\/browser\/\S+\.test\.mjs/g) ?? []) engines.set(file, engine)
}

// Only [A<number> …] is reserved. Other brackets are part of the title.
export function sceneTitle(text, file) {
  const prefix = /^\[(A\d[^\]]*)\]\s*/.exec(text)
  if (!prefix) return { tags: [], name: text }
  const tags = prefix[1].split(' ')
  if (file && tags.some(id => !Object.hasOwn(units, id))) throw Error(file + ' 场景标签无效 [' + prefix[1] + ']')
  return { tags, name: text.slice(prefix[0].length) }
}

// Read the literal part of test titles without executing fixtures or matching
// comments. A parameterized test has one prefix and multiple runtime instances.
export function testTitles(file) {
  const source = ts.createSourceFile(file, readFileSync(file, 'utf8'), ts.ScriptTarget.Latest)
  if (source.parseDiagnostics.length) throw Error('无法解析 ' + file)
  const titles = []
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === 'test' && node.arguments.length) {
      let title = node.arguments[0]
      while (ts.isBinaryExpression(title) && title.operatorToken.kind === ts.SyntaxKind.PlusToken) title = title.left
      if (ts.isTemplateExpression(title)) title = title.head
      if (ts.isStringLiteralLike(title) || ts.isTemplateHead(title)) {
        titles.push(sceneTitle(title.text, file))
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
  return titles
}

export function browserCases() {
  const cases = []
  for (const [file, engine] of engines) {
    for (const { tags, name } of testTitles(file)) if (tags.length) cases.push({ engine, file, tags, name })
  }
  return cases
}

export function plan(ids, cases = browserCases()) {
  if (!ids.length) throw Error('用法 pnpm run check:scene A1 [A2 … A8] [--list]')
  const files = new Set()
  for (const id of ids) {
    if (!Object.hasOwn(units, id)) throw Error('未知场景 ' + id + '，请选择 A1–A8')
    if (!cases.some(item => item.tags.includes(id))) throw Error(id + ' 未匹配浏览器用例')
    for (const file of units[id].map(unitPath)) {
      if (!existsSync(file)) throw Error(id + ' 缺少单元测试 ' + file)
      files.add(file)
    }
  }
  const selected = cases.filter(item => item.tags.some(id => ids.includes(id)))
  return {
    node: [...files],
    webkit: selected.filter(item => item.engine === 'webkit'),
    chromium: selected.filter(item => item.engine === 'chromium')
  }
}

// Hints only. Changes outside known areas must stay visible to the reviewer.
const areas = [
  ['A1', 'assets/discover.json', 'pages/{index,settings}.svelte', 'components/{CancellableList,List,Results,SegmentedChoice}.svelte',
    'components/choice{Indicator,Keyboard}.ts', 'store/{ordering,related,diagnostics}.svelte.ts', 'utils/{search,subreddit}.ts'],
  ['A1 A2', 'components/Navbar.svelte', 'components/navbar/**', 'store/feed.svelte.ts'],
  ['A1 A2 A3 A8', 'pages/_layout.svelte', 'components/Toast.svelte', 'store/toast.svelte.ts'],
  ['A1 A2 A6', 'global.scss', 'styles/**', 'components/{GlassLens.svelte,lensBackdrop.ts}'],
  ['A1 A7', 'store/listing.svelte.ts'],
  ['A1 A7 A8', 'pages/r/**'],
  ['A1 A6 A7', 'utils/api.ts'],
  ['A1 A8', 'store/{persistence,user,theme}.ts', 'store/webValue.svelte.ts', 'utils/{preferences,routes}.ts'],
  ['A1 A4 A6', 'components/lightbox/{*Report*,*Measure*,diagnostic*,measurement*}', 'utils/viewer/{diagnostics,report}.ts'],
  ['A1 A3 A4 A5 A6 A8', 'utils/viewer/deepVisit.ts', 'components/lightbox/Measurement*.svelte'],
  ['A1 A4 A6', 'utils/viewer/videoMetrics.ts'],
  ['A2 A4', 'utils/feed/model.ts'],
  ['A2 A7', 'components/{Grid,ScrollButton}.svelte', 'store/jump.svelte.ts', 'utils/feed/{scheduler,scroll}.ts'],
  ['A2 A3 A8', 'utils/feed/{landing,position,return,visibility}.ts'],
  ['A2 A5', 'components/Card.svelte', 'utils/actions.ts', 'utils/photo/**'],
  ['A1 A3 A4 A5 A6 A7', 'components/lightbox/ViewerToolbar.svelte'],
  ['A3 A4 A6', 'components/lightbox/videoStage.svelte.ts'],
  ['A3 A4 A6 A8', 'components/lightbox/videoLookup.svelte.ts'],
  ['A3 A4 A5 A8', 'components/lightbox/photoStage.svelte.ts'],
  ['A3 A5', 'components/lightbox/diagnosticTools.ts'],
  ['A2 A3 A8', 'components/lightbox/openingInput.ts'],
  ['A3 A4 A8', 'components/lightbox/session.svelte.ts', 'utils/viewer/{modal,transition}.ts'],
  ['A3 A4 A5 A6', 'components/Lightbox.svelte', 'components/lightbox/controls.svelte.ts', 'utils/viewer/{keyboard,gestures,wheel,touch.svelte}.ts'],
  ['A1 A3 A7', 'components/lightbox/{Diagnostics.svelte,hints.svelte.ts,clipboard.ts}'],
  ['A4 A6', 'components/lightbox/{Caption,Navigation,PostInfo}.svelte', 'components/lightbox/hints.svelte.ts',
    'utils/viewer/{mediaScheduler,preload,window,caption}.ts'],
  ['A4 A7', 'utils/viewer/{posts,pager.svelte}.ts'],
  ['A5', 'components/PhotoDetail.svelte', 'utils/viewer/{zoom,photoZoom.svelte}.ts', 'tools/jpeg/**'],
  ['A6', 'components/Video*.svelte', 'components/lightbox/SpeedFeedback.svelte', 'utils/{video*,seekFrame}.ts',
    'utils/viewer/{clip*,audioSession,soundtrack,wsola,playbackRate,videoHold.svelte}.ts'],
  ['A7', 'utils/feed/{paging,retry}.ts'],
  ['A8', 'utils/{history,navigation.svelte}.ts', 'store/visits.ts', 'assets/sw.js']
]

export function recommend(paths) {
  const ids = new Set()
  const tests = []
  const review = []
  for (const path of paths) {
    if (path.endsWith('.md')) continue
    const runner = engines.get(path) ?? (matchesGlob(path, 'tests/*.test.mjs') || path === unitPath('jpeg') ? 'node' : null)
    if (runner && existsSync(path)) {
      tests.push(runner + ' · ' + path)
      continue
    }
    const matches = areas.filter(([, ...patterns]) => patterns.some(pattern =>
      matchesGlob(path, pattern.startsWith('tools/') || pattern.startsWith('assets/') ? pattern : 'src/' + pattern)))
    for (const [labels] of matches) for (const id of labels.split(' ')) ids.add(id)
    if (!matches.length) review.push(path)
  }
  return { ids: [...ids].sort(), tests, review: review.length > 0, other: review }
}
