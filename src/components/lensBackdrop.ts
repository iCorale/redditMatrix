import { intrinsicHeight, intrinsicWidth } from '@utils/photo/browser'

// WebKit filters the lens's own pixels. Borrow only the visible crop of
// already displayed pixels; never start another download or read pixels back.
export function backdrop(node: HTMLElement) {
  const preview = node.classList.contains('preview')
  const photo = node.matches('.top-actions,.close-btn,.more-menu,.measure-face,.measure-panel')
  if (!preview && !photo && !node.matches('header:has(.sorts),.related-row,.dock')) return
  const layer = document.createElement('canvas')
  const context = layer.getContext('2d')
  if (!context) return
  const ctx = context
  layer.className = 'rm-copy'
  layer.setAttribute('aria-hidden', 'true')
  node.prepend(layer)
  const media = matchMedia('(prefers-contrast: more), (forced-colors: active), (prefers-reduced-transparency: reduce)')
  let pending = 0
  function paint() {
    pending = 0
    // A bar sliding in crosses new parts of the photo without a scroll.
    if (node.getAnimations().length) schedule()
    layer.style.visibility = 'hidden'
    ctx.clearRect(0, 0, layer.width, layer.height)
    if (media.matches || document.hidden || (!preview && !photo && document.querySelector('.overlay'))) return
    const box = layer.getBoundingClientRect()
    if (box.bottom <= 0 || !box.width) return
    if (layer.width !== layer.offsetWidth) layer.width = layer.offsetWidth
    if (layer.height !== layer.offsetHeight) layer.height = layer.offsetHeight
    const sources = document.querySelectorAll<HTMLImageElement | HTMLCanvasElement | HTMLVideoElement>(
      preview ? '.player:not(.concealed) video.sized' :
      photo ? '.img-wrap:not(.moving) img.fit.visible[data-photo]:not([data-region-photo])' :
      '.masonry .img :is(img.shown, .overview.shown canvas)')
    for (const source of sources) {
      const rect = source.getBoundingClientRect()
      if (rect.right <= box.left || rect.left >= box.right || rect.top >= box.bottom || rect.bottom <= box.top) continue
      const video = source instanceof HTMLVideoElement
      const w = video ? source.videoWidth : intrinsicWidth(source)
      const h = video ? source.videoHeight : intrinsicHeight(source)
      if (!w || !h || (video && source.readyState < 2)) continue
      const fit = getComputedStyle(source).objectFit === 'cover' ? Math.max : Math.min
      const ratio = fit(rect.width / w, rect.height / h)
      const x = rect.left - box.left
      const y = rect.top - box.top
      ctx.save()
      ctx.beginPath()
      ctx.rect(x, y, rect.width, rect.height)
      ctx.clip()
      try {
        ctx.drawImage(source, x + (rect.width - w * ratio) / 2, y + (rect.height - h * ratio) / 2, w * ratio, h * ratio)
      } catch {
        // A video can lose its current frame between seeking and presentation.
        continue
      } finally {
        ctx.restore()
      }
      layer.style.visibility = 'visible'
    }
  }
  function schedule() {
    if (!pending) pending = requestAnimationFrame(paint)
  }
  // WebKit redraws the displacement map for every new crop and drops frames.
  // Keep the blur while the feed moves; bend the edges again once it rests.
  let resting: ReturnType<typeof setTimeout> | undefined
  function scrolling() {
    layer.style.setProperty('--glass-refraction', 'opacity(1)')
    clearTimeout(resting)
    resting = setTimeout(() => layer.style.removeProperty('--glass-refraction'), 160)
  }
  function refresh(event: Event) {
    // The report scrolls independently of both the photo and the grid.
    if ((event.type === 'scroll' || event.type === 'transitionend') &&
        event.target instanceof Element && event.target.closest('.measure-sheet')) return
    if (event.type === 'scroll' && !photo) scrolling()
    schedule()
  }
  const events = preview ? ['seeked', 'pointermove', 'loadeddata'] : ['scroll', 'load', 'transitionend', 'visibilitychange']
  // Cards can be replaced, and the viewer closed, without a scroll or a load.
  // The feed outlives every grid. A pinch moves the photo by its inline style.
  const changes = new MutationObserver(schedule)
  // The sibling video timeline updates its inline position on every frame.
  const sourceRoot = document.querySelector(photo ? '.overlay .img-wrap' : '.feed')
  if (!preview && sourceRoot) {
    changes.observe(sourceRoot, { childList: true, subtree: true, attributeFilter: photo ? ['class', 'style'] : ['class'] })
  }
  for (const name of events) document.addEventListener(name, refresh, true)
  const resize = new ResizeObserver(schedule)
  resize.observe(layer)
  // The button can stay 44px while rotation moves the photo underneath it.
  if (photo && sourceRoot) resize.observe(sourceRoot)
  media.addEventListener('change', schedule)
  return {
    layer,
    destroy() {
      media.removeEventListener('change', schedule)
      clearTimeout(resting)
      for (const name of events) document.removeEventListener(name, refresh, true)
      changes.disconnect()
      resize.disconnect()
      cancelAnimationFrame(pending)
      layer.remove()
    }
  }
}
