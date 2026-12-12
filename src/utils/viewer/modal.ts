// Keep background focus and scrolling stable while a viewer is mounted.
export function lockViewer(overlay: HTMLElement) {
  const { body } = document
  const y = window.scrollY
  const { position, top, left, right, width } = body.style
  body.appendChild(overlay)
  const inerted = [...body.children].filter(el => el !== overlay && !el.hasAttribute('inert'))
  inerted.forEach(el => el.setAttribute('inert', ''))
  overlay.focus({ preventScroll: true })
  Object.assign(body.style, { position: 'fixed', top: String(-y) + 'px', left: '0', right: '0', width: '100%' })
  return () => {
    overlay.remove()
    inerted.forEach(el => el.removeAttribute('inert'))
    Object.assign(body.style, { position, top, left, right, width })
    window.scrollTo(0, y)
  }
}
