type Point = { x: number; y: number }

export function isDoubleTap(previous: Point & { at: number }, x: number, y: number, at: number) {
  return previous.at > 0 && at - previous.at < 320 && Math.hypot(x - previous.x, y - previous.y) < 40
}

export function swipe(dx: number, dy: number, elapsed: number, lockedAxis: 'x' | 'y' | null) {
  const travel = Math.max(Math.abs(dx), Math.abs(dy))
  const speed = travel / Math.max(16, elapsed)
  return {
    passed: travel >= 64 || (travel >= 32 && speed >= 0.5),
    axis: lockedAxis ?? (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y')
  }
}

export function touchPair(event: TouchEvent) {
  const [a, b] = [event.touches[0], event.touches[1]]
  return {
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
  }
}

// Both a one-thumb zoom and a pinch use the original image coordinates.
// Until release only transform the surface, leaving the layout untouched.
export function beginZoom(surface: HTMLElement, rect: DOMRect, start: Point, distance: number) {
  let mid = start
  let scale = 1
  surface.style.transition = 'none'
  surface.style.transformOrigin = (start.x - rect.left) + 'px ' + (start.y - rect.top) + 'px'

  function update(point: Point, ratio: number, min: number, maxWidth: number) {
    mid = point
    const cap = Math.max(1, maxWidth / rect.width)
    scale = Math.min(cap, Math.max(min, ratio))
    surface.style.transform = `translate(${mid.x - start.x}px, ${mid.y - start.y}px) scale(${scale})`
  }

  return {
    pinch(event: TouchEvent, maxWidth: number) {
      const pair = touchPair(event)
      update(pair.mid, pair.distance / (distance || 1), 0.6, maxWidth)
    },
    slide(dy: number, fit: number, maxWidth: number) {
      update(start, Math.exp(dy / 140), Math.min(0.6, 0.6 * fit / rect.width), maxWidth)
    },
    position() {
      return {
        width: rect.width * scale,
        fracX: (start.x - rect.left) / rect.width,
        fracY: (start.y - rect.top) / rect.height,
        mid
      }
    },
    clear() {
      surface.style.transform = ''
      surface.style.transformOrigin = ''
      surface.style.transition = ''
    }
  }
}
