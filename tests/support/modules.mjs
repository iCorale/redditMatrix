import { createServer } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// Compile .svelte.ts modules with the app's runes configuration, without
// starting the browser entry or scanning the HTML for dependencies.
export function createModuleServer() {
  return createServer({
    configFile: false,
    appType: 'custom',
    plugins: [svelte()],
    resolve: { tsconfigPaths: true },
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true }
  })
}
