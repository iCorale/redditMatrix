// Retire existing installations. CacheStorage is shared by all apps on this
// origin and the old worker did not reserve an exclusive cache namespace.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()))
self.addEventListener('activate', event => event.waitUntil(self.registration.unregister()))
