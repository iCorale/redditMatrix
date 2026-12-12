/**
 * A removed <img> keeps its picture in use until garbage collection, and
 * Safari cannot free the decoded bitmap before then.
 */
export function releaseImage(node: HTMLImageElement) {
  return {
    destroy() {
      dropSource(node)
    }
  }
}

export function dropSource(img: HTMLImageElement) {
  img.removeAttribute('srcset')
  img.removeAttribute('src')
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
