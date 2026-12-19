<script lang="ts">
  import type { Snippet } from 'svelte'
  import Navbar from '@components/Navbar.svelte'
  import ScrollButton from '@components/ScrollButton.svelte'
  import Toast from '@components/Toast.svelte'
  import { provideFeedControls } from '@store/feed.svelte'
  import { useNavigation } from '@utils/navigation.svelte'

  let { children }: { children: Snippet } = $props()
  const feed = provideFeedControls()
  const navigation = useNavigation()
  const searching = $derived(feed.mode === 'search')
  // The toolbar is interactive even before the first page module arrives.
  navigation.beforeNavigate(feed.dismiss)
  navigation.holdLayerBack(() => {
    if (feed.mode !== 'search' && feed.mode !== 'selection') return false
    feed.dismiss()
    return true
  })
</script>

<Navbar {children} />
<ScrollButton />
{#if !searching}
  <Toast />
{/if}
