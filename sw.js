/* Swara service worker v2: app shell + offline liked songs.
   Liked previews/artwork (max 50 songs = 100 URLs) cached on page message.
   Music APIs (YouTube etc.) always go to the network. */
const CACHE = "swara-shell-v2";
const LIKED_CACHE = "swara-liked-v1";
const MAX_LIKED_URLS = 100; // 50 songs x (preview + artwork)
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== CACHE && k !== LIKED_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

/* Page sends the current liked list; cache those URLs, prune the rest. */
self.addEventListener("message", (event) => {
  const data = event.data || {};
  if (data.type !== "cache-liked" || !Array.isArray(data.urls)) return;
  const wanted = data.urls.slice(0, MAX_LIKED_URLS);
  event.waitUntil((async () => {
    const cache = await caches.open(LIKED_CACHE);
    const wantedSet = new Set(wanted);
    const existing = await cache.keys();
    await Promise.all(existing
      .filter((req) => !wantedSet.has(req.url))
      .map((req) => cache.delete(req)));
    const have = new Set((await cache.keys()).map((r) => r.url));
    await Promise.all(wanted.filter((u) => !have.has(u)).map(async (u) => {
      try {
        const res = await fetch(u, { mode: "no-cors" });
        if (res && (res.ok || res.type === "opaque")) await cache.put(u, res);
      } catch (e) { /* offline or blocked: skip, retry next sync */ }
    }));
    const keys = await cache.keys();
    for (let i = 0; i < keys.length - MAX_LIKED_URLS; i++) await cache.delete(keys[i]);
  })());
});

function isLikedAsset(url) {
  return url.hostname.endsWith("mzstatic.com") ||
         (url.hostname.includes("itunes.apple.com") && /\.(m4a|mp3|jpg|png)$/i.test(url.pathname)) ||
         /\.(m4a|mp3)$/i.test(url.pathname);
}

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  const isApi = url.hostname.includes("googleapis.com") ||
                url.hostname.includes("spotify.com") ||
                url.hostname.includes("youtube.com") ||
                url.hostname.includes("ytimg.com") ||
                url.hostname.includes("scdn.co");
  if (event.request.method !== "GET" || isApi) return; // network only

  if (event.request.mode === "navigate") {
    event.respondWith(
      fetch(event.request).catch(() => caches.match("index.html"))
    );
    return;
  }
  if (isLikedAsset(url)) {
    event.respondWith(
      caches.open(LIKED_CACHE)
        .then((cache) => cache.match(event.request, { ignoreSearch: true })
          .then((hit) => hit || fetch(event.request)))
        .catch(() => fetch(event.request))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((hit) => hit || fetch(event.request))
  );
});
