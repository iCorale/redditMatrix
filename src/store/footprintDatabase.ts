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

function openStore(name: string, create: (db: IDBDatabase) => void) {
  let opening: Promise<IDBDatabase> | undefined
  return () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => create(request.result)
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.onversionchange = db.onclose = () => {
        db.close()
        opening = undefined
      }
      resolve(db)
    }
  }).catch(error => {
    opening = undefined
    throw error
  })
}

const database = openStore('redditMatrix:footprints', db => {
  const photos = db.createObjectStore('photos', { keyPath: ['subreddit', 'id'] })
  photos.createIndex('at', 'at')
  db.createObjectStore('cleared').createIndex('time', 'at')
})

// WebKit can discard a queued transaction at reload if the visit's initial
// read is still running. Keep these small writes independent of that database.
const queue = openStore('redditMatrix:footprintFrames', db => {
  db.createObjectStore('frames', { keyPath: 'serial', autoIncrement: true })
})

export async function checkpointFootprints(rows: Footprint[], current: () => boolean) {
  try {
    const db = await queue()
    // A different tab can finish clearing while this database is opening.
    // Let the normal transaction check those rows against the deletion guards.
    if (!current()) return
    const tx = db.transaction('frames', 'readwrite')
    tx.objectStore('frames').add({ rows })
    tx.commit?.()
  } catch { /* The regular queue still owns these observations. */ }
}

type Frame = { serial: number; rows: Footprint[] }

// Reserve this read in submission order, before any later frame can join it.
// A second tab may read the same frames. Replay by timestamp is idempotent.
export async function readFrames() {
  const db = await queue()
  const frames = await new Promise<Frame[]>((resolve, reject) => {
    const tx = db.transaction('frames')
    const request = tx.objectStore('frames').getAll()
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error)
  })
  return {
    groups: frames.map(frame => frame.rows),
    remove(query: FootprintQuery) {
      if (!frames.length && query.clear === undefined) return
      // Delete only acknowledged serials on this exact connection. A newly
      // created database can have the same serials but different contents.
      return new Promise<void>((resolve, reject) => {
        const tx = db.transaction('frames', 'readwrite')
        const store = tx.objectStore('frames')
        for (const frame of frames) store.delete(frame.serial)
        // A tab can finish opening this queue after our reservation. Sweep
        // older arrivals for the cleared scope in this same transaction.
        if (query.clear !== undefined) {
          const late = store.getAll()
          late.onsuccess = () => {
            for (const frame of late.result as Frame[]) {
              const rows = frame.rows.filter(row =>
                row.at > query.until || (query.clear && row.subreddit !== query.clear))
              if (!rows.length) store.delete(frame.serial)
              else if (rows.length !== frame.rows.length) store.put({ serial: frame.serial, rows })
            }
          }
        }
        tx.oncomplete = () => resolve()
        tx.onabort = () => reject(tx.error)
      })
    }
  }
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
export async function updateFootprints(batch: Footprint[], query: FootprintQuery, groups: Footprint[][]) {
  const db = await database()
  return new Promise<[string, string][]>((resolve, reject) => {
    const legacy = db.objectStoreNames.contains('outbox')
    const tx = db.transaction(legacy ? ['photos', 'cleared', 'outbox'] : ['photos', 'cleared'], 'readwrite')
    const photos = tx.objectStore('photos')
    const cleared = tx.objectStore('cleared')
    const dates = photos.index('at')
    const cutoff = Math.max(query.expiredBefore, query.until - query.days * DAY)
    let keys: [string, string][] = []
    tx.onabort = () => reject(tx.error)
    tx.oncomplete = () => resolve(keys)

    function finish() {
      if (query.read === undefined) return
      const read = photos.getAllKeys(query.read ? range(query.read) : null)
      read.onsuccess = () => { keys = read.result as [string, string][] }
      if (!query.read) return
      // Usually empty. Only deserialize photos that a peer could have merged
      // after this visit started, keeping older photos that were just revisited.
      const late = dates.getAll(IDBKeyRange.lowerBound(query.until, true))
      late.onsuccess = () => {
        if (!late.result.length) return
        const added = new Set<string>()
        for (const row of late.result) {
          if (row.subreddit === query.read && (row.since ?? row.at) > query.until) added.add(row.id)
        }
        if (added.size) keys = keys.filter(([, id]) => !added.has(id))
      }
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
      if (!legacy) return reconcile(groups)
      const outbox = tx.objectStore('outbox')
      const staged = outbox.getAll()
      staged.onsuccess = () => {
        if (staged.result.length) outbox.clear()
        reconcile([...staged.result, ...groups])
      }
    }

    function reconcile(staged: Footprint[][]) {
      const changes = new Map<string, Footprint & { since: number }>()
      for (const rows of [...staged, batch]) {
        for (const row of rows) {
          if (row.at <= cutoff || (rows === batch && row.at <= horizon)) continue
          const key = row.subreddit + '/' + row.id
          const previous = changes.get(key)
          if (previous) {
            previous.since = Math.min(previous.since, row.at)
            previous.at = Math.max(previous.at, row.at)
          } else changes.set(key, { ...row, since: row.at })
        }
      }
      const limits = new Map<string, IDBRequest>()
      for (const row of changes.values()) {
        if (!limits.has(row.subreddit)) limits.set(row.subreddit, cleared.get(fence(row.subreddit)))
        const existing = photos.get([row.subreddit, row.id])
        existing.onsuccess = () => {
          const removed = Math.max(floor.result?.at ?? floor.result?.before ?? 0, limits.get(row.subreddit)?.result?.at ?? 0)
          if (row.at <= removed) return
          const prior = existing.result
          const start = row.since <= removed ? row.at : row.since
          const since = Math.max(cutoff, Math.min(start, prior?.since ?? prior?.at ?? start))
          const at = Math.max(row.at, prior?.at ?? 0)
          if (!prior || prior.at !== at || prior.since !== since) photos.put({ ...row, since, at })
        }
      }

      // Wait until the callbacks above have appended their writes before
      // clearing records or checking capacity.
      const old = cleared.index('time').getAllKeys(IDBKeyRange.upperBound(horizon))
      old.onsuccess = () => {
        for (const key of old.result) cleared.delete(key)
        // A tab can be suspended after reserving frames and resume long
        // after per-board guards have expired. Keep one anonymous cutoff
        // for such stale writes, without retaining the expired board keys.
        // Publish retention changes in the same transaction as the purge.
        // A peer with an older preference may still hold a reserved batch.
        const current = floor.result?.before ?? floor.result?.at ?? 0
        const before = Math.max(current, query.expiredBefore, old.result.length ? horizon : 0)
        if (query.clear === '') {
          photos.clear()
          cleared.clear()
          cleared.put({ before: Math.max(before, query.until) }, '')
        } else {
          if (before > current) cleared.put({ before }, '')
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
