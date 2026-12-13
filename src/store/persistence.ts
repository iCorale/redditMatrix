type StorageAdapter = {
  get(options: { key: string }): Promise<{ value: string | null }>
  set(options: { key: string; value: string }): Promise<void>
  exclusive?(key: string, work: () => Promise<void>): Promise<void>
}

type Edit<T> = (value: T) => T
type Change = { oldValue: string | null; newValue: string | null }

// Edits must be pure. The same operation may be replayed on a newer value
// when another tab writes first or storage recovers after a failure.
export function storedValue<T>(
  storage: StorageAdapter, key: string, state: { current: T }, restore: (raw: unknown) => T,
  onSettled?: (editFailed: boolean) => void
) {
  const fallback = state.current
  let pending: Edit<T>[] = []
  let lastRead: string | null | undefined
  let lastWrite: { before: string | null; edits: Edit<T>[] } | undefined
  let overlap: Change | undefined
  let failure: 'read' | 'write' | null = null
  let running: Promise<void> | undefined
  let again = false
  let edited = false

  async function drain() {
    do {
      again = false
      let writing = false
      async function merge() {
        // Include edits made while waiting for a lock. Only acknowledge this
        // batch so edits arriving during I/O stay queued for the next pass.
        again = false
        const change = overlap
        let count = pending.length
        const snapshot = state.current
        const { value } = await storage.get({ key })
        // Keep a pending correction across a failed read. A newer notification
        // received during this read belongs to the next pass.
        if (overlap === change) overlap = undefined
        let next = snapshot
        // WebKit may grant the lock before a peer's localStorage update is
        // visible. Repair only if our write still occupies the key and the
        // two writes started from the exact same record.
        const collision = change && value === lastRead && lastWrite?.before === change.oldValue
        if (value !== lastRead || collision) {
          const raw = collision ? change.newValue : value
          const base = raw === null ? fallback : restore(JSON.parse(raw))
          if (collision && lastWrite) {
            count += lastWrite.edits.length
            pending = lastWrite.edits.concat(pending)
            edited = true
          }
          lastWrite = undefined
          next = pending.slice(0, count).reduce((item, edit) => edit(item), base)
          state.current = pending.slice(count).reduce((item, edit) => edit(item), next)
          lastRead = value
        }
        if (!count) return
        writing = true
        const encoded = JSON.stringify(next)
        if (encoded !== value) await storage.set({ key, value: encoded })
        const applied = pending.splice(0, count)
        if (encoded !== value) lastWrite = { before: value, edits: applied }
        lastRead = encoded
      }

      try {
        if ((pending.length || overlap) && storage.exclusive) await storage.exclusive(key, merge)
        else await merge()
        failure = null
      } catch {
        // Never overwrite an unreadable record. Wait for another edit, an
        // external change or an explicit retry instead of polling storage.
        failure = writing ? 'write' : 'read'
      }
    } while (again)
    running = undefined
    const editFailed = edited && pending.length > 0
    edited = false
    onSettled?.(editFailed)
  }

  function sync(change?: Change) {
    if (change && lastWrite && lastWrite.before === change.oldValue && change.newValue !== lastRead) {
      overlap = { oldValue: change.oldValue, newValue: change.newValue }
    }
    if (running) again = true
    else running = drain()
    return running
  }

  function update(edit: Edit<T>) {
    const previous = state.current
    const next = edit(previous)
    if (next === previous && lastRead !== undefined && !failure && !pending.length) return
    state.current = next
    pending.push(edit)
    edited = true
    void sync()
  }

  return {
    get current() { return state.current },
    get failure() { return failure },
    get unsaved() { return pending.length > 0 },
    ready: sync(),
    sync,
    retry: () => running ?? (failure ? sync() : Promise.resolve()),
    set: (value: T) => update(() => value),
    update
  }
}
