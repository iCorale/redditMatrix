import { mount } from 'svelte'
import App from './App.svelte'
import { measurement } from '@store/diagnostics.svelte'

measurement.initialize()

// Keep the manifest for browser shortcuts. Do not re-register the retired service worker.
const app = mount(App, {
  target: document.getElementById('app')!
})

export default app
