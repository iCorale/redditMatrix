// Passed to Playwright as an init script. All dependencies live in the page.
export function observePlayback(startup) {
  localStorage.setItem('redditMatrix:sound', '1')
  // The startup control also tracks request timing and animation-frame gaps.
  let timing, stamp, heartbeat
  if (startup) {
    timing = window.timing = { events: [], rafGaps: [] }
    let tick
    stamp = (name, v) =>
      timing.events.push([
        Date.now() - timing.click,
        name,
        v?.readyState,
        Math.round(1000 * v?.currentTime),
        v?.playbackRate,
        document.visibilityState
      ])
    heartbeat = () => {
      const at = Date.now() - timing.click
      if (tick !== undefined) timing.rafGaps.push([at, at - tick])
      tick = at
      if (!timing.done) requestAnimationFrame(heartbeat)
    }
    const nativePlay = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      if (this.src.endsWith('/1.mp4')) stamp('request-play', this)
      return nativePlay.call(this)
    }
    document.addEventListener(
      'change',
      e => {
        if (e.target.matches('select')) stamp('choice')
      },
      true
    )
    for (const type of [
      'loadstart',
      'loadedmetadata',
      'loadeddata',
      'progress',
      'playing',
      'canplay',
      'waiting',
      'error',
      'pause',
      'timeupdate',
      'ratechange',
      'stalled'
    ]) {
      document.addEventListener(
        type,
        e => {
          if (e.target instanceof HTMLVideoElement && e.target.src.endsWith('/1.mp4'))
            stamp(type, e.target)
        },
        true
      )
    }
  }
  const seen = new Set(),
    mapped = new Map()
  const filename = v => Number(v?.getAttribute('src')?.split('/').pop()?.split('.')[0])
  const elem = () => document.querySelector('.player video')
  const num = v => Array.from(seen).indexOf(v)
  const events = (window.events = [])
  let assigned = 0,
    peak = 0,
    peakPlaying = 0
  const event = (evt, v) => {
    const playing = elem()
    const alive = [...seen].filter(e => e.hasAttribute('src'))
    peak = Math.max(peak, alive.length)
    peakPlaying = Math.max(peakPlaying, alive.filter(e => !e.paused).length)
    const ranges = playing?.buffered
    events.push([
      Math.round(performance.now()),
      evt,
      filename(v),
      num(v),
      filename(playing),
      playing?.readyState,
      Math.round(1000 * playing?.currentTime),
      ranges?.length ? Math.round(1000 * ranges.end(0)) : null,
      alive.length
    ])
  }
  const remove = Element.prototype.removeAttribute
  Element.prototype.removeAttribute = function (key) {
    if (key === 'src' && this instanceof HTMLVideoElement && this.hasAttribute('src'))
      event('drop', this)
    return remove.call(this, key)
  }
  const desc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')
  Object.defineProperty(HTMLMediaElement.prototype, 'src', {
    ...desc,
    set(url) {
      if (startup && url.endsWith('/1.mp4')) stamp('src', this)
      desc.set.call(this, url)
      if (this instanceof HTMLVideoElement && url.endsWith('.mp4')) {
        assigned++
        seen.add(this)
        mapped.set(filename(this), this)
        event('create', this)
      }
    }
  })
  const logs = (window.logs = [])
  let curr, previous
  function mark(id) {
    if (startup) {
      timing.click = Date.now()
      timing.origin = performance.timeOrigin
      heartbeat()
    }
    const candidate = mapped.get(id)
    const next = filename(candidate) === id ? candidate : undefined
    curr = {
      id,
      at: performance.now(),
      warm: !!(next && next.readyState >= 2),
      pred: next ? num(next) : -1,
      waits: 0,
      spins: 0,
      errors: 0,
      rewinds: 0
    }
    logs.push(curr)
    previous = undefined
  }
  document.addEventListener(
    'click',
    e => {
      if (e.target.closest('#card-0') && !curr) mark(1)
    },
    true
  )
  document.addEventListener(
    'touchend',
    e => {
      if (window.pending && e.target.closest('.overlay')) {
        mark(window.pending)
        window.pending = 0
      }
    },
    true
  )
  for (const type of ['waiting', 'error', 'playing', 'pause', 'seeking', 'seeked'])
    document.addEventListener(
      type,
      evt => {
        const v = evt.target
        if (!curr || curr.id !== filename(v) || v !== elem()) return
        event(type, v)
        if (type === 'waiting' && curr.advance !== undefined) curr.waits++
        if (type === 'error') curr.errors++
        if (type !== 'playing') previous = undefined
      },
      true
    )
  new MutationObserver(changes => {
    for (const entry of changes)
      for (const el of entry.addedNodes) if (curr && el.matches?.('.clip-spinner')) curr.spins++
  }).observe(document, { childList: true, subtree: true })
  // Wait for two advancing, unpaused frames from one foreground playback segment.
  const request = HTMLVideoElement.prototype.requestVideoFrameCallback
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (fn) {
    const src = this.src
    return request.call(this, (now, data) => {
      if (
        curr &&
        curr.id === filename(this) &&
        src === this.src &&
        this === elem() &&
        this.readyState >= 2
      ) {
        const time = data.mediaTime
        const elapsed = Math.round(performance.now() - curr.at)
        curr.frame ??= elapsed
        if (!this.paused && !this.seeking && Number.isFinite(time)) {
          if (previous && this === previous.node && time > previous.time) {
            if (curr.advance === undefined) {
              curr.advance = elapsed
              curr.active = num(this)
            }
          } else if (previous && previous.node === this && time + 0.02 < previous.time) curr.rewinds++
          previous = { node: this, time }
        } else previous = undefined
      }
      fn(now, data)
    })
  }
  window.capture = () => {
    const node = elem(),
      alive = [...seen].filter(v => v.hasAttribute('src')),
      playing = alive.filter(v => !v.paused)
    if (node && curr)
      Object.assign(curr, {
        seconds: Math.round(node.currentTime * 100) / 100,
        speed: node.playbackRate,
        muted: node.muted,
        tracks: node.audioTracks?.length,
        enabled: node.audioTracks?.[0]?.enabled,
        playing: playing.length,
        running: playing[0] === node,
        current: filename(node),
        duration: Math.round(performance.now() - curr.at),
        status: document.querySelector('.resume-video,.detail-error')?.textContent
      })
    return {
      peak,
      peakPlaying,
      active: alive.length,
      playing: playing.length,
      created: seen.size,
      assigned,
      at: curr?.at,
      now: performance.now(),
      current: curr
    }
  }
}
