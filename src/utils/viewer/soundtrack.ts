import type { AudioSession } from './audioSession'
import { playableSeconds } from './clipQueue'
import { mediaRate, STOP_MS, type createRateSwitch, type Media } from './playbackRate'
import workletUrl from './wsola.ts?worker&url'

const MAX_BYTES = 24 * 1024 * 1024
const MAX_SECONDS = 120
const limit = new Error('size')

async function download(url: string, signal: AbortSignal) {
  const response = await fetch(url, { signal })
  signal.throwIfAborted()
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {})
    throw Error('download')
  }
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  if (Number(response.headers.get('Content-Length')) > MAX_BYTES) throw limit
  // CORS and chunked responses can hide the size. Bound even a bad header.
  for (;;) {
    const { done, value } = await reader.read()
    signal.throwIfAborted()
    if (done) break
    size += value.byteLength
    if (size > MAX_BYTES) throw limit
    chunks.push(value)
  }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.length
  }
  return bytes.buffer
}

async function soundtrackBytes(src: string, signal: AbortSignal) {
  const url = new URL(src)
  if (url.hostname === 'media.redgifs.com' && /\.mp4$/i.test(url.pathname) && !/-mobile\.mp4$/i.test(url.pathname)) {
    url.pathname = url.pathname.replace(/\.mp4$/i, '-mobile.mp4')
    try { return await download(url.href, signal) }
    catch (error) {
      if (signal.aborted || error === limit) throw error
    }
  }
  return download(src, signal)
}

export type SoundEvent = { type: 'prepare' | 'ready' | 'change' | 'jump'; reason?: string }

