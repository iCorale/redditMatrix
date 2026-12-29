import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { fixture, rows } from '../../../tests/browser/fixture.mjs'
import { observePlayback } from './observe.mjs'

export const profile = process.env.PROFILE || 'normal'
export const rate = Number(process.env.SPEED || 1.5)

// All 11 URLs serve the same 14-second local test pattern and quiet 440 Hz tone.
const bytes = readFileSync(
  process.env.AV_FILE || new URL('../fixtures/local-bars-440.mp4', import.meta.url)
)
const slow = profile === 'slow'

async function mediaHost(t, startup) {
  const jobs = new Set(),
    pending = new Set(),
    stats = []
  const server = createServer((req, res) => {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'Range' })
      res.end()
      return
    }
    const match = req.headers.range?.match(/bytes=(\d+)-(\d*)/)
    const start = match ? +match[1] : 0,
      end = match?.[2] ? Math.min(bytes.length, +match[2] + 1) : bytes.length
    if (start >= end) {
      res.writeHead(416, { 'Content-Range': 'bytes */' + bytes.length })
      return res.end()
    }
    const stat = { file: req.url, range: req.headers.range, bytes: 0 }
    if (startup) stat.arrival = Date.now()
    stats.push(stat)
    pending.add(res)
    res.on('close', () => pending.delete(res))
    const job = { at: start, end, res, stat }
    res.on('error', () => jobs.delete(job))
    res.on('close', () => jobs.delete(job))
    setTimeout(
      () => {
        if (res.destroyed) return
        res.writeHead(match ? 206 : 200, {
          'Content-Length': end - start,
          'Cache-Control': 'no-store',
          'Content-Type': 'video/mp4',
          'Accept-Ranges': 'bytes',
          'Timing-Allow-Origin': '*',
          'Access-Control-Allow-Origin': '*',
          ...(match ? { 'Content-Range': 'bytes ' + start + '-' + (end - 1) + '/' + bytes.length } : {})
        })
        if (startup) stat.headers = Date.now()
        res.flushHeaders()
        if (req.method === 'HEAD') return res.end()
        jobs.add(job)
      },
      slow ? 80 : 0
    )
  })
  const beats = []
  let previous = Date.now()
  const timer = setInterval(() => {
    const now = Date.now(),
      ms = Math.min(30, now - previous)
    if (startup) beats.push([now, now - previous])
    previous = now
    const open = [...jobs].filter(j => !j.res.writableNeedDrain)
    // In the slow profile every active response shares 8 Mbps (1,000 bytes/ms).
    if (!open.length) return
    const allowance = slow ? Math.floor((1000 * ms) / open.length) : 250000
    for (const job of open) {
      const n = Math.min(job.end - job.at, allowance)
      if (n > 0) job.res.write(bytes.subarray(job.at, job.at + n))
      job.stat.bytes += n
      job.at += n
      if (startup) {
        job.stat.first ??= now
        for (const kb of [64, 256, 512, 1024, 2048])
          if (job.stat.bytes >= kb * 1024) job.stat['k' + kb] ??= now
      }
      if (job.at === job.end) {
        jobs.delete(job)
        job.res.end()
      }
    }
  }, 10)
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  t.after(() => {
    clearInterval(timer)
    server.close()
    server.closeAllConnections()
  })
  return { origin: 'http://127.0.0.1:' + server.address().port, jobs, stats, pending, beats }
}

export async function soundFixture(t, { startup = false } = {}) {
  const host = await mediaHost(t, startup)
  const { origin } = host
  const clips = Array.from({ length: 11 }, (_, i) => ({
    data: {
      name: 't3_clip' + (i + 1),
      title: 'Test ' + (i + 1),
      width: 540,
      height: 960,
      thumbnail: 'https://images.example/still.svg',
      url: origin + '/' + (i + 1) + '.mp4'
    }
  }))
  const browser = await fixture(t, () => [...clips, ...rows(60)], true)
  const { page } = browser
  await page.setViewportSize({ width: 390, height: 844 })
  await page.emulateMedia({ reducedMotion: 'no-preference' })
  const observed = []
  if (startup) {
    page.on('request', r => {
      if (r.url().startsWith(origin + '/1.mp4'))
        observed.push([Date.now(), 'request', r.headers().range])
    })
    page.on('response', r => {
      if (r.url().startsWith(origin + '/1.mp4')) observed.push([Date.now(), 'response', r.status()])
    })
  }
  await page.route(origin + '/**', route => route.continue())
  await page.addInitScript(observePlayback, startup)
  return { ...browser, ...host, observed }
}
