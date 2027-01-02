import { checkpointFootprints, MAX_PHOTOS, readFrames, updateFootprints, type Footprint, type FootprintQuery } from './footprintDatabase'

export type FootprintMode = 'seen' | 'unseen' | 'off'
export type FootprintHistory = { ids: ReadonlySet<string>; resumes: ReadonlyMap<string, string> }
type Days = 7 | 30 | 90
const prefix = 'redditMatrix:footprints:'
const empty = new Set<string>()
let recording = $state(false)
let mode = $state<FootprintMode>('off')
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
    mode = marks === 'unseen' ? 'unseen' : marks === '1' || (marks === null && recording) ? 'seen' : 'off'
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
// Local selections can share a clock tick. Clear the entire tick, including
// fractions from a peer, and start subsequent local observations after it.
let last = 0
let afterClear = 0
function stamp(clearing = false) {
  const now = Math.max(Date.now(), afterClear)
  if (clearing) {
    afterClear = now + 1
    return now + 0.999
  }
  last = Math.floor(last) === now ? Math.min(now + 0.999, last + 0.001) : now
  return last
}

const failed = new Map<string, Footprint>()

// A later grid observation updates the footprint, never the album position.
// Carry a prior selection only within its batch, never into a later frame.
function collect(target: Map<string, Footprint>, row: Footprint) {
  const name = row.subreddit + '/' + row.id
  const resume = target.get(name)?.resume
  target.set(name, !row.resume && resume ? { ...row, resume } : row)
  if (target.size > MAX_PHOTOS) target.delete(target.keys().next().value!)
}

// Detach the current batch before yielding. Later scroll frames belong to the
// next batch, even if the previous visit is still waiting on the database.
function submit(operation: Pick<FootprintQuery, 'read' | 'clear' | 'resumes'> = {}) {
  clearTimeout(timer)
  timer = undefined
  const query = { until: stamp(operation.clear !== undefined), days, expiredBefore, ...operation }
  const batch = [...pending.values()]
  pending.clear()
  stageFrame()
  queued++
  const reserved = readFrames().catch(() => undefined)
  const result = tail.then(async () => {
    for (const row of batch) collect(failed, row)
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

function record(subreddit: string, id: string, gallery?: string) {
  if (!recording || !id || !subreddit) return
  const row: Footprint = { subreddit: subreddit.toLowerCase(), id, at: stamp() }
  if (gallery) row.resume = { gallery, at: row.at }
  // Each delivery of visible images may be the last one before a reload.
  // Stage only that group, never replay an older batch after another tab
  // cleared it or expose additions to an earlier, still pending read.
  if (!frame.size) queueMicrotask(stageFrame)
  collect(frame, row)
  collect(pending, row)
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
  get show() { return mode !== 'off' },
  get mode() { return mode },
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
    footprints.setMode(value ? 'seen' : 'off')
  },
  setMode(value: FootprintMode) {
    mode = value
    configured = true
    write('show', value === 'unseen' ? 'unseen' : value === 'seen' ? '1' : '0')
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
  async visit(subreddit: string): Promise<FootprintHistory> {
    const resumes = new Map<string, string>()
    if (!configured || !subreddit) return { ids: empty, resumes }
    const keys = await submit({ read: subreddit.toLowerCase(), resumes })
    return { ids: new Set(keys.map(([, id]) => id)), resumes }
  },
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
