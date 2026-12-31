/* Service worker for the AI 找低价 mobile page.
 *
 * Strategy:
 *  - App shell (HTML/CSS/JS/icons/manifest): network-first with cache fallback,
 *    so updates show up immediately when online and the app still opens offline.
 *  - Ranking data (rankings-index.json, rankings-*.json): network-first; on
 *    success store a copy keyed by path (query string ignored), on failure
 *    serve the last cached copy. Offline the app still lists the previous
 *    leaderboard and labels it as cached data.
 *  - Search APIs (/api/*): always network; never cached (prices must be live).
 *
 * Cache keys intentionally drop the query string (?t=, ?v=) so cache-busting
 * URLs used by the page still hit the cached copy when offline.
 */
const VERSION = "ecom-rebate-v2";
const SHELL_CACHE = `${VERSION}-shell`;
const DATA_CACHE = `${VERSION}-data`;
const SHELL_FILES = [
  "./index.html",
  "./styles.css",
  "./app.js",
  "./config.js",
  "./manifest.json",
  "./icon.svg",
];

function pathKey(request) {
  const url = new URL(request.url);
  return `${url.origin}${url.pathname}`;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(SHELL_CACHE);
      await Promise.all(
        SHELL_FILES.map(async (file) => {
          try {
            const res = await fetch(file, { cache: "no-store" });
            if (res && res.ok) await cache.put(pathKey(new Request(new URL(file, self.location).href)), res);
          } catch {
            // Best-effort precache; runtime caching will fill gaps.
          }
        }),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(keys.filter((k) => !k.startsWith(VERSION)).map((k) => caches.delete(k)));
      await self.clients.claim();
    })(),
  );
});

function isRankingsData(url) {
  return /\/rankings(-[a-z0-9-]+)?\.json$/i.test(url.pathname);
}

function isApi(url) {
  return /\/api\//.test(url.pathname);
}

async function networkFirst(request, cacheName) {
  const key = pathKey(request);
  const cache = await caches.open(cacheName);
  // When the browser already knows it is offline (or the network is flaky),
  // don't wait forever: give the live request a short budget, then fall back.
  const aboutOffline = self.navigator && self.navigator.onLine === false;
  if (aboutOffline) {
    const cached = await cache.match(key);
    if (cached) return cached;
  }
  const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
  const budget = setTimeout(() => controller && controller.abort(), aboutOffline ? 1200 : 8000);
  try {
    const fresh = await fetch(request, controller ? { signal: controller.signal } : undefined);
    clearTimeout(budget);
    if (fresh && fresh.ok) {
      cache.put(key, fresh.clone()).catch(() => undefined);
    }
    return fresh;
  } catch (err) {
    clearTimeout(budget);
    const cached = await cache.match(key);
    if (cached) return cached;
    throw err;
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  // API calls always go to the network. Offline they reject and app.js shows the error.
  if (isApi(url)) return;

  if (isRankingsData(url)) {
    event.respondWith(networkFirst(req, DATA_CACHE));
    return;
  }

  // Any navigations or static shell assets (HTML/CSS/JS/icons/manifest).
  event.respondWith(networkFirst(req, SHELL_CACHE));
});
