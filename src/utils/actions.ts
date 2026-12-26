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

// Delegate once per surface. Let native scrolling and pinch gestures begin
// normally, but keep a touch hold from launching the browser's copy menu.
export function guardMediaTouch(node: HTMLElement) {
  if (!navigator.maxTouchPoints && !matchMedia('(any-pointer: coarse)').matches) return
  let touch = matchMedia('(pointer: coarse)').matches
  function remember(event: PointerEvent) {
    touch = event.pointerType === 'touch'
  }
  function prevent(event: Event) {
    if (touch || (event instanceof PointerEvent && event.pointerType === 'touch')) event.preventDefault()
  }
  node.addEventListener('pointerdown', remember, true)
  node.addEventListener('contextmenu', prevent, true)
  node.addEventListener('selectstart', prevent, true)
  node.addEventListener('dragstart', prevent, true)
  return {
    destroy() {
      node.removeEventListener('pointerdown', remember, true)
      node.removeEventListener('contextmenu', prevent, true)
      node.removeEventListener('selectstart', prevent, true)
      node.removeEventListener('dragstart', prevent, true)
    }
  }
}
