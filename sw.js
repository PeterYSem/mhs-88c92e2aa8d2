// Mount Hsui Soan offline cache (iPhone home-screen version). Cache-first, versioned.
const VERSION = 'mhs-ios-dec29sr-2';
const PRECACHE = [
 "./",
 "./app.js",
 "./data/ES/15m.bin",
 "./data/ES/1m-2010.bin",
 "./data/ES/1m-2011.bin",
 "./data/ES/1m-2012.bin",
 "./data/ES/1m-2013.bin",
 "./data/ES/1m-2014.bin",
 "./data/ES/1m-2015.bin",
 "./data/ES/1m-2016.bin",
 "./data/ES/1m-2017.bin",
 "./data/ES/1m-2018.bin",
 "./data/ES/1m-2019.bin",
 "./data/ES/1m-2020.bin",
 "./data/ES/1m-2021.bin",
 "./data/ES/1m-2022.bin",
 "./data/ES/1m-2023.bin",
 "./data/ES/1m-2024.bin",
 "./data/ES/1m-2025.bin",
 "./data/ES/1m-2026.bin",
 "./data/NQ/15m.bin",
 "./data/NQ/1m-2010.bin",
 "./data/NQ/1m-2011.bin",
 "./data/NQ/1m-2012.bin",
 "./data/NQ/1m-2013.bin",
 "./data/NQ/1m-2014.bin",
 "./data/NQ/1m-2015.bin",
 "./data/NQ/1m-2016.bin",
 "./data/NQ/1m-2017.bin",
 "./data/NQ/1m-2018.bin",
 "./data/NQ/1m-2019.bin",
 "./data/NQ/1m-2020.bin",
 "./data/NQ/1m-2021.bin",
 "./data/NQ/1m-2022.bin",
 "./data/NQ/1m-2023.bin",
 "./data/NQ/1m-2024.bin",
 "./data/NQ/1m-2025.bin",
 "./data/NQ/1m-2026.bin",
 "./icons/apple-touch-icon.png",
 "./icons/icon-192.png",
 "./icons/icon-512.png",
 "./icons/icon-maskable-512.png",
 "./index.html",
 "./ios.css",
 "./layout.js",
 "./manifest.webmanifest",
 "./pwa.js",
 "./scripts/MD%20VP%20Vwap%20%28rebuilt%29.txt",
 "./scripts/Zhuge%20A%2B%20Map.txt",
 "./scripts/Zhuge%20Bias.txt",
 "./scripts/Zhuge%20Desk%20Indicators.txt",
 "./scripts/Zhuge%20Desk%20Levels.txt",
 "./scripts/Zhuge%20IB%20Odds.txt",
 "./scripts/Zhuge%20NY%20Opens%20Odds.txt",
 "./scripts/Zhuge%20NY%20Opens.txt",
 "./scripts/Zhuge%20ORB%20Odds.txt",
 "./scripts/Zhuge%20Volume.txt",
 "./scripts/Zhuge%20S-R.txt",
 "./scripts/manifest.json",
 "./theme.js",
 "./vesttrade.js"
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(VERSION);
    let done = 0, failed = [];
    const tell = async (msg) => { const cs = await self.clients.matchAll({ includeUncontrolled: true }); for (const c of cs) c.postMessage(msg); };
    // a few at a time so the phone is not overloaded
    const queue = PRECACHE.slice();
    const worker = async () => {
      while (queue.length) {
        const u = queue.shift();
        try {
          const res = await fetch(new Request(u, { cache: 'reload' }));
          if (!res.ok) throw new Error(res.status);
          await cache.put(u, res);
        } catch (e) { failed.push(u); }
        done++;
        if (done % 2 === 0 || done === PRECACHE.length) await tell({ type: 'mhs-progress', done, total: PRECACHE.length });
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    await tell({ type: 'mhs-done', failed: failed.length, total: PRECACHE.length });
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('mhs-ios-') && k !== VERSION) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return; // never touch outside requests
  event.respondWith((async () => {
    const cache = await caches.open(VERSION);
    if (req.mode === 'navigate') {
      const hit = (await cache.match('./index.html')) || (await cache.match('./'));
      if (hit) return hit;
      try { return await fetch(req); } catch (e) { return new Response('Offline and not saved yet. Open once with internet.', { status: 503, headers: { 'content-type': 'text/plain' } }); }
    }
    const hit = await cache.match(req, { ignoreSearch: true });
    if (hit) return hit;
    try {
      const res = await fetch(req);
      if (res && res.ok && res.type === 'basic') { try { await cache.put(req, res.clone()); } catch (e) {} }
      return res;
    } catch (e) {
      return new Response('', { status: 504, statusText: 'Offline' });
    }
  })());
});
