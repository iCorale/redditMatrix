import { execFileSync } from 'node:child_process'
import { appendFileSync, lstatSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { comparisonBase } from './check-handoff.mjs'
import { sceneTitle } from './scenes.mjs'

export { comparisonBase }

function git(...args) {
  return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
}

const files = (...args) => git(...args).split('\0').filter(Boolean)
const clean = value => value.replace(/[`\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '�')
const budget = '预算或基线变更'
const skipped = '新增或变更 skip / only / todo'
const checks = '检查流程变更'

export function changedFiles(ref = comparisonBase()) {
  if (!ref || ref.startsWith('-')) throw Error('请指定有效的 Git 基准版本')
  const base = git('rev-parse', '--verify', '--end-of-options', ref + '^{commit}').trim()
  // A local restore can mask a staged deletion, even after git rm.
  const diff = (...args) => files('diff', '--name-only', '--no-renames', '-z', ...args, '--')
  const staged = diff('--cached', base)
  const local = new Set([...diff(), ...files('ls-files', '--others', '--exclude-standard', '-z')])
  return { base, paths: [...new Set([...staged, ...local])], partial: staged.filter(path => local.has(path)) }
}

function commands(source) {
  const scripts = JSON.parse(source ?? '{}').scripts ?? {}
  return JSON.stringify(Object.entries(scripts).filter(([key]) =>
    /^(build|deploy|review|check|test|lint|validate|format|report)(:|$)/.test(key)).sort())
}

// Read the syntax without executing any test or loading code from the base revision.
// Match occurrences within a test, so reordering is quiet and duplicate checks count.
function collect(path, source, entries) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest)
  if (file.parseDiagnostics.length) throw Error('无法解析 ' + path)
  const testFile = !path.startsWith('src/')
  // Match the two test globs and the explicit JPEG suite in package.json.
  const discovered = /^(?:tests\/(?:browser\/)?[^/]+\.test\.mjs|tools\/jpeg\/region\.test\.mjs)$/.test(path)
  const printer = ts.createPrinter({ removeComments: true })
  const print = node => printer.printNode(ts.EmitHint.Unspecified, node, file)
  function visit(node, title = '') {
    function add(group, value) {
      const key = JSON.stringify([discovered, group, title, value])
      const locations = entries.get(key) ?? []
      locations.push({ group, path, line: file.getLineAndCharacterOfPosition(node.getStart(file)).line + 1 })
      entries.set(key, locations)
    }
    if (ts.isVariableDeclaration(node) && /^(MAX_\w+|[A-Z_]+_(?:LIMIT|BYTES|PIXELS)|RETAIN_POSTS|GRID_LONG_EDGE|pixelBudget)$/.test(node.name.getText(file))) {
      add(budget, print(node))
    }
    if (testFile && ts.isCallExpression(node)) {
      const call = node.expression.getText(file)
      if (/^(?:test|it|describe|t\.test)(?:\.(?:skip|only|todo))?$/.test(call) && node.arguments.length) {
        const name = node.arguments[0]
        // Computed names such as 'gallery at ' + width retain their opening quote.
        const literal = ts.isStringLiteralLike(name)
        const text = literal ? name.text : print(name)
        const quote = !literal && /^['"`]/.test(text) ? text[0] : ''
        const parsed = sceneTitle(text.slice(quote.length))
        title += '/' + quote + parsed.name
        add('测试删除或改名', title)
        for (const tag of parsed.tags) add('场景标签移除', tag)
      }
      if (/^(?:t\.)?assert(?:\.|$)/.test(call)) add('断言删除或修改，可能弱化', print(node))
      // Browser tests also verify a visible outcome by waiting for it.
      if ((path.startsWith('tests/browser/') || path.startsWith('tools/benchmarks/')) && (call === 'checkPixels' ||
        /\.waitFor(?:Function|Selector|Request|Response|URL|LoadState)?$/.test(call))) {
        add('浏览器验证条件删除或修改', print(node))
      }
      if (/^(?:test|it|describe|t|t\.test)\.(skip|only|todo)$/.test(call)) add(skipped, call)
    } else if (testFile && (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node)) &&
      /^(skip|only|todo)$/.test(node.name.text)) {
      if (!node.initializer || (node.initializer.kind !== ts.SyntaxKind.FalseKeyword && !ts.isNumericLiteral(node.initializer))) {
        add(skipped, print(node))
      }
    }
    ts.forEachChild(node, child => visit(child, title))
  }
  visit(file)
}

