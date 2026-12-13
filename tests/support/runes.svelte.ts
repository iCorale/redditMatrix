// Browser-only test entry. The SSR compiler intentionally removes tracking.
import { flushSync } from 'svelte'
import { createListing, type Listing } from '../../src/store/listing.svelte'
import { createJump, createJumpControls } from '../../src/store/jump.svelte'
import { currentToast, dismissToast, showToast } from '../../src/store/toast.svelte'

export async function measure() {
  const first = { id: 'one', postName: 't3_one', title: 'Moon', url: 'one.jpg' }
  const second = { ...first, id: 'two', postName: 't3_two' }
  const saved: Listing = { posts: [first], cursor: first.postName, phase: 'ready' }
  const listing = createListing(async () => [second])
  listing.reset({ subreddit: 'space', sort: 'best', query: '' }, saved)
  const sameSnapshot = listing.list === saved && listing.list.posts === saved.posts
  const dock = createJumpControls()
  const old = createJump(async () => true)
  const next = createJump(async () => true)
  const detach = dock.bind(() => {}, old)
  const sizes: number[] = []
  const busy: (string | null)[] = []
  const jumps: string[] = []
  const messages: (string | null)[] = []
  const stop = $effect.root(() => {
    $effect(() => { sizes.push(listing.list.posts.length) })
    $effect(() => { busy.push(listing.busy) })
    $effect(() => { jumps.push(dock.status) })
    $effect(() => { messages.push(currentToast()?.message ?? null) })
  })
  try {
    flushSync()
    const request = listing.load('auto')
    flushSync()
    await request
    flushSync()
    await old.run('wait', true)
    flushSync()
    const unbind = dock.bind(() => {}, next)
    flushSync()
    detach()
    old.finishRequest()
    flushSync()
    unbind()
    flushSync()
    showToast('first')
    showToast('last')
    flushSync()
    dismissToast()
    flushSync()
    const sameCards = listing.list.posts[0] === first && listing.list.posts[1] === second
    return { sameSnapshot, sameCards, sizes, busy, jumps, messages }
  } finally {
    stop()
    dismissToast()
  }
}
