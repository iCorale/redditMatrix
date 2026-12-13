// At most one layout pass per frame. A photo decode can change the pixel
// budget, but only a grid event may request a paging check.
export function createGridScheduler(maintain: (paging: boolean) => void) {
  let pending: number | undefined
  let paging = false
  let previousY = 0, previousTime = -Infinity
  let forecast = 0
  let settle: ReturnType<typeof setTimeout> | undefined

  function schedule(work: 'grid' | 'pictures' = 'grid') {
    if (work === 'grid') paging = true
    if (pending !== undefined) return
    pending = requestAnimationFrame(() => {
      pending = undefined
      const check = paging
      paging = false
      maintain(check)
    })
  }

  function resetMotion() {
    clearTimeout(settle)
    forecast = 0
    previousTime = -Infinity
  }

  function scroll(y: number, now: number, height: number) {
    const dt = now - previousTime
    const velocity = dt > 0 && dt < 100 ? (y - previousY) / dt : 0
    previousY = y
    previousTime = now
    const limit = height * 3.5
    forecast = Math.abs(velocity) > height / 250 ? Math.max(-limit, Math.min(limit, velocity * 200)) : 0
    clearTimeout(settle)
    if (forecast) {
      settle = setTimeout(() => {
        resetMotion()
        schedule('pictures')
      }, 100)
    }
    schedule()
  }

  function cancel() {
    if (pending !== undefined) cancelAnimationFrame(pending)
    pending = undefined
    paging = false
    resetMotion()
  }

  return { schedule, scroll, resetMotion, cancel, get forecast() { return forecast } }
}
