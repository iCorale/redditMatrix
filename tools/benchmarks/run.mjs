import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { closeSync, existsSync, globSync, mkdirSync, mkdtempSync, openSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { plan } from './plan.mjs'

const tools = import.meta.dirname
const scriptPath = name => name === 'experience' ? resolve('tests/browser/experience.mjs') : join(tools, name + '.mjs')
const revisions = { base: '8e31046fc27421257f542467fe7c2a150d40f5ce', trial: 'df2b0c3ac68f022370f32b05a2d53b0c0dbf489a' }
const clip = join(tools, 'fixtures/local-bars-440.mp4')
const environment = {
  ...process.env, NO_COLOR: '1', FORCE_COLOR: undefined, GITHUB_STEP_SUMMARY: undefined, MATRIX_JANK: undefined,
  BASE_REVISION: revisions.base.slice(0, 7), REVISION: revisions.trial.slice(0, 7), SPEED: '1.5', AV_FILE: clip
}

// Only the two published baseline commits are built. Never check them out over user files.
export function build(work, version) {
  const site = join(work, version)
  let cwd = process.cwd()
  if (version !== 'current') {
    const archive = join(work, version + '.tar')
    const src = join(work, 'src-' + version)
    mkdirSync(src)
    execFileSync('git', ['archive', '--output', archive, revisions[version]])
    execFileSync('tar', ['-xf', archive, '-C', src])
    symlinkSync(resolve('node_modules'), join(src, 'node_modules'), 'dir')
    cwd = src
  }
  mkdirSync(site)
  execFileSync(process.execPath, ['scripts/build.mjs', 'pages', site], { cwd, stdio: ['ignore', 'pipe', 'inherit'] })
  return site
}

function comparisonKey() {
  // Never mix partial measurements across tool, runtime or fixture changes.
  const hash = createHash('sha256')
  const files = globSync(['tools/benchmarks/**/*.*', 'tests/browser/*.*', 'tests/support/*.*', 'pnpm-lock.yaml'])
  for (const file of files.sort()) hash.update(file).update('\0').update(readFileSync(file))
  return { revisions, node: process.version, platform: process.platform, arch: process.arch, inputs: hash.digest('hex') }
}

// A skipped, truncated or partially collected batch is never a completed run.
export function complete(job, text) {
  const counts = {
    experience: 6,
    'muted/first-only': 123,
    'muted/target-only': 243,
    'muted/video-bench': 4 * Number(job.env.REPEAT),
    'retention/cycles': 2
  }
  const expected = counts[job.script] ?? 1
  const lines = new Set(text.split('\n'))
  return ['pass ' + expected, 'fail 0', 'skipped 0', 'cancelled 0', 'todo 0'].every(line => lines.has('ℹ ' + line))
}

function measure(out, builds, job) {
  const file = join(out, job.log)
  const attempt = file + '.' + randomUUID()
  if (existsSync(file)) {
    if (complete(job, readFileSync(file, 'utf8'))) return
    renameSync(file, attempt + '.incomplete.failed')
  }
  mkdirSync(dirname(file), { recursive: true })
  // Publish a successful log only after checking the exit status and counts.
  const pending = attempt + '.failed'
  const fd = openSync(pending, 'wx')
  try {
    const args = ['--test', '--test-reporter=spec', scriptPath(job.script)]
    const result = spawnSync(process.execPath, args, {
      stdio: ['ignore', fd, fd],
      env: { ...environment, ...job.env, MATRIX_BROWSER: job.engine, VERSION: job.version,
        MATRIX_TEST_BUILD: builds[job.version] ?? builds.trial, TRIAL_SITE: builds.trial }
    })
    if (result.error) throw result.error
    const log = readFileSync(pending, 'utf8')
    if (result.status !== 0 || !complete(job, log)) throw Error(pending + ' 未通过。\n' + log.slice(-1400))
  } finally {
    closeSync(fd)
  }
  renameSync(pending, file)
}

export function summarize(out, sites) {
  function run(script, args, env = {}) {
    execFileSync(process.execPath, [scriptPath(script), ...args], { stdio: 'inherit', env: { ...environment, ...env } })
  }
  for (const batch of ['serial', 'order']) {
    for (const step of ['summarize', 'waits', 'pressure', 'levels']) run('sound/' + step, [join(out, batch), '6'])
  }
  for (const engine of ['webkit', 'chromium']) run('sound/pairing', [out, 'serial', 'order'], { ENGINE: engine })
  run('sound/combine', [out])
  run('sound/sequence', [out, 'serial', 'order'])
  run('sound/summarize-startup', [join(out, 'startup'), '12'])
  run('sound/summarize-bare', [join(out, 'bare-order'), '6'])
  run('muted/paired-ux', [out])
  for (const batch of ['release', 'reverse']) run('muted/summarize', [join(out, batch)])
  run('muted/paired-video', [out])
  run('muted/compare-grid', [sites.base, sites.trial, join(out, 'target-only.log')])
}

function main() {
  const { positionals, values } = parseArgs({ allowPositionals: true,
    options: { list: { type: 'boolean' }, resume: { type: 'string' } } })
  const mode = positionals.length === 1 ? positionals[0] : undefined
  const jobs = [...plan(mode, process.env.MATRIX_BROWSER)]
  if (values.resume !== undefined && (mode !== 'compare' || !values.resume || values.list)) {
    throw Error('--resume DIR 仅用于继续已中断的 compare')
  }
  if (values.list) {
    for (const job of jobs) console.log(job.log, job.engine, job.version, job.script)
    return
  }
  const out = values.resume ? resolve(values.resume) : mkdtempSync(join(tmpdir(), 'matrix-' + mode + '-'))
  console.log('输出目录', out)
  if (mode === 'compare') {
    const key = comparisonKey()
    const file = join(out, 'comparison.json')
    if (values.resume) assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), key, '对照输入变化，请重新测量')
    else writeFileSync(file, JSON.stringify(key, null, 2) + '\n', { flag: 'wx' })
  }
  const work = mkdtempSync(join(tmpdir(), 'matrix-build-'))
  try {
    const sites = mode === 'compare' ? { base: build(work, 'base'), trial: build(work, 'trial') }
      : { current: process.env.MATRIX_TEST_BUILD || build(work, 'current') }
    for (const [i, job] of jobs.entries()) {
      console.log(`[${i + 1}/${jobs.length}]`, job.engine, job.log)
      measure(out, sites, job)
    }
    if (mode === 'compare') {
      summarize(out, sites)
      const interruptions = globSync(['*.failed', '*/*.failed'], { cwd: out }).sort()
      if (interruptions.length) console.warn('另有 ' + interruptions.length + ' 次中断或失败，请检查', interruptions)
    }
    if (mode === 'retention') execFileSync(process.execPath, [scriptPath('retention/summarize'), out], { stdio: 'inherit' })
    if (mode === 'video') {
      for (const { log } of jobs) {
        const rows = readFileSync(join(out, log), 'utf8').split('\n')
        for (const row of rows) if (/^(VIDEO_BENCH|SWEEPOUT) /.test(row)) console.log(row)
      }
    }
    console.log('结果保存在', out)
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

if (import.meta.main) {
  try {
    main()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
