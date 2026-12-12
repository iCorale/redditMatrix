import { writable, type Updater } from 'svelte/store'

type StorageAdapter = {
  get(options: { key: string }): Promise<{ value: string | null }>
  set(options: { key: string; value: string }): Promise<void>
}

/** Edits must be pure: until the first successful read we replay them on the saved value. */
export function storedValue<T>(
  storage: StorageAdapter, key: string, fallback: T, restore: (raw: unknown) => T
) {
  const store = writable(fallback)
  let pending: Updater<T>[] | null = []
  let reading = false
  let writes = Promise.resolve()

  function save(next: T) {
    const value = JSON.stringify(next)
    writes = writes.then(() => storage.set({ key, value })).catch(() => {})
  }

  async function load() {
    if (reading || pending === null) return
    reading = true
    const before = pending.length
    let initial: T
    try {
      const { value } = await storage.get({ key })
      initial = value === null ? fallback : restore(JSON.parse(value))
    } catch {
      // An unavailable or unreadable value may still contain user data.
      // Retry only for a new edit, including one that arrived during this read.
      reading = false
      if (pending.length !== before) await load()
      return
    }
    reading = false
    const edits = pending
    pending = null
    const current = edits.reduce((value, edit) => edit(value), initial)
    if (edits.length) save(current)
    store.set(current)
  }

  function update(edit: Updater<T>) {
    if (pending) {
      pending.push(edit)
      store.update(edit)
      void load()
      return
    }
    store.update(value => {
      const next = edit(value)
      if (next !== value) save(next)
      return next
    })
  }

  return { ready: load(), subscribe: store.subscribe, set: (value: T) => update(() => value), update }
}
