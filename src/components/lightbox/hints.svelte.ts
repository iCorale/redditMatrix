import { onDestroy, untrack } from 'svelte'
import type { viewerEdge } from '@utils/feed/paging'

export function createViewerHints(readEdge: () => ReturnType<typeof viewerEdge> | undefined) {
  type Message = string | (() => string)
  let text = $state<Message>('')
  let edgeHint = $state(false)
  let timer: ReturnType<typeof setTimeout> | undefined
  const edge = $derived(readEdge())
  const notice = $derived(edge === 'ended' ? '已经是最后一个帖子'
    : edge === 'failed' ? '下一页未能载入，再上滑或按 ↓ 重试'
    : edge === 'repeated' ? '本页没有新增图片，再上滑或按 ↓ 继续'
    : '')

  function flash(message: Message, ms = 1400, atEdge = false) {
    edgeHint = atEdge
    text = message
    clearTimeout(timer)
    timer = setTimeout(() => { text = ''; edgeHint = false }, ms)
  }

  function showNotice(message: string) {
    if (message) flash(message, edge === 'ended' ? 1600 : 3500, true)
    else if (edgeHint) {
      clearTimeout(timer)
      text = ''
      edgeHint = false
    }
  }

  // Changing the page outcome clears only an edge hint. Expiring a timer
  // must not trigger another hint while the reader stays on the last photo.
  $effect(() => {
    const message = notice
    untrack(() => showNotice(message))
  })
  onDestroy(() => clearTimeout(timer))

  return {
    get text() { return typeof text === 'function' ? text() : text },
    get edgeHint() { return edgeHint },
    get notice() { return notice },
    flash, repeat: () => showNotice(notice), leavePost: () => showNotice('')
  }
}
