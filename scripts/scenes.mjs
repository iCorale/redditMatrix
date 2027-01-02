import { existsSync, readFileSync } from 'node:fs'
import { matchesGlob, resolve } from 'node:path'
import ts from 'typescript'
import pkg from '../package.json' with { type: 'json' }

// Unit files are cheap. The browser subset opts in by prefix, e.g. [A4 A7].
// Keep engine assignments in the same place as deploy.sh and the full review.
export const units = {
  A1: ['state', 'listing', 'viewer', 'measurement'],
  A2: ['state', 'feed-scale', 'grid-columns'],
  A3: ['viewer', 'history', 'measurement'],
  A4: ['viewer', 'listing', 'measurement', 'recent'],
  A5: ['state', 'photo-fallback', 'jpeg', 'measurement', 'photo-tools'],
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
    for (const { tags, name } of testTitles(file)) cases.push({ engine, file, tags, name })
  }
  return cases
}

// Only cross-module regressions that must actually run in the selected scenes.
// Check the package's engine assignment, not just the existence of a matching title.
const critical = [
  ['A1 A8', 'webkit', 'web', 'footprint clearing in another tab', 'D33 清除先于旧标签页的迟到写入'],
  ['A2 A3 A4 A8', 'webkit', 'portable', 'footprints keep nonconsecutive album views', 'D33 续看序号与刷过的张数独立'],
  ['A2 A3 A4 A7 A8', 'webkit', 'portable', 'footprint resume cannot replace a selection', 'D33 跨页补图保留本次选择'],
  ['A2 A3 A4 A6', 'webkit', 'portable', 'footprint video dot needs visible playback', 'D33 视频封面和预热不记足迹'],
  ['A1 A8', 'chromium', 'listing', 'old automatic defaults give way', 'D08 忽略旧自动默认值，保留手动排序'],
  ['A1 A3', 'webkit', 'navigation', 'a late refresh cannot interrupt the first viewer import', 'D15 迟到的刷新不能打断首次开图'],
  ['A1 A7 A8', 'webkit', 'navigation', 'search snapshots restore their own next page', 'D06、D18 同词搜索各自延续原列表'],
  ['A2 A7', 'chromium', 'interactions', 'UX short local jumps', 'D04 短列表往返两端不多取一页'],
  ['A2 A3 A7', 'webkit', 'resilience', 'a new wheel owns the return', 'D06 滚动接管返回，斜滑不误重试'],
  ['A3 A4 A5', 'webkit', 'portable', 'releasing a zoom button', 'D14 图片工具的旧按压不能放大新图'],
  ['A3 A4 A6', 'webkit', 'lightbox', 'video surface press stays', 'D26 换帖后松手不能误暂停'],
  ['A4 A7', 'webkit', 'portable', 'a pending page shows the lightbox spinner', 'D03 仅末帖等待时转圈，失败后停止'],
  ['A4 A7', 'webkit', 'portable', 'touch gallery never retries a failed page', 'D03、D05 横滑不重试，上滑沿用原游标重试一次'],
  ['A4 A6', 'webkit', 'portable', 'a visible error cover survives departure', 'D13 播放出错后拖走再返回，保留离场封面']
]

function validateScene(id) {
  if (!Object.hasOwn(units, id)) throw Error('未知场景 ' + id + '，请选择 A1–A8')
}

export function plan(ids, cases = browserCases()) {
  if (!ids.length) throw Error('用法 pnpm run check:scene A1 [A2 … A8] [--list]')
  const files = new Set()
  for (const id of ids) {
    validateScene(id)
    if (!cases.some(item => item.tags.includes(id))) throw Error(id + ' 未匹配浏览器用例')
    for (const file of units[id].map(unitPath)) {
      if (!existsSync(file)) throw Error(id + ' 缺少单元测试 ' + file)
      files.add(file)
    }
  }
  const required = new Map()
  for (const [labels, engine, suite, prefix, behavior] of critical) {
    const tags = labels.split(' ')
    if (!tags.some(id => ids.includes(id))) continue
    const file = 'tests/browser/' + suite + '.test.mjs'
    const label = file + ' · [' + labels + '] ' + prefix
    const matches = cases.filter(item => item.file === file && item.name.startsWith(prefix))
    if (!matches.length) throw Error('缺少关键用例 ' + label)
    if (matches.length > 1) throw Error('关键用例前缀有歧义 ' + label)
    const [item] = matches
    if (item.engine !== engine) throw Error('关键用例内核应为 ' + engine + ' · ' + label)
    if (!tags.every(id => item.tags.includes(id))) throw Error('关键用例标签不全 ' + label)
    required.set(item, behavior)
  }
  const selected = cases.filter(item => item.tags.some(id => ids.includes(id)))
    .map(item => required.has(item) ? { ...item, required: required.get(item) } : item)
  return {
    node: [...files],
    webkit: selected.filter(item => item.engine === 'webkit'),
    chromium: selected.filter(item => item.engine === 'chromium')
  }
}

