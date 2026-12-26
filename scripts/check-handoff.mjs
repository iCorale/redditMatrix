import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, readlinkSync } from 'node:fs'
import { join } from 'node:path'

function readHandoff(root) {
  const path = join(root, 'reports/handoff.json')
  if (!existsSync(path)) return
  const data = JSON.parse(readFileSync(path, 'utf8'))
  const tasks = data?.tasks
  assert.ok(Array.isArray(tasks) && tasks.length, 'reports/handoff.json 需要至少一项任务')
  const names = tasks.map(task => task?.name)
  assert.ok(names.every(name => typeof name === 'string' && name && name === name.trim()) &&
    new Set(names).size === names.length, '任务名称须非空、无首尾空格且不重复')
  return data
}

// Bind the review to the working files and declared scope. Recording evidence
// or committing the same tree does not change what was actually tested.
export function reviewInputs(root = '.', handoff = readHandoff(root)) {
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' })
  const files = git('ls-files', '-z', '--cached', '--others', '--exclude-standard', '--',
    'src', 'assets', 'tests', 'tools', 'scripts', 'docs', '.github', '.gitignore', 'AGENTS.md', 'README.md',
    'index.html', 'favicon.ico', 'globals.d.ts', 'package.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml',
    'vite.config.ts', 'svelte.config.js', 'tsconfig.json', 'eslint.config.mjs', '.prettierrc', 'deploy.sh')
  const names = handoff?.tasks.map(task => task.name) ?? []
  const hash = createHash('sha256').update(JSON.stringify(names)).update('\0')
  for (const name of files.split('\0').filter(Boolean).sort()) {
    const path = join(root, name)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat) continue
    const mode = stat.isSymbolicLink() ? 'link' : stat.mode & 0o100 ? 'executable' : 'file'
    const content = stat.isSymbolicLink() ? Buffer.from(readlinkSync(path)) : readFileSync(path)
    hash.update(name).update('\0').update(mode).update('\0').update(String(content.length)).update('\0').update(content)
  }
  return hash.digest('hex')
}

function verify(name, entry) {
  assert.equal(entry?.status, 'passed', name + ' 尚未验收')
  assert.ok(typeof entry.evidence === 'string' && entry.evidence.trim() && entry.evidence.trim() !== '—', name + ' 缺少证据')
}

export function checkHandoff(root = '.') {
  const report = readFileSync(join(root, 'reports/review.md'), 'utf8').replaceAll('\r\n', '\n')
  assert.ok(report.startsWith('## Reddit Matrix · 自动检查通过\n'), '审查未结束或有失败项')
  const handoff = readHandoff(root)
  assert.ok(handoff, '缺少 reports/handoff.json，请先记录本次任务和验收范围')
  const inputs = reviewInputs(root, handoff)
  const signatures = report.split('\n').filter(line => line.startsWith('核验输入 '))
  assert.deepEqual(signatures, ['核验输入 `' + inputs + '`'], '没有匹配此版本的完整审查，请核对改动并重跑 pnpm run review')
  for (const task of handoff.tasks) verify(task.name, task)
  verify('独立复核', handoff.independent)
  assert.equal(handoff.independent.input, inputs, '独立复核记录与当前输入不一致，请复核变化')
}

if (import.meta.main) {
  try {
    checkHandoff()
    console.log('工作区与完整审查匹配，本地任务和独立复核记录齐全。真机结果与发布状态需单独核实。')
  } catch (error) {
    console.error('交接待核实，' + error.message)
    process.exitCode = 1
  }
}
