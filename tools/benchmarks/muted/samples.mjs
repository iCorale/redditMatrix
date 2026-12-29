import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

export const labels = { off: '关闭', brief: '简报', expanded: '展开', deep: '深度' }
export const versions = ['base', 'trial']

// Keep the six groups separate until selecting by run order. Group zero is warm-up.
export function readGroups(dir, suite, version) {
  return Array.from({ length: 6 }, (_, i) => {
    const file = join(dir, `${suite}-${version}-${i + 1}.log`)
    const log = readFileSync(file, 'utf8')
    assert.match(log, /^ℹ fail 0$/m, file)
    if (suite === 'ux') {
      const match = log.match(/MATRIX_UX_SAMPLES (\[.*\])/)
      assert.ok(match, file)
      const samples = JSON.parse(match[1])
      assert.equal(samples.length, 5, file)
      return samples
    }

    assert.match(log, /^ℹ pass 20$/m, file)
    assert.match(log, /^ℹ skipped 0$/m, file)
    const samples = [...log.matchAll(/^VIDEO_BENCH (\{.*\})/gm)].map(match => JSON.parse(match[1]))
    assert.equal(samples.length, 20, file)
    for (const mode of Object.keys(labels)) {
      assert.equal(samples.filter(sample => sample.mode === mode).length, 5, file)
    }
    return samples
  })
}

export function readPair(root, suite) {
  return versions.map(version => ['release', 'reverse'].map(round =>
    readGroups(join(root, round), suite, version)))
}

// In release the base build runs first for cycles 1, 3, 5. Reverse swaps the order.
export function firstBuild(rounds, build) {
  return rounds.flatMap((groups, round) =>
    groups.filter((_, i) => (i % 2 === round) === (build === 'base')))
}

export function percentiles(values) {
  const sorted = values.slice().sort((a, b) => a - b)
  assert.ok(sorted.length && sorted.every(value => Number.isFinite(value) && value >= 0))
  return [0.5, 0.95, 1].map(q => sorted[Math.ceil(sorted.length * q) - 1])
}

export function rounded(values) {
  return percentiles(values).map(value => Math.round(value * 10) / 10)
}

export function scriptName(request) {
  return new URL(request.url()).pathname.split('/').pop().replace(/-[\w-]{8}\.js$/, '')
}
