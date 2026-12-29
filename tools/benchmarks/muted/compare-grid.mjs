import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const [before, after, log] = process.argv.slice(2)
const match = readFileSync(log, 'utf8').match(/^(?:TARGET|COLD)_SCRIPTS (.*)/m)
assert.ok(match, 'No grid script list in ' + log)
const files = JSON.parse(match[1])

// Strip only the hash in asset filenames referenced by this build.
const strip = file => file.replace(/-[\w-]{8}(?=\.[a-z\d]+$)/, '')
function load(root) {
  const names = readdirSync(join(root, 'assets'))
  return files.map(key => {
    const matches = names.filter(name => strip(name) === key + '.js')
    assert.equal(matches.length, 1, key + ' in ' + root)
    const [file] = matches
    const raw = readFileSync(join(root, 'assets', file), 'utf8')
    const source = names.reduce((text, ref) => text.replaceAll(ref, strip(ref)), raw)
    return { file, source }
  })
}

const base = load(before)
const trial = load(after)
for (const [i, first] of base.entries()) {
  const second = trial[i]
  const same = first.source === second.source
  const status = same ? 'same after replacing local asset references' : 'different'
  console.log(first.file, second.file, status, first.source.length, second.source.length)
  if (!same) {
    let offset = 0
    while (first.source[offset] === second.source[offset]) offset++
    console.log('First difference', offset)
  }
}
