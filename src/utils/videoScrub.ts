const clamp = (value: number) => Math.max(0, Math.min(1, value))

export function beginDrag(x: number, y: number, width: number, played: number) {
  // Grabbing the handle slightly off-centre should not move the playhead.
  const grab = Math.abs(x - played * width) < 10 && x > 3 && x < width - 3
  return {
    x, startY: y, width, fraction: grab ? played : clamp(x / width), gain: 1, lift: 0
  }
}

function gainFor(lift: number, previous: number) {
  // A little hysteresis keeps a finger resting near a threshold in one mode.
  if (lift >= (previous === 0.1 ? 138 : 150)) return 0.1
  if (lift >= (previous === 0.25 || previous === 0.1 ? 92 : 104)) return 0.25
  if (lift >= (previous < 1 ? 36 : 48)) return 0.5
  return 1
}

export function moveDrag(drag: ReturnType<typeof beginDrag>, x: number, y: number) {
  const lift = Math.max(0, drag.startY - y)
  const gain = gainFor(lift, drag.gain)
  let fraction = clamp(drag.fraction + (x - drag.x) * gain / drag.width)
  // Moving back down closes the gap. At the bar the playhead meets the finger.
  const drop = drag.lift - lift
  if (drag.gain < 1 && drop > 0 && drag.lift > 0) {
    const finger = clamp(x / drag.width)
    fraction = clamp(fraction + (finger - fraction) * (drop / drag.lift))
  }
  return { ...drag, x, fraction, gain, lift }
}
