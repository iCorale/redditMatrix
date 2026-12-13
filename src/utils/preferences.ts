// Web installations already use this namespace. Reuse the keys in place so
// switching versions needs no copy, deletion or extra storage quota.
export const storedKey = (key: string) => 'CapacitorStorage.' + key

// A navigation may discard the document before the browser grants a lock.
// Start any outstanding merges on pagehide, once, using the latest record.
const waiting = new Set<() => void>()

export function flushPendingWrites() {
  for (const start of waiting) start()
}

export const webStorage = {
  async exclusive(key: string, work: () => Promise<void>) {
    // Serialize the whole read/merge/write across tabs when Web Locks are
    // available. Local HTTP previews still re-read before every write.
    const locks = typeof window === 'undefined' ? undefined : window.navigator.locks
    if (!locks) return work()
    return new Promise<void>(resolve => {
      function start() {
        if (!waiting.delete(start)) return
        const done = work()
        resolve(done)
        return done
      }
      waiting.add(start)
      // Some browser contexts expose Web Locks but deny access. If work
      // already ran and failed, the guard also prevents an implicit retry.
      void locks.request(storedKey(key), start).catch(() => { start() })
    })
  },
  async get({ key }: { key: string }) {
    return { value: localStorage.getItem(storedKey(key)) }
  },
  async set({ key, value }: { key: string; value: string }) {
    localStorage.setItem(storedKey(key), value)
  },
  remove(key: string) {
    try { localStorage.removeItem(storedKey(key)) } catch { /* storage unavailable */ }
  }
}

// Lightweight flags and sort preferences have their own existing key names.
const unsaved = new Map<string, string>()

export function readPreference(key: string): string | null {
  try {
    return unsaved.get(key) ?? localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writePreference(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
    unsaved.delete(key)
  } catch {
    unsaved.set(key, value)
  }
}

export function retryPreferences() {
  for (const [key, value] of unsaved) writePreference(key, value)
}
