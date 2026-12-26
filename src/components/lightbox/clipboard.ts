import { showToast } from '@store/toast.svelte'

// A view has one clipboard. A later share, link or measurement request
// supersedes any pending feedback from its previous request.
export function createClipboardSession(active: () => boolean = () => true) {
  let version = 0
  let withdraw: (() => void) | undefined

  function cancel() {
    version++
    withdraw?.()
    withdraw = undefined
  }

  function start() {
    cancel()
    const id = version
    const current = () => id === version && active()
    return {
      current,
      notify(message: string) { if (current()) withdraw = showToast(message) },
      release() { if (id === version) cancel() }
    }
  }

  return { cancel, start }
}

export type ClipboardSession = ReturnType<typeof createClipboardSession>
