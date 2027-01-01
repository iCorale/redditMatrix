import type { PostIndex } from '@utils/viewer/posts'
import { rememberPhoto } from '@utils/viewer/recent'

interface Viewer {
  readonly catalog: PostIndex
  readonly index: number
  readonly offset: number
  readonly recent: string[]
  readonly ready: boolean
  readonly active: boolean
  shown(id: string): void
  interrupt(): void
  select(index: number): boolean
}

// The dialog holds no browser history entry. Its choices replace the
// current image through the same handoff as an ordinary gallery step.
export function createPhotoPicker(view: Viewer) {
  let mode = $state<'album' | 'recent'>()
  let origin = $state<string>()
  const start = $derived(origin ? view.catalog.media.findIndex(post => post.id === origin) : -1)
  const returnLabel = $derived.by(() => {
    if (start < 0 || start === view.index) return
    const { postOf } = view.catalog
    const image = postOf[start] === postOf[view.index] && view.catalog.gallery(start)
    return image ? '回到第 ' + image.at + ' 张' : '回到第 ' + (view.offset + postOf[start] + 1) + ' 帖'
  })

  // A decoded neighbour or a cancelled drag never enters the list.
  // Require the selected surface to survive a paint opportunity.
  $effect(() => {
    if (!view.active || !view.ready || mode) return
    const id = view.catalog.media[view.index]?.id
    if (!id) return
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        if (view.active && view.ready && !mode && view.catalog.media[view.index]?.id === id) {
          if (view.recent[0] !== id) rememberPhoto(view.recent, id)
          view.shown(id)
        }
      })
    })
    return () => cancelAnimationFrame(frame)
  })

  function open(kind: 'album' | 'recent') {
    if (!view.active) return
    view.interrupt()
    mode = kind
  }

  function dismiss() { mode = undefined }

  function choose(id: string) {
    const kind = mode
    dismiss()
    if (!kind || !view.active) return
    const { media, postOf } = view.catalog
    const index = media.findIndex(item => item.id === id)
    const previous = media[view.index]?.id
    if (index < 0 || !previous || media[index].embedUrl) return
    if (kind === 'album' ? postOf[index] !== postOf[view.index] : !view.recent.includes(id)) return
    if (view.select(index) && kind === 'recent') origin = id === origin ? undefined : previous
  }

  function resume() {
    const index = start
    if (index < 0 || !view.active) return
    view.interrupt()
    if (view.select(index)) origin = undefined
  }

  return {
    get mode() { return mode },
    get returnLabel() { return returnLabel },
    open, choose, dismiss, resume,
    leave() { origin = mode = undefined }
  }
}
