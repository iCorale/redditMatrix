import { checkAbort } from './browser'
import { readFile } from './file'
import { PHOTO_PRIORITY } from './grid'
import { releaseResult, type Entry, type Photo, type createPhotoCache } from './cache'

export function priority(entry: Entry) {
  if (!entry.listeners.size) return -1 - (entry.primeOrder ?? 0)
  return Math.max(...entry.listeners.values())
}

// Pick the next decoder job using the *current* viewport, even if its file was
// downloaded before a long fling. Cancelled jobs release their Blob immediately.
export function decodeQueue(limit: number, rank = priority) {
  let running = 0
  type Job = { entry: Entry; slots: number; start: () => void }
  const waiting = new Set<Job>()
  function advance() {
    while (running < limit && waiting.size) {
      // Priorities move with the viewport. Pick just the next job, preserving
      // insertion order for ties without sorting the entire queue per decode.
      let next: Job | undefined
      let best = -Infinity
      for (const job of waiting) {
        const level = rank(job.entry)
        if (!next || level > best) {
          next = job
          best = level
        }
      }
      if (!next || running + next.slots > limit) return
      waiting.delete(next)
      next.start()
    }
  }
  return function schedule<T>(entry: Entry, signal: AbortSignal, work: () => Promise<T>, slots = 1) {
    return new Promise<T>((resolve, reject) => {
      checkAbort(signal)
      const cancel = () => {
        waiting.delete(job)
        reject(signal.reason)
        advance()
      }
      const job = {
        entry, slots: Math.min(limit, Math.max(1, slots)),
        async start() {
          signal.removeEventListener('abort', cancel)
          running += job.slots
          try {
            resolve(await work())
          } catch (error) {
            reject(error)
          } finally {
            running -= job.slots
            advance()
          }
        }
      }
      signal.addEventListener('abort', cancel, { once: true })
      waiting.add(job)
      advance()
    })
  }
}

export function createPhotoScheduler(
  cache: ReturnType<typeof createPhotoCache>,
  prepare: (entry: Entry, signal: AbortSignal) => Promise<Photo>,
  downloadLimit: number
) {
  const { entries, trim } = cache
  function run(entry: Entry) {
    const task = new AbortController()
    entry.task = task
    const publish = (result: Photo) => {
      entry.result = result
      entry.cached = undefined
      if (entries.get(entry.url) !== entry || task.signal.aborted) {
        releaseResult(entry)
        return
      }
      entry.listeners.forEach((_, notify) => notify(result))
    }
    prepare(entry, task.signal).then(publish).catch(error => {
      if (!task.signal.aborted) {
        publish({ kind: 'error', message: error instanceof Error ? error.message : '原图加载失败' })
      }
    }).finally(() => {
      entry.task = undefined
      schedulePump(entry)
    })
  }

  function download(entry: Entry) {
    const controller = new AbortController()
    entry.fileAbort = controller
    readFile(entry.url, controller.signal, entry.reload ? 'reload' : 'default').then(source => {
      if (!controller.signal.aborted) entry.cached = source
    }).catch(() => {
      // Unreadable bytes can still be displayed through a native image request.
      if (!controller.signal.aborted && entry.listeners.size) entry.browserOnly = true
    }).finally(() => {
      entry.fileAbort = undefined
      if (!controller.signal.aborted) entry.wantPrime = false
      schedulePump(entry)
    })
  }

  // Svelte publishes all card subscriptions in one flush. Wait for the complete
  // set before starting a fetch or cancelling a file that just changed owners.
  const released = new Set<Entry>()
  let scheduled = false
  function schedulePump(possiblyIdle?: Entry) {
    if (possiblyIdle && !possiblyIdle.listeners.size) released.add(possiblyIdle)
    if (scheduled) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      // A virtual window may drop dozens of cards together. Recheck ownership
      // after the Svelte flush and scan the idle cache only once for the batch.
      if (released.size) {
        for (const entry of released) {
          if (entry.listeners.size || entries.get(entry.url) !== entry) continue
          entry.task?.abort()
          if (!entry.wantPrime) entry.fileAbort?.abort()
        }
        released.clear()
        trim()
      }
      pump()
    })
  }

  function pump() {
    const ready: Entry[] = [], waiting: Entry[] = [], running: Entry[] = []
    let preparing = 0
    for (const entry of entries.values()) {
      if (entry.fileAbort) running.push(entry)
      else if (entry.task) preparing++
      else if (!entry.result && (entry.listeners.size || entry.wantPrime)) {
        if (entry.cached || entry.browserOnly || !/^https?:\/\//i.test(entry.url)) {
          if (entry.listeners.size) ready.push(entry)
        } else waiting.push(entry)
      }
    }
    // Account for the whole batch, even when an uncached prediction outranks
    // a file that is already here. Neither queue depends on subscription order.
    ready.sort((a, b) => priority(b) - priority(a))
    for (const entry of ready) run(entry)
    preparing += ready.length
    if (!waiting.length) return

    waiting.sort((a, b) => priority(b) - priority(a))
    running.sort((a, b) => priority(a) - priority(b))
    let free = downloadLimit - running.length
    for (const entry of waiting) {
      // When decoders fall behind, stop pulling speculative files into
      // memory. Completion schedules another pass. Visible cards never wait
      // for an unrelated decode before claiming a network slot.
      if (priority(entry) < PHOTO_PRIORITY.visible && preparing >= free) break
      if (free > 0) {
        download(entry)
        free--
      } else if (priority(entry) >= PHOTO_PRIORITY.visible && running.length && priority(running[0]) < PHOTO_PRIORITY.predicted) {
        // Only interrupt speculative transfers for actual demand. A cached file
        // needs no network slot, and an in-progress decode never consumes one.
        running.shift()!.fileAbort?.abort()
      }
    }
  }

  return schedulePump
}
