// Local to one viewer. Ignore tiny files and near-instant cache hits:
// neither measures the cost of fetching another original.
export function createTransferPace() {
  let slots = 2
  let last = 0
  const expire = (now: number) => {
    if (now - last > 15_000) slots = 2
  }
  return {
    limit(now = performance.now()) {
      expire(now)
      return slots
    },
    record(bytes: number, ms: number, now = performance.now()) {
      expire(now)
      if (bytes === 0 || ms >= 1200) slots = 1
      else if (bytes < 64 * 1024 || ms < 8) return
      else if (ms <= 600 && bytes / ms >= 1024) slots = Math.min(4, slots + 1)
      else slots = bytes / ms < 384 ? 1 : 2
      last = now
    }
  }
}
