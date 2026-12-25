type AudioTrack = { enabled: boolean }
export type Media = HTMLVideoElement & { audioTracks?: ArrayLike<AudioTrack> }

// Safari uses one audio algorithm at exactly 1× and another at every other
// speed. Swapping them while playing jumps back to a keyframe and stops the
// clock, so normal speed stays just off 1×. Only WebKit exposes audioTracks.
// Its Linux port unmutes a video at any speed but 1×, so leave that one alone.
export const safari = typeof HTMLMediaElement !== 'undefined' && 'audioTracks' in HTMLMediaElement.prototype &&
  !navigator.platform.startsWith('Linux')
export const mediaRate = (rate: number) => safari && rate === 1 ? 1.001 : rate

// Safari also freezes the picture for up to 0.3s to restart audible sound at
// a new speed. Without an audio track the picture runs on. The track needs a
// moment to stop first. Waiting before it returns only lengthens the silence.
export const STOP_MS = 100

export function createRateSwitch() {
  let timer: ReturnType<typeof setTimeout> | undefined
  let silenced: AudioTrack[] = []
  let target: number | undefined

  /** Bring the sound back now, dropping a change that has not happened yet. */
  function settle() {
    clearTimeout(timer)
    for (const track of silenced) track.enabled = true
    silenced = []
  }

  function set(node: Media, rate: number) {
    const value = mediaRate(rate)
    if (node.paused || node.seeking || node.muted) {
      if (node.playbackRate !== value) node.playbackRate = value
      return settle()
    }
    if (silenced.length && value === target) return
    target = value
    if (node.playbackRate === value) return settle()
    if (!silenced.length)
      silenced = Array.from(node.audioTracks ?? []).filter(track => track.enabled)
    if (!silenced.length) {
      node.playbackRate = value
      return
    }
    clearTimeout(timer)
    for (const track of silenced) track.enabled = false
    timer = setTimeout(() => {
      node.playbackRate = value
      settle()
    }, STOP_MS)
  }

  return { set, settle }
}
