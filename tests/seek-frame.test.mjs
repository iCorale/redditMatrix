import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { test } from 'node:test'
import { isResumeFrame, watchSeekFrame } from '../src/utils/seekFrame.ts'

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

test('a resumed element rejects queued frame zero on either side of seeked', () => {
  const video = new Video()
  video.currentTime = 5.24
  assert.equal(isResumeFrame(video, 5.24, 0), false)
  video.paused = true
  assert.equal(isResumeFrame(video, 5.24, 5.208), true)
  video.seeking = false
  assert.equal(isResumeFrame(video, 5.24, 0), false)
  assert.equal(isResumeFrame(video, 5.24, 5), true)
  video.paused = false
  video.currentTime = 0.02
  assert.equal(isResumeFrame(video, 5.24, 0), true)
  assert.equal(isResumeFrame(video, 0.02, 0), true)
})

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
