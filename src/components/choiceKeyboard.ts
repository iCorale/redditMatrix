// Only the caller decides whether moving focus also commits a choice.
export function choiceIndex(event: KeyboardEvent, index: number, count: number, horizontalOnly = false) {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.isComposing || !count) return
  if (horizontalOnly && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return
  let next: number
  switch (event.key) {
    case 'Home': next = 0; break
    case 'End': next = count - 1; break
    case 'ArrowUp':
    case 'ArrowLeft': next = (index + count - 1) % count; break
    case 'ArrowDown':
    case 'ArrowRight': next = (index + 1) % count; break
    default: return
  }
  event.preventDefault()
  return next
}