// Each audible source owns its requests, messages and pending speed. A
// promoted or reused element starts a fresh lifetime even for the same URL.
export function createSoundtrack(video: Media, audio: AudioSession, speed: ReturnType<typeof createRateSwitch>,
  reserve: (busy: boolean) => void, measure?: (event: SoundEvent) => void) {
  audio.activate()
  const controller = new AbortController()
  const { signal } = controller
  let context: AudioContext
  const startTime = video.currentTime
  let node: AudioWorkletNode | undefined
  let gain: GainNode | undefined
  let running = !video.paused && !video.seeking && video.readyState >= 3
  let following = false
  let ready = false
  let ours = false
  let failure = ''
  let token = 0
  let large = 0
  let pending: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let watchdog: ReturnType<typeof setTimeout> | undefined
  let silenced: { enabled: boolean }[] = []

  function restore() {
    for (const track of silenced) track.enabled = true
    silenced = []
    ours = false
  }

  function stop() {
    controller.abort()
    clearTimeout(timer)
    clearTimeout(watchdog)
    reserve(false)
    // A live worklet needs its last render block to fade out.
    if (node) {
      node.onprocessorerror = node.port.onmessage = null
      node.port.postMessage({ type: 'dispose' })
      node.port.close()
    }
    gain = node = undefined
    ready = false
  }

  function fail(reason: string) {
    if (signal.aborted) return
    failure = reason
    stop()
    if (ours) {
      // A failed processor must not leave the picture playing in silence.
      if (pending !== undefined) speed.set(video, pending)
      restore()
      video.muted = false
    }
  }

  function latency() {
    return (context.baseLatency || 0) + (context.outputLatency || 0)
  }

  function sync(jump = false) {
    if (!ready) return
    const playing = running && !video.paused && !video.seeking
    const active = context.state === 'running'
    if (ours && playing && !active) {
      watchdog ??= setTimeout(() => {
        watchdog = undefined
        if (!video.paused && context.state !== 'running') fail('音频中断')
      }, 500)
    } else {
      clearTimeout(watchdog)
      watchdog = undefined
    }
    if (!jump && following === (playing && active)) return
    following = playing && active
    large = 0
    node?.port.postMessage({
      type: 'sync', playing: following, jump, token: ++token, at: context.currentTime,
      pos: video.currentTime + latency() * video.playbackRate, rate: video.playbackRate
    })
  }

  function message({ data }: MessageEvent) {
    if (signal.aborted) return
    if (data.type === 'ready') {
      ready = true
      measure?.({ type: 'ready' })
      sync()
    } else if (data.type === 'position' && data.token === token && following) {
      if (video.paused || video.seeking || context.state !== 'running') return sync()
      // Compare the sample at the speaker, taking the short way across a loop.
      const audible = data.pos + (context.currentTime - data.at - latency()) * data.step
      let error = video.currentTime - audible
      error -= Math.round(error / video.duration) * video.duration
      large = Math.abs(error) > 0.3 ? large + 1 : 0
      if (large >= 10) {
        measure?.({ type: 'jump' })
        sync(true)
      } else node?.port.postMessage({ type: 'trim', value: 1 + Math.max(-0.1, Math.min(0.1, error)) })
    }
  }

  function prepare() {
    if (signal.aborted || context || !video.audioTracks?.length || !(video.duration > 0)) return
    if (video.duration > MAX_SECONDS) return fail('超限')
    if (!audio.context || video.paused || video.seeking) return
    // Reserve bandwidth before the scheduler sees loadeddata, but wait for
    // actual playback before fetching. Empty ranges need an advancing clock.
    reserve(true)
    if (!running || video.readyState < 3) return
    if (video.buffered.length ? playableSeconds(video) < 2 : video.readyState < 4 || video.currentTime <= startTime) return
    context = audio.context
    context.addEventListener('statechange', () => sync(), { signal })
    measure?.({ type: 'prepare' })
    void load()
  }

  async function load() {
    let reason = '下载失败'
    try {
      const [bytes] = await Promise.all([
        soundtrackBytes(video.src, signal),
        audio.load(workletUrl).catch(error => { reason = '处理器失败'; throw error })
      ])
      if (signal.aborted) return
      reserve(false)
      reason = '解码失败'
      const buffer = await context.decodeAudioData(bytes)
      if (signal.aborted) return
      reason = '处理器失败'
      node = new AudioWorkletNode(context, 'wsola', {
        numberOfInputs: 0, outputChannelCount: [buffer.numberOfChannels]
      })
      gain = context.createGain()
      gain.gain.value = 0
      node.connect(gain).connect(context.destination)
      node.onprocessorerror = () => {
        gain?.disconnect()
        node?.disconnect()
        fail('处理器失败')
      }
      node.port.onmessage = message
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i))
      node.port.postMessage({ type: 'init', channels, duration: video.duration }, channels.map(c => c.buffer))
    } catch (error) { fail(error === limit ? '超限' : reason) }
  }

  function resume() {
    running = !video.paused && !video.seeking && video.readyState >= 3
    prepare()
    sync()
  }
  for (const event of ['playing', 'seeked', 'timeupdate']) video.addEventListener(event, resume, { signal })
  for (const event of ['waiting', 'pause', 'seeking', 'ended']) video.addEventListener(event, () => {
    if (event === 'pause' && !video.paused) return
    running = false
    if (!context) reserve(false)
    sync()
  }, { signal })
  for (const event of ['loadedmetadata', 'loadeddata', 'progress']) video.addEventListener(event, prepare, { signal })
  video.addEventListener('ratechange', () => {
    if (ready && !ours) node?.port.postMessage({ type: 'rate', rate: video.playbackRate })
  }, { signal })
  prepare()

  function apply(rate: number) {
    speed.set(video, rate)
    node?.port.postMessage({ type: 'rate', rate: video.playbackRate })
  }

  function set(rate: number) {
    if (!video.audioTracks?.length || video.paused || video.seeking) {
      pending = undefined
      return speed.set(video, rate)
    }
    const same = mediaRate(rate) === video.playbackRate
    if (!ours) {
      if (same) return speed.settle()
      if (!ready || !following || context.state !== 'running') {
        measure?.({ type: 'change', reason: failure || (audio.context?.state !== 'running' ? '音频未运行' : '未备好') })
        return speed.set(video, rate)
      }
      ours = true
      const now = context.currentTime
      gain!.gain.setValueAtTime(0, now)
      gain!.gain.linearRampToValueAtTime(1, now + 0.010)
      video.muted = true
      speed.settle()
      silenced = Array.from(video.audioTracks).filter(track => track.enabled)
      for (const track of silenced) track.enabled = false
      // Keep the original deadline even when the finger comes up early.
      timer = setTimeout(() => {
        timer = undefined
        if (pending !== undefined) apply(pending)
        pending = undefined
      }, STOP_MS)
    }
    if (pending === rate || (same && pending === undefined)) return
    measure?.({ type: 'change' })
    if (timer !== undefined) pending = same ? undefined : rate
    else apply(rate)
  }

  function dispose(leaving: boolean) {
    if (!signal.aborted) stop()
    if (leaving) video.pause()
    else video.muted = true
    speed.settle()
    restore()
    if (leaving) video.muted = false
  }

  return { set, dispose }
}
