import type { DeepVisit, VisitStart } from '@utils/viewer/deepVisit'

type StartVisit = (info: VisitStart) => DeepVisit
// Only the on-demand report can opt in. Never restore deep probes on reload.
let startVisit = $state.raw<StartVisit>()

const KEY = 'redditMatrix:debug'
let enabled = $state(false)

function save(value: boolean) {
  enabled = value
  if (!value) startVisit = undefined
  try {
    if (value) sessionStorage.setItem(KEY, '1')
    else sessionStorage.removeItem(KEY)
  } catch { /* keep the choice in memory when storage is blocked */ }
}

export const measurement = {
  get enabled() { return enabled },
  get startVisit() { return enabled ? startVisit : undefined },
  setDepth(start?: StartVisit) { startVisit = enabled ? start : undefined },

  // Run before mounting the router, while the original query is still available.
  initialize() {
    const flag = new URLSearchParams(location.search).get('debug')
    if (flag === '1' || flag === '0') {
      save(flag === '1')
      return
    }
    try {
      enabled = sessionStorage.getItem(KEY) === '1'
    } catch {
      enabled = false
    }
  },

  set(value: boolean) {
    save(value)
    // Only update existing debug links so a reload respects the latest choice.
    const url = new URL(location.href)
    const flag = url.searchParams.get('debug')
    if (flag !== (value ? '0' : '1')) return
    url.searchParams.set('debug', value ? '1' : '0')
    try {
      history.replaceState(history.state, '', url)
    } catch { /* history updates may be blocked independently of storage */ }
  }
}
