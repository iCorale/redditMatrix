import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import { transformWithEsbuild } from 'vite'

const file = new URL('../src/utils/seekFrame.ts', import.meta.url)
const { code } = await transformWithEsbuild(await readFile(file, 'utf8'), file.pathname)
const { watchSeekFrame } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'))

class Video extends EventTarget {
  seeking = true
  paused = false
  HAVE_CURRENT_DATA = 2
  readyState = 2
  requestVideoFrameCallback(callback) { this.frame = callback; return 1 }
  cancelVideoFrameCallback() { this.frame = undefined }
  present(mediaTime, presentationTime) {
    const callback = this.frame
    this.frame = undefined
    callback(0, { mediaTime, presentationTime })
  }
}

test('a completed seek holds the target until a new frame is presented', async () => {
  const video = new Video(), events = []
  watchSeekFrame(video, 8, () => events.push('waiting'), () => events.push('ready'))
  video.seeking = false
  video.dispatchEvent(new Event('seeked'))
  video.present(2, 0)
  assert.deepEqual(events, [])
  await wait(320)
  assert.deepEqual(events, ['waiting'])
  video.present(8, performance.now())
  assert.deepEqual(events, ['waiting', 'ready'])
  assert.equal(video.frame, undefined)
})

test('replacing a seek ignores late events and the previous waiting timer', async () => {
  const video = new Video(), events = []
  const cancel = watchSeekFrame(video, 5, () => events.push('old waiting'), () => events.push('old ready'))
  const oldFrame = video.frame
  cancel()
  watchSeekFrame(video, 12, () => events.push('waiting'), () => events.push('ready'))
  oldFrame(0, { mediaTime: 5, presentationTime: performance.now() })
  video.seeking = false
  video.present(12, performance.now())
  await wait(320)
  assert.deepEqual(events, ['ready'])
})
