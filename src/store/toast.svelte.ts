export type Toast = {
  id: number
  message: string
  action?: { label: string; run: () => void }
}

let current = $state.raw<Toast | null>(null)
let seq = 0
let timer: ReturnType<typeof setTimeout> | undefined

export function currentToast() {
  return current
}

export function showToast(message: string, action?: Toast['action'], duration = 2600) {
  clearTimeout(timer)
  const id = ++seq
  current = { id, message, action }
  timer = setTimeout(() => {
    if (current?.id === id) dismissToast()
  }, duration)
}

export function dismissToast() {
  clearTimeout(timer)
  current = null
}

// A previous toast can still receive a click during its exit transition.
export function runToastAction(id: number) {
  if (current?.id !== id) return
  const action = current.action
  dismissToast()
  action?.run()
}
