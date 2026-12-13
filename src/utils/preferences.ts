// Web installations already use this namespace. Reuse the keys in place so
// switching versions needs no copy, deletion or extra storage quota.
const storedKey = (key: string) => 'CapacitorStorage.' + key

export const webStorage = {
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
