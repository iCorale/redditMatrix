import { safari } from './playbackRate'

export const SOUND_KEY = 'redditMatrix:sound'

export function createAudioSession() {
  let context: AudioContext | undefined
  let module: Promise<void> | undefined
  const session = safari ? (navigator as Navigator & { audioSession?: { type: string } }).audioSession : undefined
  let previous: string | undefined
  let idle = true

  // An unlocked context can resume on a new clip even without a gesture.
  // If Safari still needs activation, the next gesture retries.
  function activate() {
    if (!safari) return
    if (session && previous === undefined) {
      try {
        previous = session.type
        session.type = 'playback'
      } catch { /* Some WebKit versions expose a read-only session. */ }
    }
    try {
      context ??= new AudioContext()
      if (idle || context.state !== 'running') void context.resume().catch(() => {})
      idle = false
    } catch { /* Native sound remains available without Web Audio. */ }
  }

  function release() {
    if (session && previous !== undefined) {
      try { session.type = previous } catch { /* The session may have been revoked. */ }
      previous = undefined
    }
  }

  function suspend() {
    release()
    if (!idle) void context?.suspend().catch(() => {})
    idle = true
  }

  function close() {
    release()
    void context?.close().catch(() => {})
    context = module = undefined
    idle = true
  }

  function load(url: string) {
    const owner = context!
    return module ??= owner.audioWorklet.addModule(url).catch(error => {
      if (owner === context) module = undefined
      throw error
    })
  }

  return { activate, suspend, close, load, get context() { return context } }
}

export type AudioSession = ReturnType<typeof createAudioSession>
