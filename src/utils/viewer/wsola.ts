// These globals live only in AudioWorkletGlobalScope.
declare const sampleRate: number, currentTime: number
declare class AudioWorkletProcessor { port: MessagePort }
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void

class Wsola extends AudioWorkletProcessor {
  private readonly hop = Math.round(sampleRate * 0.020)
  private readonly search = Math.round(sampleRate * 0.012)
  private readonly fade = Float32Array.from({ length: this.hop }, (_, i) => 0.5 - 0.5 * Math.cos(Math.PI * i / this.hop))
  private channels: Float32Array[] = []
  private out: Float32Array[] = []
  private length = 0
  private playing = false
  private done = false
  private fading = false
  private tail = new Float32Array(0)
  private token = 0
  private blocks = 0
  private rate = 1
  private trim = 1
  private step = 1
  private pos = 0
  private last = -1
  private index = this.hop

  constructor() {
    super()
    this.port.onmessage = ({ data }) => {
      switch (data.type) {
        case 'init': {
          // AAC padding and missing tails must never move the video loop.
          this.length = Math.max(1, Math.round(data.duration * sampleRate))
          this.channels = data.channels
          this.tail = new Float32Array(this.channels.length)
          this.out = this.channels.map(channel => {
            const end = Math.min(channel.length, this.length)
            const edge = Math.min(Math.floor(end / 2), Math.round(sampleRate * 0.003))
            for (let i = 0; i < edge; i++) {
              channel[i] *= i / edge
              channel[end - 1 - i] *= i / edge
            }
            return new Float32Array(this.hop)
          })
          this.port.postMessage({ type: 'ready' })
          break
        }
        case 'sync':
          if (this.playing && !data.playing) this.fading = true
          this.playing = data.playing
          this.token = data.token
          if (!this.playing) break
          this.rate = data.rate
          this.trim = 1
          this.pos = this.wrap((data.pos + (currentTime - data.at) * this.rate) * sampleRate)
          // Keep the current grain and its tail across a clock correction.
          // After silence, overlap with zero instead.
          if (!data.jump) {
            this.last = -1
            this.index = this.hop
          }
          break
        case 'rate':
          this.rate = data.rate
          this.trim = 1
          break
        case 'trim':
          this.trim = data.value
          break
        case 'dispose':
          this.fading ||= this.playing
          this.playing = false
          this.done = true
          this.channels = this.out = []
          this.port.close()
      }
    }
  }

  private wrap(x: number) {
    return (x % this.length + this.length) % this.length
  }

  // Share one correlation peak between channels to preserve stereo phase.
  private match(target: number, ref: number) {
    if (ref < 0 || target === ref) return target
    const x = this.channels[0], n = this.length
    let best = -Infinity, pick = target
    for (let d = -this.search; d <= this.search; d += 2) {
      const at = this.wrap(target + d)
      let sum = 0, norm = 1e-9
      for (let i = 0; i < this.hop; i += 4) {
        const value = x[at + i < n ? at + i : (at + i) % n] ?? 0
        sum += value * (x[ref + i < n ? ref + i : (ref + i) % n] ?? 0)
        norm += value * value
      }
      const score = sum / Math.sqrt(norm)
      if (score > best) { best = score; pick = at }
    }
    return pick
  }

  private overlap() {
    const n = this.length
    const ref = this.last < 0 ? -1 : (this.last + this.hop) % n
    const at = this.match(this.wrap(Math.round(this.pos)), ref)
    for (let k = 0; k < this.channels.length; k++) {
      const x = this.channels[k], y = this.out[k]
      for (let i = 0; i < this.hop; i++) {
        const tail = ref < 0 ? 0 : x[(ref + i) % n] ?? 0
        y[i] = tail + ((x[(at + i) % n] ?? 0) - tail) * this.fade[i]
      }
    }
    this.last = at
    this.step = this.rate * this.trim
    this.index = 0
  }

  process(_: Float32Array[][], outputs: Float32Array[][]) {
    // Only one sample per channel survives disposal. Finish this block even
    // if a new sync arrived before the audio thread rendered the stop.
    if (this.fading) {
      this.fading = false
      const output = outputs[0], frames = output[0].length
      for (let k = 0; k < output.length; k++) {
        const last = this.tail[k]
        for (let i = 0; i < frames; i++) output[k][i] = last - last * ((i + 1) / frames)
      }
      this.tail.fill(0)
      return !this.done
    }
    if (!this.playing) return !this.done
    const output = outputs[0], frames = output[0].length
    for (let i = 0; i < frames; i++) {
      if (this.index === this.hop) this.overlap()
      for (let k = 0; k < output.length; k++) output[k][i] = this.out[k][this.index]
      this.index++
      this.pos += this.step
      if (this.pos >= this.length) this.pos %= this.length
    }
    for (let k = 0; k < output.length; k++) this.tail[k] = output[k][frames - 1]
    if (++this.blocks % 8 === 0) this.port.postMessage({
      type: 'position', token: this.token, pos: this.pos / sampleRate,
      at: currentTime + frames / sampleRate, step: this.step
    })
    return true
  }
}

registerProcessor('wsola', Wsola)
