import { get, writable, type Updater } from 'svelte/store'
import { retryPreferences, webStorage } from '../utils/preferences'
import { showToast } from './toast'

type StorageAdapter = {
  get(options: { key: string }): Promise<{ value: string | null }>
  set(options: { key: string; value: string }): Promise<void>
}

// Only retry failed stores. A focus event must not replay a clean snapshot
// over edits made in another tab.
const unsaved = new Set<() => void>()

export function retryStorage() {
  retryPreferences()
  for (const retry of unsaved) retry()
}

export function webValue<T>(key: string, fallback: T, restore: (raw: unknown) => T) {
  return storedValue(webStorage, key, fallback, restore, (retry, failed) => {
    if (!failed) {
      unsaved.delete(retry)
      return
    }
    if (!unsaved.size) {
      showToast('部分更改暂未保存到浏览器', { label: '重试', run: retryStorage })
    }
    unsaved.add(retry)
  })
}

/** Edits must be pure: until the first successful read we replay them on the saved value. */
export function storedValue<T>(
  storage: StorageAdapter, key: string, fallback: T, restore: (raw: unknown) => T,
  onFailureChange?: (retry: () => void, failed: boolean) => void
) {
  const store = writable(fallback)
  let pending: Updater<T>[] | null = []
  let reading = false
  let writes = Promise.resolve()
  let revision = 0
  let dirty = false

  function save(next: T) {
    const value = JSON.stringify(next)
    const current = ++revision
    dirty = true
    writes = writes.then(async () => {
      await storage.set({ key, value })
      if (revision === current) {
        dirty = false
        onFailureChange?.(retry, false)
      }
    }).catch(() => {
      // Keep the latest edit dirty. Never retry an older snapshot over a
      // newer write or spin indefinitely while storage is blocked.
      if (revision === current) onFailureChange?.(retry, true)
    })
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
      // An edit during the read gets one fresh attempt.
      reading = false
      if (pending.length !== before) await load()
      else if (pending.length) onFailureChange?.(retry, true)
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
      if (dirty || next !== value) save(next)
      return next
    })
  }

  function retry() {
    if (pending) return load()
    if (dirty) save(get(store))
    return writes
  }

  return { ready: load(), retry, subscribe: store.subscribe, set: (value: T) => update(() => value), update }
}
