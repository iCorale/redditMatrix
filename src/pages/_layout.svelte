<script lang="ts">
  import Navbar from '@components/Navbar.svelte'
  import ScrollButton from '@components/ScrollButton.svelte'
  import Toast from '@components/Toast.svelte'
  import { provideFeedControls } from '@store/feed'

  provideFeedControls()
</script>

<Navbar><slot /></Navbar>
<ScrollButton />
<Toast />
