import { flushPendingWrites, retryPreferences, storedKey, webStorage } from '../utils/preferences'
import { endGridGuide, saveNotice } from './toast.svelte'
import { storedValue } from './persistence'

// One entry per application-wide preference. The root owns the storage listener.
type Preference = Pick<ReturnType<typeof storedValue>, 'sync' | 'retry' | 'unsaved'>
const values = new Map<string, Preference>()

export function syncStorage(event: StorageEvent) {
  if (event.storageArea !== localStorage) return
  // Read from storage, since a delayed notification may describe an older edit.
  if (event.key === null) {
    for (const value of values.values()) void value.sync()
  } else void values.get(event.key)?.sync(event)
}

export async function retryStorage() {
  retryPreferences()
  await Promise.all(Array.from(values.values(), value => value.retry()))
}

export function finishStorage() {
  void retryStorage()
  flushPendingWrites()
}

function hasUnsaved() {
  return Array.from(values.values()).some(value => value.unsaved)
}

async function manualRetry() {
  await retryStorage()
  if (hasUnsaved()) saveNotice.publish({ message: '仍有更改未能保存到浏览器', action: retryAction })
}

const retryAction = { label: '重试', run: manualRetry }

function updateNotice(editFailed: boolean) {
  if (saveNotice.value && !hasUnsaved()) saveNotice.clear()
  else if (!saveNotice.value && editFailed) {
    endGridGuide()
    saveNotice.publish({ message: '部分更改暂未保存到浏览器', action: retryAction })
  }
}

export function webValue<T>(key: string, fallback: T, restore: (raw: unknown) => T) {
  // Edits and hydration replace the same snapshot. No effect writes it back.
  let current = $state.raw(fallback)
  const value = storedValue(webStorage, key, {
    get current() { return current },
    set current(next) { current = next }
  }, restore, updateNotice)
  values.set(storedKey(key), value)
  return value
}