function compare(paths, original, read, flag) {
  const before = new Map(), after = new Map()
  for (const path of paths) {
    if (path.startsWith('tools/benchmarks/') || /^(docs\/BASELINE\.md|scripts\/(size-baseline\.json|report-(size|coverage)\.mjs))$/.test(path)) flag(budget, path)
    if (/^(AGENTS|docs\/(UX|DESIGN|ACCEPTANCE|DECISIONS|SURGE))\.md$/.test(path)) flag('产品行为约定文件有变动', path)
    if (/^(scripts\/(build|review|failures|scenes|check-[\w-]+)\.mjs|\.github\/workflows\/tests\.yml|deploy\.sh)$/.test(path)) flag(checks, path)
    if (!/^(?:(?:tests|tools\/benchmarks)\/.+\.mjs|tools\/jpeg\/.+\.test\.mjs|src\/.+\.ts|package\.json)$/s.test(path)) continue
    const old = original(path)
    const current = read(path)
    if (path === 'package.json') {
      if (commands(old) !== commands(current)) flag(checks, path)
    } else {
      if (old) collect(path, old, before)
      if (current) collect(path, current, after)
    }
  }
  for (const [left, right] of [[before, after], [after, before]]) {
    for (const [key, entries] of left) {
      for (const { group, path, line } of entries.slice(right.get(key)?.length ?? 0)) {
        if (group === budget) flag(group, path)
        else if (left === after ? group === skipped : group !== skipped) flag(group, path, line)
      }
    }
  }
}

function review(args) {
  if (args.length && (args.length !== 2 || args[0] !== '--base')) {
    throw Error('用法 node scripts/check-standards.mjs [--base REF]')
  }
  const { base, paths, partial } = changedFiles(args[1])
  const tracked = new Set(files('ls-tree', '-r', '-z', '--name-only', base))
  const original = path => tracked.has(path) ? git('cat-file', 'blob', base + ':' + path) : undefined
  const findings = new Map()
  function flag(group, path, line) {
    if (!findings.has(group)) findings.set(group, new Map())
    const groupFiles = findings.get(group)
    if (!groupFiles.has(path)) groupFiles.set(path, new Set())
    if (line) groupFiles.get(path).add(line)
  }
  compare(paths, original, path => lstatSync(path, { throwIfNoEntry: false })?.isFile() ? readFileSync(path, 'utf8') : undefined, flag)
  if (partial.length) {
    const index = new Set(files('ls-files', '--cached', '-z'))
    compare(partial, original, path => index.has(path) ? git('cat-file', 'blob', ':0:' + path) : undefined,
      (group, path, line) => flag('暂存区 · ' + group, path, line))
  }
  const lines = ['### 验收标准变更提示 · 相对 ' + base.slice(0, 10), '']
  for (const [group, items] of findings) {
    const list = [...items].map(([path, numbers]) => {
      const suffix = numbers.size ? ':' + [...numbers].slice(0, 4).join(',') + (numbers.size > 4 ? '…' : '') : ''
      return '`' + clean(path) + suffix + '`'
    })
    lines.push('- **' + group + '** ' + list.join('、'))
  }
  if (findings.size) lines.push('', '请核对实际差异。验收标准改变时说明依据并独立复核。移除或修改的测试和条件标注基准版本行号。')
  else lines.push('未发现匹配的验收标准变更。')
  return lines.join('\n') + '\n\n自动提示不阻断授权变更，无法替代语义复核。\n'
}

if (import.meta.main) {
  try {
    const report = review(process.argv.slice(2))
    process.stdout.write(report)
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, report)
  } catch (error) {
    console.error('验收标准检查失败，' + clean(error.message))
    process.exitCode = 1
  }
}
