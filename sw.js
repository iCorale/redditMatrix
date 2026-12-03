// Self-destructing SW — cleans up old registrations then dies.
// iOS Safari: any SW breaks cross-origin iframe redirects → page reload.
self.addEventListener('install', () => { self.skipWaiting() })
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.map((key) => caches.delete(key)))
    // Existing tabs can finish their session. This cleanup worker has no fetch handler.
    await self.registration.unregister()
  })())
})
