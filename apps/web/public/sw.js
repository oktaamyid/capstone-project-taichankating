/* Service worker Taichan Kating.
 *
 * - Aset build ber-hash (/_astro/*): cache dulu (tidak pernah berubah isinya).
 * - Halaman (navigasi & fetch HTML dari ClientRouter): jaringan dulu, cadangan cache lalu
 *   halaman offline. Jadi data & tampilan terbaru selalu dipakai saat online.
 * - Request ke domain lain (API, analytics, gateway): tidak disentuh, tidak pernah di-cache,
 *   supaya pesanan dan status pembayaran selalu segar.
 */
const VERSION = 'v1'
const STATIC = `static-${VERSION}`
const PAGES = `pages-${VERSION}`
const PRECACHE = [
  '/offline.html',
  '/favicon.svg',
  '/manifest.webmanifest',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
]

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(STATIC).then((cache) => cache.addAll(PRECACHE)))
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== STATIC && k !== PAGES).map((k) => caches.delete(k))),
      )
      .then(() => self.clients.claim()),
  )
})

const isHtml = (request) =>
  request.mode === 'navigate' || (request.headers.get('accept') || '').includes('text/html')

async function cacheFirst(request) {
  const cached = await caches.match(request)
  if (cached) return cached
  const response = await fetch(request)
  if (response.ok) (await caches.open(STATIC)).put(request, response.clone())
  return response
}

async function networkFirst(request) {
  try {
    const response = await fetch(request)
    if (response.ok && response.type === 'basic') {
      ;(await caches.open(PAGES)).put(request, response.clone())
    }
    return response
  } catch {
    return (await caches.match(request)) || (await caches.match('/offline.html'))
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (url.pathname.startsWith('/_astro/')) {
    event.respondWith(cacheFirst(request))
  } else if (isHtml(request)) {
    event.respondWith(networkFirst(request))
  } else if (url.pathname.startsWith('/icons/') || url.pathname === '/favicon.svg') {
    event.respondWith(cacheFirst(request))
  }
})
