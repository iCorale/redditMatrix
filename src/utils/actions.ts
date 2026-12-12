/**
 * A removed <img> keeps its picture in use until garbage collection, and
 * Safari cannot free the decoded bitmap before then.
 */
export function releaseImage(node: HTMLImageElement) {
  return {
    destroy() {
      // Clearing the source can dispatch an error after teardown. It is
      // unrelated to the next image subscribed to the same URL.
      node.addEventListener('error', ignoreRelease, { capture: true, once: true })
      dropSource(node)
    }
  }
}

function ignoreRelease(event: Event) {
  event.stopImmediatePropagation()
}

export function dropSource(img: HTMLImageElement) {
  img.removeAttribute('srcset')
  // Removing the attribute on a detached image can leave Chromium's
  // viewport listener retaining the node and its entire card after GC.
  img.src = ''
}

export function longpress(
  node: HTMLElement,
  { callback, delay = 700 }: { callback: () => void; delay?: number }
) {
  let pressed = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancelTimer() {
    clearTimeout(timer)
    timer = undefined
  }

  function start(event: TouchEvent) {
    cancelTimer()
    if (event.touches.length !== 1 || (event.target instanceof Element && event.target.closest('button'))) return
    pressed = false
    timer = setTimeout(() => {
      timer = undefined
      pressed = true
      callback()
    }, delay)
  }

  function end(event: TouchEvent) {
    // A compatibility click on release would immediately undo the selection.
    if (pressed && event.cancelable) event.preventDefault()
    pressed = false
    cancelTimer()
  }

  function contextMenu(event: MouseEvent) {
    if (pressed || timer !== undefined) event.preventDefault()
  }

  node.addEventListener('contextmenu', contextMenu)
  node.addEventListener('touchstart', start, { passive: true })
  node.addEventListener('touchmove', cancelTimer, { passive: true })
  node.addEventListener('touchend', end, { passive: false })
  node.addEventListener('touchcancel', end)

  return {
    destroy() {
      cancelTimer()
      node.removeEventListener('contextmenu', contextMenu)
      node.removeEventListener('touchstart', start)
      node.removeEventListener('touchmove', cancelTimer)
      node.removeEventListener('touchend', end)
      node.removeEventListener('touchcancel', end)
    }
  }
}
