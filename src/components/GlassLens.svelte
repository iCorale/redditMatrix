<script module lang="ts">
  import { backdrop } from './lensBackdrop'
  import { DEFAULT_GLASS, theme } from '@store/theme'

  // Keep the CSS surfaces and displacement map on the same live value.
  let draft = $state<number>()
  export const glass = {
    set preview(value: number | undefined) { draft = value },
    get weight() { return draft ?? theme.current.glass ?? DEFAULT_GLASS }
  }

  // Geometry is independent of thickness and motion. Keep a small, bounded
  // cache of encoded maps, never decoded images or copies of the feed.
  const webkit = typeof CSS !== 'undefined' && CSS.supports('-webkit-backdrop-filter', 'blur(1px)')
  const maps = new Map<string, string>()
  function displacement(width: number, height: number, radius: number) {
    const key = [width, height, radius].join()
    const cached = maps.get(key)
    if (cached) return cached
    const canvas = document.createElement('canvas')
    const scale = Math.min(1, 1024 / width, 256 / height)
    const w = canvas.width = Math.ceil(width * scale)
    const h = canvas.height = Math.ceil(height * scale)
    const context = canvas.getContext('2d')
    if (!context) return
    const image = context.createImageData(w, h)
    const pixels = image.data
    // Distance and outward normal of a rounded rectangle. The bevel is a
    // circular arc. Refract its normal through glass with index 1.5.
    const unit = Math.min(width, height)
    const sx = webkit ? unit / width : 1
    const sy = webkit ? unit / height : 1
    const bevel = Math.min(14, radius * 0.7)
    for (let y = 0, i = 0; y < h; y++) {
      const v = ((y + 0.5) / h - 0.5) * height
      const dy = Math.max(0, Math.abs(v) + radius - height / 2)
      for (let x = 0; x < w; x++, i += 4) {
        const u = ((x + 0.5) / w - 0.5) * width
        const dx = Math.max(0, Math.abs(u) + radius - width / 2)
        const length = Math.sqrt(dx * dx + dy * dy)
        const slope = Math.min(1, 1 + (length - radius) / bevel)
        let bend = 0
        if (slope > 0 && length) {
          bend = 160 * Math.sin(Math.asin(slope) - Math.asin(slope / 1.5)) / length
          pixels[i + 2] = 30 * slope ** 5 * Math.abs((dx * Math.sign(u) + dy * Math.sign(v)) / length)
        }
        pixels[i] = 128 - sx * bend * dx * Math.sign(u)
        pixels[i + 1] = 128 - sy * bend * dy * Math.sign(v)
        pixels[i + 3] = 255
      }
    }
    context.putImageData(image, 0, 0)
    const url = canvas.toDataURL()
    if (maps.size >= 16) maps.delete(maps.keys().next().value!)
    maps.set(key, url)
    return url
  }

  let serial = 0
  let filters = $state.raw<{ id: string; href: string; unit: number }[]>([])
  export function lens(node: HTMLElement) {
    const id = 'rm-lens-' + ++serial
    const release = () => { filters = filters.filter(item => item.id !== id) }
    // WebKit can report the panel between removing its hint and laying
    // out the first reading. Size the observed canvas outside that delivery
    // cycle, before the backdrop samples the new bounds.
    let frame = 0
    const observer = new ResizeObserver(() => {
      if (!copy) return update()
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(update)
    })
    const copy = webkit ? backdrop(node) : undefined
    function update() {
      if (!node.isConnected) return
      const pseudo = node.classList.contains('rm-glass-before')
      const face = getComputedStyle(node, pseudo ? '::before' : null)
      const w = pseudo ? Math.round(parseFloat(face.width)) : node.offsetWidth
      const h = pseudo ? Math.round(parseFloat(face.height)) : node.offsetHeight
      if (!w || !h) return
      if (copy) {
        copy.layer.style.clipPath = 'inset(0 round ' + face.borderRadius + ')'
        if (pseudo) Object.assign(copy.layer.style, { left: face.left, top: face.top, width: face.width, height: face.height })
      }
      const radius = Math.min(w / 2, h / 2, parseFloat(face.borderRadius))
      const href = displacement(w, h, radius)
      if (!href) return
      release()
      filters = [...filters, { id, href, unit: webkit ? Math.min(w, h) : 1 }]
      node.style.setProperty('--glass-refraction', 'url(#' + id + ')')
    }
    // Pointer light stays on the decoration; never move a hit target.
    function light(e: PointerEvent) {
      if (e.pointerType === 'touch' || matchMedia('(prefers-reduced-motion: reduce)').matches) return
      node.style.setProperty('--flare-x', e.clientX - node.getBoundingClientRect().left + 'px')
    }
    const reset = () => node.style.removeProperty('--flare-x')
    node.addEventListener('pointermove', light)
    node.addEventListener('pointerleave', reset)
    observer.observe(node, { box: 'border-box' })
    return () => {
      node.removeEventListener('pointermove', light)
      node.removeEventListener('pointerleave', reset)
      cancelAnimationFrame(frame)
      copy?.destroy()
      observer.disconnect()
      release()
    }
  }
</script>

<script lang="ts">
  // Sample the underdamped unit step once. CSS can then interrupt and
  // reverse a spring without a JS animation loop or delayed input events.
  if (typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0,1)')) {
    const samples = Array.from({ length: 31 }, (_, i) => {
      const t = i / 4
      return (1 - Math.exp(-0.78 * t) * (Math.cos(t) + 0.78 * Math.sin(t))).toFixed(3)
    })
    document.documentElement.style.setProperty('--ease-spring', 'linear(' + samples.join() + ',1)')
  }
  $effect(() => {
    document.documentElement.style.setProperty('--glass-weight', String(glass.weight / 100))
  })
</script>

<svg aria-hidden="true" width="0" height="0" style="position:absolute;pointer-events:none">
  <defs>
    {#each filters as { id, href, unit } (id)}
      <filter {id} primitiveUnits={webkit ? 'objectBoundingBox' : 'userSpaceOnUse'} x="0" y="0" width="1" height="1" color-interpolation-filters="sRGB">
        <feImage {href} preserveAspectRatio="none" result="map" />
        <feDisplacementMap in="SourceGraphic" in2="map" xChannelSelector="R" yChannelSelector="G"
          scale={(26 - glass.weight * 0.2) / unit} result="bent" />
        <feColorMatrix in="map" values="0 0 0 0 1  0 0 0 0 1  0 0 0 0 1  0 0 1 0 0" />
        <feComposite in2="bent" operator="over" />
      </filter>
    {/each}
  </defs>
</svg>
