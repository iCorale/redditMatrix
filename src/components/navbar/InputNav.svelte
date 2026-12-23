<script lang="ts">
  // icons
  import ArrowBack from '~icons/mdi/arrow-left'
  import Search from '~icons/mdi/magnify'
  import Close from '~icons/mdi/close'

  // components
  import AppBar from './AppBar.svelte'

  interface Props {
    query: string
    subreddit: string
    onsubmit: (query: string) => void
    oncancel: () => void
  }

  let { query = $bindable(), subreddit, onsubmit, oncancel }: Props = $props()
  let field: HTMLInputElement

  function handleSearch(e: KeyboardEvent) {
    if (e.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') oncancel()
    else if (e.key === 'Enter') onsubmit(query)
  }

  function clearQuery() {
    query = ''
    field.focus()
  }
</script>

<AppBar mode="sticky">
  {#snippet lead()}
    <button
      type="button"
      class="bar-btn"
      aria-label="返回"
      onclick={oncancel}
    >
      <ArrowBack />
    </button>
  {/snippet}

  {#snippet title()}
    <label class="field">
      <Search />
      <input
        id="searchbar"
        bind:this={field}
        aria-label={`在 r/${subreddit} 中搜索`}
        type="search"
        enterkeyhint="search"
        autocomplete="off"
        onkeydown={handleSearch}
        bind:value={query}
        placeholder={`在 r/${subreddit} 中搜索`}
      />
      {#if query}
        <button type="button" class="clear rm-press" aria-label="清除搜索词" onclick={clearQuery}>
          <Close />
        </button>
      {/if}
    </label>
  {/snippet}
  {#snippet actions()}
    <button type="button" class="go rm-pill" disabled={!query.trim()} onclick={() => onsubmit(query)}>搜索</button>
  {/snippet}
</AppBar>

<style lang="scss">
  .field {
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 0.5rem;
    height: 2.75rem;
    margin-right: 0.35rem;
    padding: 0 0.15rem 0 0.9rem;
    border-radius: 999px;
    background: var(--control-face);
    box-shadow: inset 0 1px 3px rgb(var(--shadow-color) / 0.13);
    color: var(--muted-color);
    font-size: 1.1rem;
    &:focus-within {
      outline: 2px solid var(--accent-color);
    }
  }
  input {
    flex: 1;
    min-width: 0;
    background: transparent;
    color: var(--foreground-color);
    outline: none;
    border: none;
    font-size: 1rem;
    font-weight: 500;
    &::-webkit-search-cancel-button {
      -webkit-appearance: none;
    }
  }
  .clear {
    flex: none;
    display: grid;
    place-items: center;
    width: 2.75rem;
    height: 2.75rem;
    border: 0;
    border-radius: 50%;
    background: transparent;
    color: var(--muted-color);
    cursor: pointer;
  }
  .go {
    min-height: 44px;
    padding: 0 0.9rem;
    &:enabled {
      background: var(--accent-gradient);
      color: var(--on-accent);
    }
    font-size: 0.9rem;
    font-weight: 600;
  }
</style>
