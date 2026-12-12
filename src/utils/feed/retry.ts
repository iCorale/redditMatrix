// One wheel gesture produces many events. Only consume it when a request is
// actually issued, and discard motion still in progress when a request ends.
const GESTURE_GAP = 400
const RETRY_GAP = 2000

export function createRetryGate() {
  let gesture = 0
  let wheelAt = -Infinity
  let consumed = 0
  let lastRetry = -Infinity

  function wheel(time: number) {
    if (time - wheelAt > GESTURE_GAP) gesture++
    wheelAt = time
  }

  function take(kind: 'edge' | 'gesture', now: number) {
    if (kind === 'gesture' && consumed === gesture) return false
    if (now - lastRetry < RETRY_GAP) return false
    consumed = gesture
    lastRetry = now
    return true
  }

  return {
    wheel, take,
    touch() { gesture++ },
    finish() { consumed = gesture }
  }
}
