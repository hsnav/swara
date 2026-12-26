/* Swara service worker v3: app shell + offline liked songs + artwork/API cache.
   v18 audit fixes vs v2:
   - install no longer uses addAll (one 404 killed the whole shell cache);
     each shell file is cached individually, failures are skipped.
   - successful navigations refresh the cached index.html (v2 served the
     install-time copy forever when offline).
   - artwork (mzstatic) runtime-cached cache-first with a cap, so offline
     shelves/liked rows show covers instead of blanks.
   - iTunes catalogue GETs stale-while-revalidate, so offline home can
     render shelves even if localStorage catalogue cache was cleared.
   Liked previews/artwork (max 50 songs = 100 URLs) cached on page message.
   YouTube/Google APIs always go to the network. */
const CACHE = "swara-shell-v3";
const LIKED_CACHE = "swara-liked-v1";
const ART_CACHE = "swara-art-v1";
const API_CACHE = "swara-api-v1";
const MAX_LIKED_URLS = 100; // 50 songs x (preview + artwork)
const MAX_ART_URLS = 300;
const MAX_API_URLS = 120;
const SHELL = ["./", "index.html", "manifest.webmanifest", "icon.svg", "icon-192.png", "icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(SHELL.map(async (u) => {
      try {
        const res = await fetch(u, { cache: "reload" });
        if (res && res.ok) await cache.put(u, res);
      } catch (e) { /* skip missing shell file, keep the rest */ }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  const keep = [CACHE, LIKED_CACHE, ART_CACHE, API_CACHE];
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => !keep.includes(k)).map((k) => caches.delete(k))))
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

async function trimCache(name, max) {
  const cache = await caches.open(name);
  const keys = await cache.keys();
  for (let i = 0; i < keys.length - max; i++) await cache.delete(keys[i]);
}

function isLikedAsset(url) {
  return /\.(m4a|mp3)$/i.test(url.pathname);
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
    event.respondWith((async () => {
      try {
        const res = await fetch(event.request);
        if (res && res.ok) {
          const cache = await caches.open(CACHE);
          cache.put("index.html", res.clone());
        }
        return res;
      } catch (e) {
        const hit = await caches.match("index.html");
        return hit || new Response("Swara is offline and not cached yet.",
          { status: 503, headers: { "Content-Type": "text/plain" } });
      }
    })());
    return;
  }

  /* iTunes catalogue: stale-while-revalidate for offline shelves. */
  if (url.hostname.includes("itunes.apple.com") && !isLikedAsset(url)) {
    event.respondWith((async () => {
      const cache = await caches.open(API_CACHE);
      const hit = await cache.match(event.request);
      const network = fetch(event.request).then(async (res) => {
        if (res && res.ok) {
          await cache.put(event.request, res.clone());
          trimCache(API_CACHE, MAX_API_URLS);
        }
        return res;
      }).catch(() => hit);
      return hit || network;
    })());
    return;
  }

  /* Artwork: cache-first so offline covers render. */
  if (url.hostname.endsWith("mzstatic.com")) {
    event.respondWith((async () => {
      const liked = await caches.open(LIKED_CACHE);
      const likedHit = await liked.match(event.request, { ignoreSearch: true });
      if (likedHit) return likedHit;
      const cache = await caches.open(ART_CACHE);
      const hit = await cache.match(event.request);
      if (hit) return hit;
      const res = await fetch(event.request);
      if (res && (res.ok || res.type === "opaque")) {
        await cache.put(event.request, res.clone());
        trimCache(ART_CACHE, MAX_ART_URLS);
      }
      return res;
    })());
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
