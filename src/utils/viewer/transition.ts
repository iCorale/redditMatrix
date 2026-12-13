import { tick } from 'svelte'
import { reducedMotion } from '../motion'

const SMALL_ORIGINAL_PIXELS = 4_000_000

export function canMorph(image: HTMLImageElement | null, isVideo: boolean): image is HTMLImageElement {
  return !!image && !isVideo && typeof document.startViewTransition === 'function' &&
    !reducedMotion() && image.complete && image.naturalWidth > 0 &&
    !image.hasAttribute('data-region-photo') && image.naturalWidth * image.naturalHeight <= SMALL_ORIGINAL_PIXELS
}

// The browser suspends animation frames during the swap. Never depend on one
// to finish the transition, even if the destination image cannot be decoded.
async function drawable(img: HTMLImageElement) {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    await Promise.race([
      img.decode().catch(() => {}),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 380) })
    ])
  } finally {
    clearTimeout(timer)
  }
}

// The document has one named photo transition. Back followed by Forward
// can reuse the same element before the preceding transition has finished.
let releaseMorph: (() => void) | undefined

export async function morphPhoto(
  from: HTMLImageElement,
  swap: () => Promise<HTMLImageElement | null | undefined>
) {
  const root = document.documentElement
  const property = 'view-transition-name'
  const photo = 'rm-photo'
  releaseMorph?.()
  let destination: HTMLImageElement | undefined
  function release() {
    if (releaseMorph !== release) return
    releaseMorph = undefined
    from.style.removeProperty(property)
    destination?.style.removeProperty(property)
    root.classList.remove('rm-morph')
  }
  releaseMorph = release
  from.style.setProperty(property, photo)
  root.classList.add('rm-morph')
  try {
    const transition = document.startViewTransition(async () => {
      if (releaseMorph !== release) return
      from.style.removeProperty(property)
      const to = await swap()
      if (!to || releaseMorph !== release) return
      destination = to
      await drawable(to)
      await tick()
      if (releaseMorph === release) to.style.setProperty(property, photo)
    })
    // A skipped animation rejects ready even when the DOM swap succeeds.
    void transition.ready.catch(() => {})
    await transition.finished.catch(() => {})
  } finally {
    release()
  }
}
