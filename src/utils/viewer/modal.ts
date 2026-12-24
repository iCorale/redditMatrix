// Keep background focus and scrolling stable while a viewer is mounted.
export function lockViewer(overlay: HTMLElement, touch: boolean) {
  const { body } = document
  const y = window.scrollY
  body.appendChild(overlay)
  const inerted = [...body.children].filter(el => el !== overlay && !el.hasAttribute('inert'))
  inerted.forEach(el => el.setAttribute('inert', ''))
  overlay.focus({ preventScroll: true })
  const unlock = touch ? holdScroll(y) : pinBody(y)
  return () => {
    overlay.remove()
    inerted.forEach(el => el.removeAttribute('inert'))
    unlock()
    window.scrollTo(0, y)
  }
}

// A fixed body puts the page back at the top, and iPhone Safari answers by
// expanding its address bar over the photo. The viewer already blocks touch
// scrolling, so only undo what it can't see, such as a status bar tap.
function holdScroll(y: number) {
  const hold = () => { if (window.scrollY !== y) window.scrollTo(0, y) }
  window.addEventListener('scroll', hold)
  return () => window.removeEventListener('scroll', hold)
}

// Wheel, keyboard and scrollbar input can still reach the page on desktop.
function pinBody(y: number) {
  const { style } = document.body
  const { position, top, left, right, width } = style
  Object.assign(style, { position: 'fixed', top: String(-y) + 'px', left: '0', right: '0', width: '100%' })
  return () => { Object.assign(style, { position, top, left, right, width }) }
}
