<script lang="ts">
  import 'normalize.css'
  import './global.scss'
  import { onMount } from 'svelte'
  import { mountTheme } from '@store/theme'
  import { removeLegacyAvatars } from '@store/user'
  import { retryStorage } from '@store/persistence'
  import Layout from './pages/_layout.svelte'
  import { provideNavigation } from '@utils/navigation.svelte'

  onMount(mountTheme)
  onMount(removeLegacyAvatars)
  const navigation = provideNavigation()
  const pages = {
    home: () => import('./pages/index.svelte'),
    feed: () => import('./pages/r/[subreddit].svelte'),
    settings: () => import('./pages/settings.svelte'),
    missing: () => import('./pages/_fallback.svelte')
  }
  // Keep the feed mounted when only the subreddit or search changes.
  const load = $derived(pages[navigation.route.kind])
</script>

<svelte:window onfocus={retryStorage} onpagehide={retryStorage} />
<svelte:document onvisibilitychange={retryStorage} />

<Layout>
  {#await load() then page}
    <page.default />
  {:catch}
    <main role="alert">
      页面加载失败
      <button type="button" onclick={() => location.reload()}>重新加载</button>
    </main>
  {/await}
</Layout>
