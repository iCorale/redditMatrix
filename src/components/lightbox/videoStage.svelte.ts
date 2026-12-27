import { onDestroy } from 'svelte'
import type { VisitSummary } from '@utils/viewer/deepVisit'
import type VideoPlayer from '../VideoPlayer.svelte'
import type { Post } from '@utils/feed/model'
import { clipSource } from '@utils/viewer/clipSource'
import type { ClipTransfer, VideoSelection } from '@utils/viewer/clipQueue'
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
  let selection = $state.raw<VideoSelection>()
  // Playback permission can belong to one element for the whole session.
  // Its source is still released normally when it leaves the screen.
  let soundPlayer: HTMLVideoElement | undefined
  let warmed = $state.raw<ClipFrame>()
  let returning = $state.raw<ClipFrame>()
  let incoming = $state.raw<ClipFrame>()

  function selectSoundPlayer(enabled: boolean) {
    soundPlayer = enabled ? view.player?.surface() : undefined
  }

  // A restored surface may have decoded frame zero while the user is
  // still looking at a later frame. Only copy a surface we have revealed.
  function snapshot(id: string, visible?: HTMLVideoElement) {
    return clipFrame(id, visible) ?? (incoming?.id === id ? incoming : undefined)
  }

  function switchTo(leaving: Post, target: Post, animate: boolean, wasReady: boolean, at: number,
    take: (id: string, requireMetadata: boolean, src: string | null) => ClipTransfer | undefined) {
    clearDeparture()
    const player = view.player
    const transfer = take(target.id, !!player && view.sound && !wasReady && !selection, clipSource(target))
    const node = player?.surface()
    // Sound may already be on when opening the viewer. A later preview
    // presenting a frame (even without an audio track) proves nothing about sound.
    // Changing the preference on an error screen cannot grant permission
    // to a retired element that has never played with sound.
    if (view.sound && player?.status.playback && !player.status.blocked) soundPlayer ??= node

    const sliding = animate && !!leaving.embedUrl
    const visible = wasReady && player?.status.playback ? node : undefined
    const keep = sliding && visible && visible.readyState >= 2 && (!target.embedUrl || (!view.sound && transfer))
    const next = preview(target.id)
    // WebKit can block drawImage after pause(). Copy the live frame first,
    // then stop this binding and free its source before the next preview.
    returning = leaving.embedUrl ? snapshot(leaving.id, visible) : undefined
    departing = player?.retire(!!keep, at)
    if (departing) slot = 1 - slot

    // An unpromoted player already owns its element. Keep that distinction
    // for the next handoff's metadata gate, including a rapid second swipe.
    if (transfer || !target.embedUrl || !view.sound) selection = transfer
    else if (!node) selection = soundPlayer && { node: soundPlayer, origin: 'authorized' }
    else if (selection) selection = { node, origin: 'current' }
    incoming = next
    return transfer
  }

  function restoreSoundPlayer(node: HTMLVideoElement) {
    if (!soundPlayer || node === soundPlayer || selection?.node !== node || !view.sound) return false
    // Permission can also be denied on resume, after the viewer has sought.
    // This position belongs only to the handoff within this post.
    const resumeAt = node.currentTime
    incoming = snapshot(view.id, view.player?.status.ready ? node : undefined)
    view.player?.retire(false)
    selection = { node: soundPlayer, origin: 'authorized', resumeAt }
    return true
  }

  function preview(id: string) {
    // Preload the opening frame for playback, but don't let it replace
    // the last visible frame under the finger during a reverse swipe.
    return returning?.id === id ? returning : warmed?.id === id ? warmed : undefined
  }

  // A rapid return can mount the authorized element again before a
  // reactive cleanup would run. Settle the old host synchronously.
  function clearDeparture() {
    const node = departing
    if (!node) return
    departing = undefined
    node.remove()
    if (view.resources) view.resources.releasedVideos++
    node.removeAttribute('src')
    node.load()
  }
  onDestroy(clearDeparture)

  $effect(() => {
    if (!view.entering) clearDeparture()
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
    const binding = player.status.playback
    if (!binding) return
    let active = true
    let paint = 0
    let frame: number | undefined
    const done = () => {
      if (!active || unveiling !== id || view.id !== id || view.player?.status.playback !== binding) return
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
    get selection() { return selection },
    get incoming() { return incoming },
    get veiled() { return view.waiting || (unveiling === view.id && !view.failed) },
    warm(frame?: ClipFrame) { warmed = frame },
    switchTo, preview, selectSoundPlayer, restoreSoundPlayer
  }
}
