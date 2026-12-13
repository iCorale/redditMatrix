type WheelActions = {
  markGesture(): void
  next(): void
  prev(): void
  close(gesture: 'wheel'): void
}

export function createWheel({ markGesture, next, prev, close }: WheelActions) {
  let wheelDx = 0
  let wheelDy = 0
  let wheelReady = true
  let wheelTimer: ReturnType<typeof setTimeout> | undefined
  let wheelPeak = 0
  let wheelTrough = Infinity
  let wheelFalling = false
  let wheelKind: 'mouse' | 'pad' | null = null
  let mouseStepAt = -Infinity

  function handle(event: WheelEvent, isZoomed: boolean, draggingTimeline: boolean) {
    if (isZoomed || event.ctrlKey) return
    event.preventDefault()
    if (draggingTimeline) return
    const target = event.target
    if (target instanceof Element && target.closest('button:not(.nav-zone), select, a, .scrub')) return

    if (!wheelKind) wheelKind = isMouseWheel(event) ? 'mouse' : 'pad'
    clearTimeout(wheelTimer)
    wheelTimer = setTimeout(() => {
      wheelDx = 0
      wheelDy = 0
      wheelReady = true
      wheelKind = null
    }, 280)

    // A mouse wheel turns pages, one notch at a time. Only a trackpad swipe closes.
    if (wheelKind === 'mouse') {
      if (Math.abs(event.deltaY) < Math.abs(event.deltaX)) return
      if (event.timeStamp - mouseStepAt < 180) return
      mouseStepAt = event.timeStamp
      markGesture()
      if (event.deltaY > 0) next()
      else prev()
      return
    }

    if (!wheelReady && isNewSwipe(Math.hypot(event.deltaX, event.deltaY))) {
      wheelReady = true
      wheelDx = 0
      wheelDy = 0
    }
    if (!wheelReady) return

    // 先转回手指方向：向右、向下为正。和手机一样，向左是下一张，上下滑都关闭。
    // 只有 Safari 报告是否自然滚动；Chrome 报不出来，按 macOS 默认的自然滚动算。
    const natural = (event as WheelEvent & { webkitDirectionInvertedFromDevice?: boolean }).webkitDirectionInvertedFromDevice ?? true
    const sign = natural ? -1 : 1
    wheelDx += sign * event.deltaX
    wheelDy += sign * event.deltaY
    const absX = Math.abs(wheelDx)
    const absY = Math.abs(wheelDy)
    // 轻拨就能过。48 以下是手指搭上去的抖动，不算滑动。
    if (absX < 48 && absY < 48) return
    const dx = wheelDx
    const dy = wheelDy
    wheelDx = 0
    wheelDy = 0
    wheelReady = false
    wheelPeak = 0
    wheelTrough = Infinity
    wheelFalling = false
    if (absX >= absY) {
      markGesture()
      if (dx < 0) next()
      else prev()
      return
    }
    if (Math.abs(dy) >= 48) {
      markGesture()
      close('wheel')
    }
  }

  /**
   * Decided on the first event of a gesture: a trackpad starts with small
   * deltas, a mouse notch is a whole 120 in `wheelDelta` (or lines in Firefox).
   */
  function isMouseWheel(event: WheelEvent) {
    if (event.deltaMode !== 0) return true
    const notch = (event as WheelEvent & { wheelDeltaY?: number }).wheelDeltaY
    return event.deltaX === 0 && typeof notch === 'number' && notch !== 0 && notch % 120 === 0
  }

  /**
   * Trackpad momentum only decays. Once it has fallen below half its peak, a
   * clear rise again means the finger started a new swipe.
   */
  function isNewSwipe(magnitude: number) {
    if (!wheelFalling) {
      if (magnitude >= wheelPeak) wheelPeak = magnitude
      else if (magnitude < wheelPeak * 0.5) {
        wheelFalling = true
        wheelTrough = magnitude
      }
      return false
    }
    if (magnitude < wheelTrough) {
      wheelTrough = magnitude
      return false
    }
    return magnitude >= wheelTrough * 2 && magnitude >= wheelTrough + 6
  }

  return { handle, destroy: () => clearTimeout(wheelTimer) }
}
