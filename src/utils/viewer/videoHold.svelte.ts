import { on } from 'svelte/events'

type Point = { clientX: number; clientY: number }
const HOLD_MS = 280
const SLOP = 18

export function createVideoHold(
  action: () => 'boost' | 'reset' | undefined,
  claim: () => void, lock: () => void, reset: () => void, tap: (point: Point) => void
) {
  let active = $state(false)
  let resetting = $state(false)
  let progress = $state(0)
  // Feedback is local to the gesture. The lightbox owns the playback rate.
  let confirmed = $state(false)
  let origin: Point | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel() {
    clearTimeout(timer)
    confirmed = false
    origin = undefined
    if (active || resetting) claim()
    resetting = false
    active = false
    progress = 0
  }

  function start(point: Point) {
    cancel()
    origin = { clientX: point.clientX, clientY: point.clientY }
    const intent = action()
    if (!intent) return
    timer = setTimeout(() => {
      if (!origin || action() !== intent) return
      claim()
      if (intent === 'reset') {
        resetting = true
        reset()
      } else active = true
    }, HOLD_MS)
  }

  function move(point: Point) {
    if (!origin || resetting) return
    const dy = point.clientY - origin.clientY
    if (active) {
      const distance = Math.min(64, Math.max(24, (innerHeight - origin.clientY) * 0.75))
      progress = Math.max(0, Math.min(1, dy / distance))
    } else if (Math.hypot(point.clientX - origin.clientX, dy) > SLOP) cancel()
  }

  function finish(point: Point, touch: boolean) {
    move(point)
    const complete = active && progress === 1
    if (!active && !resetting && origin && touch) tap(point)
    cancel()
    if (complete) {
      lock()
      confirmed = true
      timer = setTimeout(() => { confirmed = false }, 800)
    }
  }

  function gestures(node: HTMLElement) {
    let pointer: number | undefined
    const prevent = (e: Event) => e.preventDefault()
    // Keep native video callouts and selection out of the gesture surface.
    // Cancelling touchstart also suppresses its synthetic click. Handle the
    // short tap here, and let ordinary swipes bubble to the lightbox.
    const off = [
      on(node, 'contextmenu', prevent),
      on(node, 'selectstart', prevent),
      on(window, 'touchstart', e => {
        if (e.touches.length > 1) cancel()
      }, { capture: true, passive: true }),
      on(node, 'touchstart', e => {
        if (e.cancelable) e.preventDefault()
        pointer = undefined
        if (e.touches.length === 1) start(e.touches[0])
        else cancel()
      }, { passive: false }),
      on(node, 'touchmove', e => {
        if (e.touches.length === 1) move(e.touches[0])
        else cancel()
      }),
      on(node, 'touchend', e => {
        // A fast second tap can arrive before Chrome honors touchstart prevention.
        // Suppress the compatibility click before restoring controls under the finger.
        if (e.cancelable) e.preventDefault()
        if (!e.touches.length && e.changedTouches.length === 1) finish(e.changedTouches[0], true)
        else cancel()
      }, { passive: false }),
      on(node, 'touchcancel', cancel),
      on(node, 'pointerdown', e => {
        if (e.pointerType === 'touch' || e.button !== 0 || !e.isPrimary) return
        pointer = e.pointerId
        start(e)
      }),
      on(window, 'pointermove', e => { if (e.pointerId === pointer) move(e) }),
      on(window, 'pointerup', e => {
        if (e.pointerId !== pointer) return
        pointer = undefined
        finish(e, false)
      }),
      on(window, 'pointercancel', e => { if (e.pointerId === pointer) cancel() }),
      on(window, 'blur', cancel),
      on(document, 'visibilitychange', cancel),
      on(node, 'click', tap)
    ]
    return { destroy() { cancel(); off.forEach(remove => remove()) } }
  }

  return {
    gestures, cancel,
    get active() { return active },
    get resetting() { return resetting },
    get progress() { return progress },
    get confirmed() { return confirmed }
  }
}
