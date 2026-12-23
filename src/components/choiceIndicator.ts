import { lens } from './GlassLens.svelte'

// Read committed selection only. Scrolling, pointer capture, focus and
// submitting a choice remain entirely under the original controls.
export function indicator(face: HTMLElement) {
  const row = face.parentElement!
  // On WebKit the header already owns the image crop. Never duplicate
  // the feed or the labels to refract a nested selection.
  const release = CSS.supports('backdrop-filter: url(#lens)') &&
    !CSS.supports('-webkit-backdrop-filter', 'blur(1px)') ? lens(face) : undefined
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  let current: HTMLElement | undefined
  let left = 0
  let width = 0
  let motions: Animation[] = []
  const stop = () => motions.forEach(motion => motion.cancel())

  function align() {
    const next = row.querySelector<HTMLElement>('[aria-selected=true], [aria-checked=true]')
    if (!next) return
    const target = next.getBoundingClientRect()
    const x = next.offsetLeft
    if (current === next && left === x && width === target.width) return
    const start = current && current !== next && !reduced.matches ? face.getBoundingClientRect() : null
    const lift = getComputedStyle(face).getPropertyValue('--choice-lift')
    current = next
    stop()
    left = x
    width = target.width
    face.style.left = left + 'px'
    face.style.width = width + 'px'
    if (!start?.width || !target.width) return

    // Animate the two edges together. A reversal starts at the rendered
    // bounds, even if the previous selection was still stretching.
    const dx = start.left + start.width / 2 - target.left - target.width / 2
    const ratio = start.width / target.width
    const height = face.offsetHeight
    // Swell while landing, then drop. The scrolling row clips anything
    // taller, so leave room for the shadow. Travel keeps its own curve and
    // never pauses between the stages of the squash.
    const hop = Math.min(1.3, (row.offsetHeight - 2) / height)
    // The custom property needs the main thread. Animate it separately so
    // the compositor keeps the movement smooth while a new list renders.
    motions = [face.animate([
      { offset: 0, translate: dx + 'px', easing: 'cubic-bezier(.3,.2,.3,1)' },
      { offset: 0, scale: `${ratio} ${start.height / height}` },
      { offset: 0.25, scale: `${(1 + ratio) * 0.6} ${(1 + hop) / 2}`, easing: 'ease-out' },
      { offset: 0.5, scale: '1.03 ' + hop, easing: 'ease-in-out' },
      { offset: 0.6, translate: '0px' },
      { offset: 0.8, scale: '1 0.95', easing: 'ease-in-out' },
      { offset: 1, scale: '1 1' }
    ], 460), face.animate({ '--choice-lift': [lift, '1', '1', '0'], offset: [0, 0.25, 0.5, 1] }, 460)]
  }

  const changes = new MutationObserver(align)
  changes.observe(row, { subtree: true, attributeFilter: ['aria-selected', 'aria-checked'] })
  const sizes = new ResizeObserver(align)
  for (const button of row.querySelectorAll('button')) sizes.observe(button)
  sizes.observe(row)
  reduced.addEventListener('change', stop)
  align()
  return () => {
    release?.()
    changes.disconnect()
    sizes.disconnect()
    reduced.removeEventListener('change', stop)
    stop()
  }
}
