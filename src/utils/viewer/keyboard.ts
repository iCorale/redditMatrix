export type ShortcutContext = { draggingTimeline: boolean; isZoomed: boolean; photo: boolean; video: boolean }

export function viewerShortcut(e: KeyboardEvent, { draggingTimeline, isZoomed, photo, video }: ShortcutContext) {
  if (e.metaKey || e.ctrlKey || e.altKey) return
  if (draggingTimeline) {
    e.preventDefault()
    if (e.key === 'Escape') return 'cancel'
    return
  }
  if (e.key === 'Escape') return isZoomed ? 'fit' : 'close'
  if (!e.repeat) {
    const key = e.key.toLowerCase()
    if (key === 'z' && photo) return 'zoom'
    if (key === 'c') return 'copy'
    if (key === 'o') return 'post'
    if (key === 'm' && video) return 'mute'
    if (key === 'f' && video) return 'clean'
  }
  if (!isZoomed) {
    // Up and down would otherwise scroll the page behind the viewer.
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault()
      if (e.key === 'ArrowLeft') return 'image-prev'
      if (e.key === 'ArrowRight') return 'image-next'
      if (e.key === 'ArrowUp') return 'post-prev'
      return 'post-next'
    }
    if (e.key === ' ' && video) {
      if (e.target instanceof Element && e.target.closest('button, a')) return 'wake'
      e.preventDefault()
      // A held Space may have started on a different slide's button.
      return e.repeat ? 'wake' : 'play'
    }
  }
  return 'wake'
}