// One engine per tracker. Use the same file/title prefixes as --list. A template
// can yield many events, and another file can contain the same title.
export function criticalTracker(cases) {
  const patterns = cases.map(item => new RegExp('^\\[' + item.tags.join(' ') + '\\]\\s*' + RegExp.escape(item.name)))
  const required = cases.flatMap((item, i) => item.required
    ? [{ item, pattern: patterns[i], passed: 0, skipped: 0, failed: 0 }] : [])
  function record(result, status) {
    for (const row of required) {
      if (resolve(row.item.file) === result.file && row.pattern.test(result.name)) row[status]++
    }
  }
  return { patterns, required, record }
}

// Hints only. Changes outside known areas must stay visible to the reviewer.
const areas = [
  ['A1', 'pages/{index,settings}.svelte', 'components/{CancellableList,List,Results,SegmentedChoice}.svelte',
    'components/choice{Indicator,Keyboard}.ts', 'store/{ordering,related,diagnostics}.svelte.ts', 'utils/{search,subreddit}.ts'],
  ['A1 A2', 'components/Navbar.svelte', 'components/navbar/**', 'store/feed.svelte.ts'],
  ['A1 A2 A3 A8', 'pages/_layout.svelte', 'components/Toast.svelte', 'store/toast.svelte.ts'],
  ['A1 A2 A6', 'global.scss', 'styles/**', 'components/{GlassLens.svelte,lensBackdrop.ts}'],
  ['A1 A7', 'store/listing.svelte.ts'],
  ['A1 A7 A8', 'pages/r/**', 'tests/support/search.mjs'],
  ['A1 A6 A7', 'utils/api.ts'],
  ['A1 A8', 'store/{persistence,user,theme}.ts', 'store/webValue.svelte.ts', 'utils/{preferences,routes}.ts'],
  ['A1 A4 A6', 'components/lightbox/{*Report*,*Measure*,diagnostic*,measurement*}', 'utils/viewer/{diagnostics,report}.ts'],
  ['A1 A3 A4 A5 A6 A8', 'utils/viewer/deepVisit.ts', 'components/lightbox/Measurement*.svelte'],
  ['A1 A4 A6', 'utils/viewer/{videoMetrics,videoTrace}.ts'],
  ['A1 A8', 'components/FootprintSetting.svelte', 'store/footprintDatabase.ts', 'store/footprints.svelte.ts'],
  ['A2 A3 A4 A6 A7 A8', 'components/footprintVisit.svelte.ts'],
  ['A1 A2 A4', 'store/columns.svelte.ts'],
  ['A1 A5', 'components/PhotoBackdropSetting.svelte', 'store/backdrop.svelte.ts'],
  ['A3 A4 A7 A8', 'components/lightbox/{Picker.svelte,photoPicker.svelte.ts,pickerPhotos.ts}', 'utils/viewer/recent.ts'],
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
  ['A5', 'components/PhotoDetail.svelte', 'components/lightbox/PhotoTools.svelte', 'utils/viewer/{zoom,photoZoom.svelte}.ts', 'tools/jpeg/**'],
  ['A6', 'components/Video*.svelte', 'components/lightbox/SpeedFeedback.svelte', 'utils/{video*,seekFrame}.ts',
    'utils/viewer/{clip*,audioSession,soundtrack,wsola,playback,playbackRate,videoHold.svelte}.ts'],
  ['A7', 'utils/feed/{paging,retry}.ts'],
  ['A8', 'utils/{history,navigation.svelte}.ts', 'store/visits.ts', 'assets/sw.js']
]

export function recommend(paths, intent = [], handoff = []) {
  const ids = new Set([...intent, ...handoff])
  for (const id of ids) validateScene(id)
  const reasons = []
  if (intent.length) reasons.push('用户指定 → ' + [...new Set(intent)].join(' '))
  if (handoff.length) reasons.push('交接记录 → ' + [...new Set(handoff)].join(' '))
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
      matchesGlob(path, /^(tools|assets|tests)\//.test(pattern) ? pattern : 'src/' + pattern)))
    const related = new Set(matches.flatMap(([labels]) => labels.split(' ')))
    for (const id of related) ids.add(id)
    if (related.size) reasons.push(path + ' → ' + [...related].sort().join(' '))
    else review.push(path)
  }
  return { ids: [...ids].sort(), reasons, tests, review: review.length > 0, other: review }
}
