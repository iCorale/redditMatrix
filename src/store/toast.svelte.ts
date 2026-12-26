export type Toast = {
  id: number
  message: string
  guide?: boolean
  action?: { label: string; run: () => void }
}

let seq = 0

// An undo and a short result may share the same surface, but each keeps
// its own deadline. A late completion can withdraw only its own result.
function createSlot() {
  let current = $state.raw<Toast | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined

  function clear() {
    clearTimeout(timer)
    current = null
  }

  function publish(item: Omit<Toast, 'id'>, duration = 2600) {
    clearTimeout(timer)
    const id = ++seq
    current = { id, ...item }
    const withdraw = () => {
      if (current?.id === id) clear()
    }
    timer = setTimeout(withdraw, duration)
    return withdraw
  }

  return { get value() { return current }, clear, publish }
}

const actions = createSlot()
const results = createSlot()
type ToastRow = Toast & { result?: string }

// A background storage failure may need a retry while an undo is live.
// Storage recovery clears only the failure it owns.
export const saveNotice = createSlot()

export function currentToast(): ToastRow | null {
  const action = actions.value ?? saveNotice.value
  const result = results.value
  return action && result ? { ...action, result: result.message } : action ?? result
}

export function toastRows(): ToastRow[] {
  const primary = currentToast()
  if (!primary) return []
  return actions.value && saveNotice.value ? [primary, saveNotice.value] : [primary]
}

export function showToast(message: string, action?: Toast['action'], duration = 2600) {
  if (!action) return results.publish({ message }, duration)
  results.clear()
  return actions.publish({ message, action }, duration)
}

// Teaching hints belong to the grid. Never replace a result or its undo button.
export function showGridGuide(message: string, duration: number) {
  if (actions.value || saveNotice.value || (results.value && !results.value.guide)) return false
  results.publish({ message, guide: true }, duration)
  return true
}

export function endGridGuide() {
  if (results.value?.guide) results.clear()
}

export function dismissToast() {
  actions.clear()
  saveNotice.clear()
  results.clear()
}

// A previous toast can still receive a click during its exit transition.
export function runToastAction(id: number) {
  const slot = saveNotice.value?.id === id ? saveNotice : actions
  if (slot.value?.id !== id) return
  const action = slot.value.action
  slot.clear()
  action?.run()
}
