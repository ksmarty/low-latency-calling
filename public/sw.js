// Minimal service worker for PWA installability.
// Intentionally does NOT cache API/signaling requests — calling must always be live.
const CACHE = "direct-call-v1"
const APP_SHELL = ["/"]

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(APP_SHELL)))
  self.skipWaiting()
})

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))),
    ),
  )
  self.clients.claim()
})

self.addEventListener("fetch", (event) => {
  const { request } = event
  const url = new URL(request.url)

  // Never intercept API/signaling or non-GET requests.
  if (request.method !== "GET" || url.pathname.startsWith("/api/")) return

  // Network-first for navigations, falling back to cached shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((res) => {
          const copy = res.clone()
          caches.open(CACHE).then((cache) => cache.put("/", copy))
          return res
        })
        .catch(() => caches.match("/")),
    )
  }
})
