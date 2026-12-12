<script lang="ts">
  import { useNavigation } from '@utils/navigation.svelte'
  import ArrowBack from '~icons/mdi/arrow-left'
  import AppBar from './AppBar.svelte'

  const { navigate } = useNavigation()

  interface Props {
    title?: string
  }

  let { title: pageTitle = '' }: Props = $props()
</script>

<AppBar>
  {#snippet lead()}
    <button
      type="button"
      class="bar-btn"
      aria-label="回到首页"
      title="回到首页"
      onclick={() => navigate('/')}
    >
      <ArrowBack />
    </button>
  {/snippet}
  {#snippet title()}
    <span>{pageTitle}</span>
  {/snippet}
</AppBar>
