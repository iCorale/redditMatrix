import assert from 'node:assert/strict'
import { readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export const revisions = {
  bare: '原生对照',
  base: process.env.BASE_REVISION || '8e31046',
  trial: process.env.REVISION || 'df2b0c3'
}
export const networks = { normal: '本地', slow: '8 Mbps · 80 ms' }

export function* conditions() {
  for (const engine of ['webkit', 'chromium']) {
    for (const profile of ['normal', 'slow']) {
      for (const version of ['base', 'trial']) {
        const key = [engine, profile, version].join('-')
        yield { engine, profile, version, key }
      }
    }
  }
}

// Nearest rank over individual samples, including the lower median for even counts.
export function quantiles(values) {
  const sorted = values.toSorted((a, b) => a - b)
  return [0.5, 0.95, 1].map(q => sorted[Math.ceil(q * sorted.length) - 1])
}

export function distribution(values) {
  const valid = values.filter(Number.isFinite)
  return valid.length ? quantiles(valid).join('/') : '—'
}

export const link = (path, label = path) => '[' + label + '](' + path + ')'
export const tableRow = cells => '| ' + cells.join(' | ') + ' |'

export function writeReport(dir, name, data, lines, { table = name, indent = 1 } = {}) {
  writeFileSync(join(dir, name + '.json'), JSON.stringify(data, null, indent))
  writeFileSync(join(dir, table + '.md'), lines.join('\n') + '\n')
}

export function clipsFrom(raw, interrupted = false) {
  const clips = []
  for (const [, value] of raw.matchAll(/^CLIP (.*)/gm)) {
    try {
      const { current } = JSON.parse(value)
      assert.ok(current)
      clips.push(current)
    } catch (error) {
      // A killed runner can leave a partial line. Never repair a completed log.
      if (!interrupted) throw error
      break
    }
  }
  return clips
}

export function journey(raw) {
  assert.match(raw, /ℹ fail 0/)
  const clips = clipsFrom(raw)
  assert.equal(clips.length, 8)
  const events = JSON.parse(raw.match(/^EVENTS (.*)/m)[1])
  const summary = JSON.parse(raw.match(/^SWEEPOUT (.*)/m)[1])
  return { clips, events, summary }
}

// Only completed formal journeys belong to the wait and resource breakdowns.
// The sequence report separately includes warm-ups and interrupted attempts.
export function* completedJourneys(dir) {
  for (const name of readdirSync(dir).sort()) {
    const match = name.match(/^((?:webkit|chromium)-(?:normal|slow)-(?:base|trial))-([1-6])\.log$/)
    if (!match) continue
    const [, key, run] = match
    const raw = readFileSync(join(dir, name), 'utf8')
    if (raw.includes('ℹ fail 0')) yield { key, run, ...journey(raw) }
  }
}

// Use the same browser and server clocks in the startup and ordering controls.
export function readStartup(dir, file) {
  const raw = readFileSync(join(dir, file), 'utf8')
  assert.match(raw, /ℹ fail 0/)
  const { media, timing, snapshot, beats, profile, version } = JSON.parse(raw.match(/^STARTUP (.*)/m)[1])
  const { frame, advance } = snapshot.current
  const stamp = (name, rate) => timing.events.find(x => x[1] === name && (!rate || x[4] === rate))?.[0]
  const min = key => Math.min(...media.map(r => r[key]).filter(Number.isFinite))
  const gap = samples =>
    Math.max(...samples.filter(([at, ms]) => at - ms <= advance).map(([, ms]) => ms))
  const visible = timing.events.every(x => x[5] === 'visible')
  return {
    profile,
    version,
    stamp,
    min,
    frame,
    advance,
    visible,
    raf: gap(timing.rafGaps),
    server: gap(beats)
  }
}
