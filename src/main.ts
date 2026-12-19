import { mount } from 'svelte'
import App from './App.svelte'
import { diagnosticsEnabled } from '@utils/viewer/diagnostics'

diagnosticsEnabled()

// Keep the manifest for browser shortcuts. Do not re-register the retired service worker.
const app = mount(App, {
  target: document.getElementById('app')!
})

export default app
