import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

const exec = promisify(execFile)

test('a deployment runs every browser test file exactly once', async () => {
  const { scripts } = JSON.parse(await readFile('package.json', 'utf8'))
  const listed = (scripts['test:portable'] + ' ' + scripts['test:rest']).match(/\S+\.test\.mjs/g)
  const files = (await readdir('tests/browser')).filter(name => name.endsWith('.test.mjs')).map(name => 'tests/browser/' + name)
  assert.deepEqual(listed.sort(), files.sort())
})

test('an older build cannot publish over a newer Pages deployment', { skip: process.platform === 'win32' }, async t => {
  const root = await mkdtemp(join(tmpdir(), 'matrix-publish-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const source = join(root, 'source')
  const remote = join(root, 'origin.git')
  const bin = join(root, 'bin')
  await mkdir(source)
  await mkdir(bin)
  await copyFile('deploy.sh', join(source, 'deploy.sh'))

  // Use real local Git operations. The older build's test stage runs a second
  // deployment to completion before allowing the older one to continue.
  await writeFile(join(bin, 'node'), '#!/bin/sh\nprintf "%s" "$LABEL" > "$3/index.html"\n', { mode: 0o755 })
  await writeFile(join(bin, 'pnpm'), `#!/bin/sh
set -eu
if [ "$1" = run ] && [ "$2" = test:portable ] && [ "$LABEL" = older ]; then
  LABEL=newer sh deploy.sh
fi
`, { mode: 0o755 })
  const env = {
    PATH: bin + ':' + process.env.PATH, HOME: root, TMPDIR: root,
    GIT_ALLOW_PROTOCOL: 'file', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Test', GIT_COMMITTER_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.invalid', GIT_COMMITTER_EMAIL: 'test@example.invalid'
  }
  const git = async (...args) => (await exec('git', args, { cwd: source, env })).stdout.trim()
  const deploy = LABEL => exec('sh', ['deploy.sh'], { cwd: source, env: { ...env, LABEL } })
  await git('init', '--bare', remote)
  await git('init')
  await git('remote', 'add', 'origin', remote)
  await git('add', 'deploy.sh')
  await git('commit', '-m', 'fixture')
  await deploy('initial')
  await assert.rejects(deploy('older'), /Pages branch changed/)
  assert.equal(await git('-C', remote, 'show', 'pages:index.html'), 'newer')
  await deploy('newer')
  assert.equal(await git('-C', remote, 'rev-list', '--count', 'pages'), '2')
})
