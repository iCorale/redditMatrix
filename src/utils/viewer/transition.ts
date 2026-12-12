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

export async function morphPhoto(
  from: HTMLImageElement,
  swap: () => Promise<HTMLImageElement | null | undefined>
) {
  const root = document.documentElement
  const property = 'view-transition-name'
  const photo = 'rm-photo'
  from.style.setProperty(property, photo)
  root.classList.add('rm-morph')
  let destination: HTMLImageElement | undefined
  try {
    const transition = document.startViewTransition(async () => {
      from.style.removeProperty(property)
      const to = await swap()
      if (!to) return
      destination = to
      await drawable(to)
      await tick()
      to.style.setProperty(property, photo)
    })
    await transition.finished.catch(() => {})
  } finally {
    from.style.removeProperty(property)
    destination?.style.removeProperty(property)
    root.classList.remove('rm-morph')
  }
}
