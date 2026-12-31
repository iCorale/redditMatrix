import { onDestroy } from 'svelte'
import { getRedgifsMedia, peekRedgifsMedia, redgifsSlug, sharpCover } from '@utils/api'
import type { Post } from '@utils/feed/model'
import { videoSource } from '@utils/videoSource'

type Playback = 'loading' | 'video' | 'failed' | 'unavailable' | 'gone'

// A neighbour can lack a listing thumbnail even though its shared lookup
// already supplied a usable cover. Previewing never starts another lookup.
export function previewCover(post: Post) {
  return post.fullUrl || post.url || peekRedgifsMedia(redgifsSlug(post.embedUrl ?? ''))?.poster || ''
}

// The grid and predictions share the file lookup. The selected post owns
// its fallback cover, retry and permission to publish the result.
export function createVideoLookup(selected: () => Post | undefined, resolved: (id: string) => void) {
  const source = $derived(selected()?.embedUrl ?? '')
  const id = $derived(source ? selected()?.id : undefined)
  const cover = $derived(source ? selected()?.fullUrl ?? selected()?.url ?? '' : '')
  const direct = $derived(source && videoSource(source))
  const slug = $derived(source && !direct ? redgifsSlug(source) : '')
  let playback = $state<Playback>('loading')
  let videoUrl = $state('')
  let posterUrl = $state('')
  let run = 0
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  function load(retried = false) {
    if (stopped) return
    const owner = ++run
    clearTimeout(timer)
    // Read stable values, never the mutable list index. Appending a page
    // or evicting a prefix must not restart the current clip.
    const post = id, link = source, key = slug
    const known = key ? peekRedgifsMedia(key) : undefined
    posterUrl = direct ? cover : known?.poster || sharpCover(cover)
    const file = direct || known?.video || ''
    videoUrl = file
    playback = file ? 'video' : known?.gone ? 'gone' : 'loading'
    if (!post || !key || file || known?.gone) return

    const current = () => owner === run && post === id && link === source
    // A cached poster alone may be a transient result. Only explicit
    // deletion is final. Retry silently once, then offer a manual retry.
    void getRedgifsMedia(key, true).then(result => {
      if (!current()) return
      if (result) resolved(post)
      if (result && result.poster) posterUrl = result.poster
      if (result && (result.video || result.gone)) {
        videoUrl = result.video
        playback = result.video ? 'video' : 'gone'
      } else if (!retried) {
        timer = setTimeout(() => { if (current()) load(true) }, 1000)
      } else {
        playback = result ? 'unavailable' : 'failed'
      }
    })
  }

  function stop() {
    stopped = true
    run++
    clearTimeout(timer)
  }

  $effect.pre(() => load())
  onDestroy(stop)

  return {
    get playback() { return playback },
    get failed() { return playback === 'failed' || playback === 'unavailable' || playback === 'gone' },
    get videoUrl() { return videoUrl },
    get posterUrl() { return posterUrl },
    retry: () => load(true),
    stop
  }
}
