/* Swara service worker: caches only the app shell.
   Music APIs (YouTube, Spotify) always go to the network. */
const CACHE = "swara-shell-v1";
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const isApi = url.hostname.includes("googleapis.com") ||
                url.hostname.includes("spotify.com") ||
                url.hostname.includes("youtube.com") ||
                url.hostname.includes("ytimg.com") ||
                url.hostname.includes("scdn.co");
  if (event.request.method !== "GET" || isApi) return; // network only

  if (event.request.mode === "navigate") {
    // Network first so updates arrive; fall back to cached shell offline.
    event.respondWith(
      fetch(event.request).catch(() => caches.match("index.html"))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((hit) => hit || fetch(event.request))
  );
});
