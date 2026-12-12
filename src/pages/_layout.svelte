<script lang="ts">
  import type { Snippet } from 'svelte'
  import Navbar from '@components/Navbar.svelte'
  import ScrollButton from '@components/ScrollButton.svelte'
  import Toast from '@components/Toast.svelte'
  import { provideFeedControls } from '@store/feed.svelte'
  import { useNavigation } from '@utils/navigation.svelte'

  let { children }: { children: Snippet } = $props()
  const feed = provideFeedControls()
  // The toolbar is interactive even before the first page module arrives.
  useNavigation().beforeNavigate(feed.dismiss)
</script>

<Navbar {children} />
<ScrollButton />
<Toast />
