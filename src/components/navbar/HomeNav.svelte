<script lang="ts">
  import { useNavigation } from '@utils/navigation.svelte'

  import Settings from '~icons/mdi/cog-outline'

  import AppBar from './AppBar.svelte'

  const { navigate } = useNavigation()
</script>

<AppBar>
  {#snippet title()}
    <span class="brand">RMatrix</span>
  {/snippet}
  {#snippet actions()}
    <button
      type="button"
      class="bar-btn"
      aria-label="外观与浏览设置"
      title="外观与浏览设置"
      onclick={() => navigate('/settings')}
    >
      <Settings />
    </button>
  {/snippet}
</AppBar>

<style>
  .brand {
    padding-left: 0.6rem;
    font-size: 1.3rem;
    font-weight: 800;
    letter-spacing: -0.03em;
    background: var(--accent-gradient);
    -webkit-background-clip: text;
    background-clip: text;
    color: transparent;
  }
</style>
