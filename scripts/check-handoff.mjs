import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'

const record = 'reports/handoff.json'
const git = (root, ...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
const digest = content => createHash('sha256').update(content).digest('hex')
const hash = values => digest(JSON.stringify(values))
const filled = value => typeof value === 'string' && value.trim() && value.trim() !== '—'

function validate(data) {
  const tasks = data?.tasks
  assert.ok(Array.isArray(tasks) && tasks.length, record + ' 需要至少一项任务')
  const names = tasks.map(task => task?.name)
  assert.ok(names.every(name => filled(name) && name === name.trim()) &&
    new Set(names).size === names.length, '任务名称须非空、无首尾空格且不重复')
  if (data.base !== undefined) assert.match(data.base, /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/, '起点需用完整提交号')
  if (data.scenes !== undefined) assert.ok(Array.isArray(data.scenes) && data.scenes.every(id => /^A[1-8]$/.test(id)),
    'scenes 需填写 A1–A8 场景数组')
  for (const task of [data, ...tasks]) {
    if (task.requiresParser !== undefined) assert.equal(typeof task.requiresParser, 'boolean', 'requiresParser 需要布尔值')
  }
  return data
}

export function readHandoff(root = '.') {
  const path = join(root, record)
  if (existsSync(path)) return validate(JSON.parse(readFileSync(path, 'utf8')))
}

export function comparisonBase(ref) {
  return ref ?? (process.env.MATRIX_BASE || readHandoff()?.base || 'HEAD')
}

function fileState(root, name) {
  assert.ok(!isAbsolute(name) && !name.split('/').includes('..'), '无效路径')
  const path = join(root, name)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return 'deleted'
  if (stat.isSymbolicLink()) return 'link:' + digest(readlinkSync(path))
  if (!stat.isFile()) return 'other'
  return (stat.mode & 0o100 ? 'executable:' : '') + digest(readFileSync(path))
}

function start(goal, ...names) {
  assert.ok(filled(goal) && names.length, '用法 pnpm run check:handoff --init "目标" "任务一" ["任务二" ...]')
  const base = git('.', 'rev-parse', 'HEAD').trim()
  const list = (...args) => git('.', ...args, '-z').split('\0').filter(Boolean)
  const paths = new Set([...list('diff', '--cached', '--name-only', '--no-renames'),
    ...list('diff', '--name-only', '--no-renames'), ...list('ls-files', '--others', '--exclude-standard')])
  const original = Object.fromEntries([...paths].sort().map(name => [name, fileState('.', name)]))
  const tasks = names.map(name => ({ name, owner: '', scope: '', status: 'pending', input: '', evidence: '' }))
  const independent = { status: 'pending', input: '', evidence: '' }
  const data = validate({ goal, revision: 1, base, original, preserve: [], scenes: [], tasks, independent })
  mkdirSync('reports', { recursive: true })
  writeFileSync(record, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' })
  console.log('已建立 ' + record + '，请补齐保留项、分工与待验证范围。')
}

// Working files are the test inputs. Staging or committing the same bytes
// cannot invalidate the results. Evidence and status are outputs, not inputs.
export function reviewState(root = '.', handoff = readHandoff(root), { includeOptionalParser = false } = {}) {
  const files = git(root, 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'src', 'assets', 'tests', 'tools', 'scripts', 'docs', '.github', '.gitignore', 'AGENTS.md', 'README.md',
    'index.html', 'favicon.ico', 'globals.d.ts', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    'vite.config.ts', 'svelte.config.js', 'tsconfig.json', 'eslint.config.mjs', '.prettierrc', 'deploy.sh')
  const tree = files.split('\0').filter(Boolean).sort().map(name => [name, fileState(root, name)])
  const { goal, revision, base, original, preserve, scenes, tasks = [], requiresParser } = handoff ?? {}
  const common = hash([tree.filter(([, state]) => state !== 'deleted'), base, original, preserve])
  const required = requiresParser || tasks.some(task => task.requiresParser)
  const path = process.env.MATRIX_PARSER
  const parser = (required || includeOptionalParser) && path && existsSync(path) ? digest(readFileSync(path)) : null
  // An explicitly versioned task can survive an unrelated change of intent.
  // Without this declaration the entire request is its scope.
  const inputs = tasks.map(task => hash([common, task.name, task.owner, task.scope, task.revision ?? [goal, revision],
    requiresParser || task.requiresParser ? ['parser', parser] : null]))
  return { input: hash([common, goal, revision, scenes, inputs]), inputs, parser, required }
}

function issue(name, entry, input, independent = false) {
  if (entry?.status !== 'passed') return name + ' 尚未验收'
  if (!filled(entry.evidence)) return name + ' 缺少证据'
  if (entry.input === input) return
  if (independent) return '独立复核记录与当前输入不一致，请复核变化'
  if (!/^[a-f0-9]{64}$/.test(entry.input) || entry.reuse?.input !== input) return name + ' 证据与当前输入不一致'
  if (entry.reuse.from !== entry.input) return name + ' 沿用来源与原证据输入不一致'
  if (!filled(entry.reuse.reason)) return name + ' 需要写明沿用依据'
}

function matches(report, input) {
  const signatures = report.split('\n').filter(line => line.startsWith('核验输入 '))
  return signatures.length === 1 && signatures[0] === '核验输入 `' + input + '`'
}

const passed = '## Reddit Matrix · 自动检查通过\n'
const readReport = root => readFileSync(join(root, 'reports/review.md'), 'utf8').replaceAll('\r\n', '\n')

function status() {
  const data = readHandoff()
  assert.ok(data, '缺少 ' + record)
  const { input, inputs, required, parser } = reviewState('.', data)
  const report = existsSync('reports/review.md') ? readReport('.') : ''
  const original = Object.fromEntries(Object.entries(data.original ?? {}).map(([path, old]) =>
    [path, old === fileState('.', path) ? 'same' : 'changed']))
  const tasks = data.tasks.map((task, i) => {
    const reason = issue(task.name, task, inputs[i])
    const state = task.status !== 'passed' ? task.status ?? 'pending' : reason ? 'stale' : 'passed'
    return { name: task.name, owner: task.owner, scope: task.scope, state, reason, input: inputs[i] }
  })
  const independent = data.independent?.status !== 'passed' ? 'pending'
    : issue('独立复核', data.independent, input, true) ? 'stale' : 'passed'
  const review = report.startsWith(passed) && matches(report, input) ? 'passed' : 'stale'
  console.log(JSON.stringify({ goal: data.goal, revision: data.revision, base: data.base, original, preserve: data.preserve, scenes: data.scenes,
    tasks, review, independent, input, parser: required ? parser ?? '缺少 MATRIX_PARSER' : undefined }, null, 2))
}

export function checkHandoff(root = '.') {
  const report = readReport(root)
  assert.ok(report.startsWith(passed), '审查未结束或有失败项')
  const data = readHandoff(root)
  assert.ok(data, '缺少 ' + record + '，请先记录本次任务和验收范围')
  const { input, inputs, required, parser } = reviewState(root, data)
  assert.ok(!required || parser, '当前任务需要 MATRIX_PARSER')
  assert.ok(matches(report, input), '没有匹配此版本的完整审查，请核对改动并重跑 pnpm run review')
  const issues = data.tasks.map((task, i) => issue(task.name, task, inputs[i]))
  issues.push(issue('独立复核', data.independent, input, true))
  if (issues.some(Boolean)) throw Error(issues.filter(Boolean).join('，'))
}

if (import.meta.main) {
  try {
    const [option, ...args] = process.argv.slice(2)
    if (option === '--init') start(...args)
    else if (option === '--status' && !args.length) status()
    else if (option === undefined) {
      checkHandoff()
      console.log('工作区与完整审查匹配，本地任务和独立复核记录齐全。真机结果与发布状态需单独核实。')
    } else throw Error('用法 pnpm run check:handoff [--init "目标" "任务" ... | --status]')
  } catch (error) {
    console.error('交接待核实，' + error.message)
    process.exitCode = 1
  }
}
