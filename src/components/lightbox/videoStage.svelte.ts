import type { VisitSummary } from '@utils/viewer/deepVisit'
import type VideoPlayer from '../VideoPlayer.svelte'
import type { Post } from '@utils/feed/model'
import { clipFrame, type ClipFrame } from '@utils/viewer/preload'

interface View {
  readonly resources?: Pick<VisitSummary, 'releasedVideos'>
  readonly id: string
  readonly player: ReturnType<typeof VideoPlayer> | undefined
  readonly sound: boolean
  readonly entering: boolean
  readonly waiting: boolean
  readonly failed: boolean
  revealed(id: string): void
}

// The queue owns predictions until take(). VideoPlayer owns the selected
// surface. Only a released slide belongs to the stage, in its original host
// (moving a paused video to a new parent can restart the download in WebKit).
export function createVideoStage(view: View) {
  let slot = $state(0)
  let departing = $state.raw<HTMLVideoElement>()
  let promoted = $state.raw<HTMLVideoElement>()
  // Playback permission can belong to one element for the whole session.
  // Its source is still released normally when it leaves the screen.
  let soundPlayer: HTMLVideoElement | undefined
  let warmed = $state.raw<ClipFrame>()
  let outgoing = $state.raw<ClipFrame>()
  let returning = $state.raw<ClipFrame>()
  let incoming = $state.raw<ClipFrame>()

  function selectSoundPlayer(enabled: boolean) {
    soundPlayer = enabled ? view.player?.surface() : undefined
  }

  function switchTo(leaving: Post, target: Post, animate: boolean, wasReady: boolean,
    take: (id: string, requireMetadata: boolean) => HTMLVideoElement | undefined) {
    const player = view.player
    const transfer = take(target.id, !!player && view.sound && !wasReady && !promoted)
    const node = player?.surface()
    // Sound may already be on when opening the viewer. A later preview
    // presenting a frame (even without an audio track) proves nothing about sound.
    if (view.sound && !player?.status.blocked) soundPlayer ??= node

    const sliding = animate && !!leaving.embedUrl
    const keep = sliding && node && node.readyState >= 2 && (!target.embedUrl || (!view.sound && transfer))
    departing = keep ? player?.releaseSurface() : undefined
    if (departing) slot = 1 - slot

    // Capture before changing promoted, which changes player.surface().
    const previous = returning
    const frame = leaving.embedUrl ? clipFrame(leaving.id, node) : undefined
    outgoing = sliding && !departing ? frame ?? incoming : undefined
    returning = outgoing ?? frame
    if (transfer || !view.sound || !target.embedUrl) promoted = transfer
    else if (!player) promoted = soundPlayer
    incoming = warmed?.id === target.id ? warmed : previous?.id === target.id ? previous : undefined
    return transfer
  }

  function restoreSoundPlayer(node: HTMLVideoElement) {
    if (!soundPlayer || node === soundPlayer || promoted !== node || !view.sound) return false
    incoming = clipFrame(view.id, node) ?? incoming
    promoted = soundPlayer
    return true
  }

  function preview(id: string) {
    return outgoing?.id === id ? outgoing : warmed?.id === id ? warmed : returning?.id === id ? returning : undefined
  }

  $effect(() => {
    const node = departing
    if (!node) return
    return () => {
      node.remove()
      if (view.resources) view.resources.releasedVideos++
      node.removeAttribute('src')
      node.load()
    }
  })

  $effect(() => {
    if (!view.entering) {
      departing = undefined
      outgoing = undefined
    }
    if ((view.player?.status.ready && unveiling !== view.id) || view.failed) incoming = undefined
  })

  // A submitted frame can still be missing from the first composite above
  // the poster. Wait for presentation on top, or two paints while paused.
  let unveiling = $state<string>()
  $effect.pre(() => {
    if (view.waiting) unveiling = view.id
  })
  $effect(() => {
    const id = unveiling
    const player = view.player
    if (!id || id !== view.id || view.waiting || view.failed || !player) return
    const node = player.surface()
    let active = true
    let paint = 0
    let frame: number | undefined
    const done = () => {
      if (!active || unveiling !== id) return
      unveiling = undefined
      view.revealed(id)
    }
    // React to pause even if a previously requested frame never arrives.
    if (!player.status.paused && node.requestVideoFrameCallback) frame = node.requestVideoFrameCallback(done)
    else paint = requestAnimationFrame(() => { paint = requestAnimationFrame(done) })
    return () => {
      active = false
      cancelAnimationFrame(paint)
      if (frame !== undefined) node.cancelVideoFrameCallback(frame)
    }
  })

  return {
    get slot() { return slot },
    get departing() { return departing },
    get promoted() { return promoted },
    get incoming() { return incoming },
    get veiled() { return view.waiting || (unveiling === view.id && !view.failed) },
    warm(frame?: ClipFrame) { warmed = frame },
    switchTo, preview, selectSoundPlayer, restoreSoundPlayer
  }
}
