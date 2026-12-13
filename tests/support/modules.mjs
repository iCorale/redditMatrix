import { createServer } from 'vite'

// Unit tests load individual TypeScript modules via SSR. Scanning the HTML
// entry would also load browser-only routes without the app's Vite aliases.
export function createModuleServer() {
  return createServer({
    configFile: false,
    appType: 'custom',
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true }
  })
}
