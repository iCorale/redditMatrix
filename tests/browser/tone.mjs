import { readFileSync } from 'node:fs'

const tone = readFileSync('tests/browser/tone.mp4')
export function serveTone(route) {
  const range = route.request().headers().range?.match(/(\d+)-(\d*)/)
  if (!range) return route.fulfill({ body: tone, contentType: 'video/mp4', headers: { 'Access-Control-Allow-Origin': '*' } })
  const start = Number(range[1]), end = Math.min(Number(range[2] || tone.length - 1), tone.length - 1)
  return route.fulfill({ status: 206, contentType: 'video/mp4', body: tone.subarray(start, end + 1),
    headers: { 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${tone.length}` } })
}
