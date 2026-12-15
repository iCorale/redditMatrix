type Point = { x: number; y: number }

export function isDoubleTap(previous: Point & { at: number }, x: number, y: number, at: number) {
  return previous.at > 0 && at - previous.at < 320 && Math.hypot(x - previous.x, y - previous.y) < 40
}

export function swipeAxis(dx: number, dy: number) {
  const x = Math.abs(dx), y = Math.abs(dy)
  if (Math.max(x, y) < 16) return null
  if (y >= x * 1.3) return 'y'
  if (x >= y * 1.3) return 'x'
  return null
}

export function swipe(dx: number, dy: number, elapsed: number, lockedAxis: 'x' | 'y' | null) {
  const axis = lockedAxis ?? swipeAxis(dx, dy)
  const travel = !axis ? 0 : Math.abs(axis === 'x' ? dx : dy)
  const speed = travel / Math.max(16, elapsed)
  return {
    passed: travel >= (axis === 'x' ? 50 : 60) || (travel >= 32 && speed >= 0.5),
    axis
  }
}

export function touchPair(event: TouchEvent) {
  const [a, b] = [event.touches[0], event.touches[1]]
  return {
    distance: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
    mid: { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 }
  }
}

// Transforming a zoomed photo box can promote the entire image to a GPU
// layer. During a huge pinch, paint the existing overview into one screen.
function screenPreview(image: HTMLImageElement | HTMLCanvasElement) {
  const canvas = document.createElement('canvas')
  const scale = Math.min(devicePixelRatio, Math.sqrt(1_000_000 / (innerWidth * innerHeight)))
  canvas.width = Math.floor(innerWidth * scale)
  canvas.height = Math.floor(innerHeight * scale)
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;background:black;pointer-events:none'
  canvas.setAttribute('aria-hidden', 'true')
  const ctx = canvas.getContext('2d')
  ctx?.scale(canvas.width / innerWidth, canvas.height / innerHeight)
  return {
    draw(x: number, y: number, w: number, h: number) {
      if (!ctx) return
      ctx.clearRect(0, 0, innerWidth, innerHeight)
      ctx.drawImage(image, x, y, w, h)
      if (!canvas.isConnected) image.closest('.img-wrap')?.appendChild(canvas)
    },
    clear() {
      canvas.remove()
      canvas.width = canvas.height = 0
    }
  }
}

// Both a one-thumb zoom and a pinch use the original image coordinates.
export function beginZoom(surface: HTMLElement, rect: DOMRect, start: Point, distance: number,
  overview?: HTMLImageElement | HTMLCanvasElement) {
  let mid = start
  let scale = 1
  const preview = overview && screenPreview(overview)
  surface.style.transition = 'none'
  surface.style.transformOrigin = (start.x - rect.left) + 'px ' + (start.y - rect.top) + 'px'

  function update(point: Point, ratio: number, min: number, maxWidth: number) {
    mid = point
    const cap = Math.max(1, maxWidth / rect.width)
    scale = Math.min(cap, Math.max(min, ratio))
    if (preview) {
      preview.draw(mid.x - (start.x - rect.left) * scale, mid.y - (start.y - rect.top) * scale,
        rect.width * scale, rect.height * scale)
      return
    }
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
      preview?.clear()
      surface.style.transform = ''
      surface.style.transformOrigin = ''
      surface.style.transition = ''
    }
  }
}
