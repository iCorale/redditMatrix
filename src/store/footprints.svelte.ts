import { checkpointFootprints, MAX_PHOTOS, readFrames, updateFootprints, type Footprint, type FootprintQuery } from './footprintDatabase'

type Days = 7 | 30 | 90
const prefix = 'redditMatrix:footprints:'
const empty = new Set<string>()
let recording = $state(false)
let show = $state(false)
let configured = $state(false)
let days = $state<Days>(90)
let expiredBefore = 0
let preferenceError = $state(false)
let databaseError = $state(false)
let revision = $state(0)
const unsaved = new Map<string, string>()

function loadOptions() {
  try {
    const read = (name: string) => unsaved.get(name) ?? localStorage.getItem(prefix + name)
    const record = read('recording')
    const marks = read('show')
    const age = Number(read('days'))
    expiredBefore = Number(read('expiry')) || 0
    recording = record === '1'
    show = marks === null ? recording : marks === '1'
    configured = record !== null || marks !== null
    days = age === 7 || age === 30 ? age : 90
    preferenceError = !!unsaved.size
  } catch {
    recording = false
    preferenceError = true
  }
}

function write(name: string, value: string) {
  try {
    localStorage.setItem(prefix + name, value)
    unsaved.delete(name)
    preferenceError = !!unsaved.size
  } catch {
    unsaved.set(name, value)
    preferenceError = true
  }
}

loadOptions()

const pending = new Map<string, Footprint>()
const frame = new Map<string, Footprint>()
let timer: ReturnType<typeof setTimeout> | undefined
let tail = Promise.resolve()
let queued = 0
const failed = new Map<string, Footprint>()

function key(row: Footprint) { return row.subreddit + '/' + row.id }

// Detach the current batch before yielding. Later scroll frames belong to the
// next batch, even if the previous visit is still waiting on the database.
function submit(operation: Pick<FootprintQuery, 'read' | 'clear'> = {}) {
  clearTimeout(timer)
  timer = undefined
  const query = { until: Date.now(), days, expiredBefore, ...operation }
  const batch = [...pending.values()]
  pending.clear()
  stageFrame()
  queued++
  const reserved = readFrames().catch(() => undefined)
  const result = tail.then(async () => {
    for (const row of batch) {
      failed.set(key(row), row)
      if (failed.size > MAX_PHOTOS) failed.delete(failed.keys().next().value!)
    }
    const frames = await reserved
    if (!frames && query.clear !== undefined) throw new Error('无法清除暂存的浏览足迹')
    const keys = await updateFootprints([...failed.values()], query, frames?.groups ?? [])
    failed.clear()
    await frames?.remove(query)
    databaseError = false
    return keys
  })
  tail = result.then(() => {}, () => { databaseError = true }).then(() => {
    queued--
    if (!queued && !timer && pending.size) flush()
  })
  return result
}

function flush() {
  clearTimeout(timer)
  timer = undefined
  // While a long transaction runs, stage new frames but coalesce periodic
  // flushes. Only explicit reads and clears need their own reservation.
  stageFrame()
  if (!queued && pending.size) void submit()
}

function stageFrame() {
  if (!frame.size) return
  const start = revision
  if (!databaseError) void checkpointFootprints([...frame.values()], () => revision === start)
  frame.clear()
}

function record(subreddit: string, id: string) {
  if (!recording || !id || !subreddit) return
  const row = { subreddit: subreddit.toLowerCase(), id, at: Date.now() }
  // Each delivery of visible images may be the last one before a reload.
  // Stage only that group, never replay an older batch after another tab
  // cleared it or expose additions to an earlier, still pending read.
  if (!frame.size) queueMicrotask(stageFrame)
  frame.set(key(row), row)
  pending.set(key(row), row)
  if (pending.size > MAX_PHOTOS) pending.delete(pending.keys().next().value!)
  timer ??= setTimeout(flush, 150)
}

function invalidate() {
  revision++
  // No photo or community information goes into the cross-tab signal.
  write('changed', Date.now() + '-' + revision)
}

window.addEventListener('storage', event => {
  const name = event.key?.slice(prefix.length)
  if (event.key && !event.key.startsWith(prefix)) return
  if (name === 'changed') {
    // Uncommitted observations must now pass the deletion guards.
    frame.clear()
    revision++
    return
  }
  if (name) unsaved.delete(name)
  loadOptions()
  if (event.key === null) revision++
})
// Never re-stage rows here. Another tab may have cleared the board since
// the observation, so only a transaction that checks the fence can commit.
window.addEventListener('pagehide', flush)
document.addEventListener('visibilitychange', () => {
  if (document.hidden) flush()
})

export const footprints = {
  get configured() { return configured },
  get recording() { return recording },
  get show() { return show },
  get days() { return days },
  get error() {
    return preferenceError ? '浏览足迹设置暂未保存' : databaseError ? '暂时无法读写浏览足迹' : ''
  },
  setRecording(value: boolean) {
    if (value && !configured) footprints.setShow(true)
    recording = value
    configured = true
    write('recording', value ? '1' : '0')
    if (!value) flush()
  },
  setShow(value: boolean) {
    show = value
    configured = true
    write('show', value ? '1' : '0')
  },
  setDays(value: Days) {
    if (value === days) return
    // Apply the old window before extending it, even if the browser was
    // closed when those records expired. Persist the cutoff before the change.
    expiredBefore = Math.max(expiredBefore, Date.now() - Math.min(days, value) * 86_400_000)
    write('expiry', String(expiredBefore))
    days = value
    write('days', String(value))
    if (configured) void submit().then(invalidate, () => {})
  },
  revision(_subreddit: string) { return revision },
  async snapshot(subreddit: string, strict = false): Promise<ReadonlySet<string>> {
    if (!configured || !subreddit) return empty
    try {
      const keys = await submit({ read: subreddit.toLowerCase() })
      return new Set(keys.map(([, id]) => id))
    } catch (error) {
      if (strict) throw error
      return empty
    }
  },
  record,
  flush,
  async stats() {
    if (!configured) return []
    const counts = new Map<string, number>()
    for (const [sub] of await submit({ read: '' })) counts.set(sub, (counts.get(sub) ?? 0) + 1)
    return Array.from(counts, ([subreddit, count]) => ({ subreddit, count }))
  },
  async clear(subreddit?: string) {
    await submit({ clear: subreddit?.toLowerCase() ?? '' })
    invalidate()
  },
  retry() {
    for (const [name, value] of unsaved) write(name, value)
    loadOptions()
    if (databaseError && configured) void submit().then(invalidate, () => {})
  }
}
