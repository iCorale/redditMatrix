// Each pending import owns one input window. A new press can start during a
// scroll or vice versa. Only commit once both have settled, or cancel on leave.
export function createOpeningInput(onMovement?: () => void) {
  let y = window.scrollY
  let width = innerWidth
  let frame: number | undefined
  let quiet: ReturnType<typeof setTimeout> | undefined
  let scrollHeld = false
  let releasePress: (() => void) | undefined
  let resume: (() => void) | undefined

  function scrolling() {
    return scrollHeld || frame !== undefined || quiet !== undefined
  }

  function settle() {
    if (releasePress || scrolling()) return
    resume?.()
    resume = undefined
  }

  function hold(input: KeyboardEvent | PointerEvent | TouchEvent, scrollPointer = false) {
    releasePress?.()
    scrollHeld = scrollPointer
    const controller = new AbortController()
    const options = { capture: true, signal: controller.signal }
    let timer: ReturnType<typeof setTimeout> | undefined
    const release = () => {
      controller.abort()
      clearTimeout(timer)
      scrollHeld = false
      releasePress = undefined
      settle()
    }
    releasePress = release

    // Native click can follow up after a microtask checkpoint. Let the
    // existing click handler decide whether the user confirmed the press.
    const afterClick = () => { timer ??= setTimeout(release, 0) }
    if ('touches' in input) {
      // Touch takes over from pointerdown. A pan cancels the pointer well
      // before lift, and the compatibility click can take several tasks.
      // A confirmed tap ends the pending open directly; unclaimed touches
      // (e.g. a long hold) fall back after the gesture click guard.
      const finish = (event: TouchEvent) => {
        if (event.touches.length) return
        timer ??= setTimeout(release, event.type === 'touchcancel' ? 0 : 400)
      }
      window.addEventListener('touchend', finish, options)
      window.addEventListener('touchcancel', finish, options)
    } else if ('pointerId' in input) {
      const id = input.pointerId
      const finish = (event: PointerEvent) => {
        if (event.pointerId !== id) return
        // A slow scrollbar drag can start well past the normal quiet time.
        if (scrollPointer) beginScroll()
        afterClick()
      }
      window.addEventListener('pointerup', finish, options)
      window.addEventListener('pointercancel', finish, options)
    } else {
      window.addEventListener('keyup', event => { if (event.key === ' ') afterClick() }, options)
    }
    window.addEventListener('blur', release, { signal: controller.signal })
    document.addEventListener('visibilitychange', release, options)
  }

  function clearScroll() {
    if (frame !== undefined) cancelAnimationFrame(frame)
    clearTimeout(quiet)
    frame = undefined
    quiet = undefined
  }

  // A busy main thread can delay the first movement. WebKit can even fire
  // scrollend between successive frames of a single PageDown.
  function beginScroll() {
    if (!onMovement) return
    clearScroll()
    width = innerWidth
    frame = requestAnimationFrame(() => {
      frame = undefined
      quiet = setTimeout(() => { quiet = undefined; settle() }, 250)
    })
  }

  function checkScroll() {
    if (y === window.scrollY) return
    // The compositor may move before wheel dispatch. Remember the last
    // observed position, ignoring changes in column layout on rotation.
    y = window.scrollY
    if (!scrolling() || width !== innerWidth) return
    beginScroll()
    onMovement?.()
  }

  function dispose() {
    clearScroll()
    releasePress?.()
    settle()
  }

  async function wait() {
    checkScroll()
    while (releasePress || scrolling()) {
      await new Promise<void>(resolve => { resume = resolve })
    }
  }

  return { events: { hold, beginScroll, checkScroll }, wait, dispose }
}
