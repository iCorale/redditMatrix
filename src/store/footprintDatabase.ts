// Compound keys scope a media ID to its community and allow a visit to read
// only that community's IDs. Neither URLs nor image bytes belong in the store.
export type Footprint = { subreddit: string; id: string; at: number }
export type FootprintQuery = {
  read?: string // an empty name lists all keys for settings
  clear?: string // an empty name clears every community
  until: number
  days: number
  expiredBefore: number
}

export const MAX_PHOTOS = 50_000
const DAY = 86_400_000
let opening: Promise<IDBDatabase> | undefined
let connection: IDBDatabase | undefined

function database() {
  return opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('redditMatrix:footprints', 1)
    request.onupgradeneeded = () => {
      const db = request.result
      const photos = db.createObjectStore('photos', { keyPath: ['subreddit', 'id'] })
      photos.createIndex('at', 'at')
      db.createObjectStore('cleared').createIndex('time', 'at')
      db.createObjectStore('outbox', { autoIncrement: true })
    }
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = connection = request.result
      db.onversionchange = db.onclose = () => {
        db.close()
        opening = connection = undefined
      }
      resolve(db)
    }
  }).catch(error => {
    opening = undefined
    throw error
  })
}

// The old document can disappear before even the first IDB read callback.
// Stage each group of new observations without waiting for a read.
// The next transaction merges these observations with any newer changes.
export function checkpointFootprints(rows: Footprint[]) {
  if (!connection || !rows.length) return
  try {
    const tx = connection.transaction('outbox', 'readwrite')
    tx.objectStore('outbox').add(rows)
    tx.commit?.()
  } catch { /* The regular queue still owns these observations. */ }
}

const range = (name: string) => IDBKeyRange.bound([name], [name, []])

// A short-lived write fence needs neither the cleared name nor any photo ID.
// This is only a bucket for pending writes, never used to match or delete photos.
function fence(subreddit: string) {
  let value = 2166136261
  for (const char of subreddit) value = Math.imul(value ^ char.charCodeAt(0), 16777619)
  return value
}

// One read/write transaction per batch. A delayed tab cannot write back an
// earlier observation of a deleted photo or undo a more recent timestamp.
export async function updateFootprints(batch: Footprint[], query: FootprintQuery) {
  const db = await database()
  return new Promise<[string, string][]>((resolve, reject) => {
    const tx = db.transaction(['photos', 'cleared', 'outbox'], 'readwrite')
    const photos = tx.objectStore('photos')
    const cleared = tx.objectStore('cleared')
    const outbox = tx.objectStore('outbox')
    const dates = photos.index('at')
    const cutoff = Math.max(query.expiredBefore, query.until - query.days * DAY)
    let keys: [string, string][] = []
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => resolve(keys)

    function finish() {
      if (query.read === undefined) return
      const read = photos.getAllKeys(query.read ? range(query.read) : null)
      read.onsuccess = () => { keys = read.result as [string, string][] }
    }

    function trim() {
      const count = photos.count()
      count.onsuccess = () => {
        const excess = count.result - MAX_PHOTOS
        if (excess <= 0) return finish()
        const oldest = dates.getAllKeys(null, excess)
        oldest.onsuccess = () => {
          for (const key of oldest.result) photos.delete(key)
          finish()
        }
      }
    }

    // Purge before merging so a fresh observation of an expired ID
    // survives. Avoid issuing 50,000 synchronous deletes on one UI frame.
    const horizon = query.until - DAY
    const floor = cleared.get('')
    const expiredRange = IDBKeyRange.upperBound(cutoff)
    function expire() {
      const expired = dates.getAllKeys(expiredRange, 512)
      expired.onsuccess = () => {
        for (const key of expired.result) photos.delete(key)
        if (expired.result.length === 512) expire()
        else merge()
      }
    }

    const latest = dates.getKey(IDBKeyRange.lowerBound(cutoff, true))
    latest.onsuccess = () => {
      if (latest.result !== undefined) return expire()
      photos.clear()
      merge()
    }

    function merge() {
      const staged = outbox.getAll()
      staged.onsuccess = () => reconcile(staged.result)
    }

    function reconcile(staged: Footprint[][]) {
      const changes = new Map<string, Footprint>()
      if (staged.length) outbox.clear()
      for (const rows of [...staged, batch]) {
        for (const row of rows) {
          if (row.at <= cutoff || (rows === batch && row.at <= horizon)) continue
          const key = row.subreddit + '/' + row.id
          if (row.at > (changes.get(key)?.at ?? 0)) changes.set(key, row)
        }
      }
      const limits = new Map<string, IDBRequest>()
      for (const row of changes.values()) {
        if (!limits.has(row.subreddit)) limits.set(row.subreddit, cleared.get(fence(row.subreddit)))
        const existing = photos.get([row.subreddit, row.id])
        existing.onsuccess = () => {
          if (row.at <= Math.max(floor.result?.at ?? 0, limits.get(row.subreddit)?.result?.at ?? 0)) return
          if (row.at > (existing.result?.at ?? 0)) photos.put(row)
        }
      }

      // Wait until the callbacks above have appended their writes before
      // clearing records or checking capacity.
      const old = cleared.index('time').getAllKeys(IDBKeyRange.upperBound(horizon))
      old.onsuccess = () => {
        for (const key of old.result) cleared.delete(key)
        if (query.clear === '') {
          photos.clear()
          cleared.clear()
          cleared.put({ at: query.until }, '')
        } else {
          if (query.clear) {
            photos.delete(range(query.clear))
            cleared.put({ at: query.until }, fence(query.clear))
          }
        }
        trim()
      }
    }
  })
}
