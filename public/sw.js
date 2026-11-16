/*
 * Phase 11A — the service worker of the installable app (Q-94 a, part 1).
 *
 * What it keeps on the device: ONLY the site's own public interface files — the page shell ("/"), the
 * hashed build files under /_next/static/ (code, styles, fonts, texts), the icons and the app manifest.
 * These files are the same for every visitor and hold no personal data.
 *
 * What it never touches: requests to another origin (Supabase: sign-in, the database, files, the
 * assistant), the API routes (/api/…), the sign-in callback (/auth/…), the Phase 1 preview (/preview/…)
 * and anything that is not a GET. Those go straight to the network, exactly as without a worker.
 * The student's own data offline is a separate, opt-in store (Phase 11B), not this file.
 *
 * Static check P-20 enforces the rules above on this file.
 */
const VERSION = 'v1';
const SHELL = `shell-${VERSION}`;
const STATIC = `static-${VERSION}`;
const STATIC_MAX = 400;

/** 'page' | 'static' | null (null = not ours: the browser handles it as usual). */
function kindOf(method, url, origin, mode) {
  if (method !== 'GET' || url.origin !== origin) return null;
  const p = url.pathname;
  if (p.startsWith('/api/') || p.startsWith('/auth/') || p.startsWith('/preview/') || p === '/sw.js') return null;
  if (p.startsWith('/_next/static/') || p.startsWith('/icons/') || p === '/manifest.webmanifest') return 'static';
  if (p === '/' && (mode === 'navigate' || mode === 'precache')) return 'page';
  return null;
}

async function trim(cacheName, max) {
  const cache = await caches.open(cacheName);
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - max))) await cache.delete(k);
}

/** The page: the network first (always the newest build); the kept copy only when there is no connection. */
async function page(request) {
  const cache = await caches.open(SHELL);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) await cache.put('/', fresh.clone());
    return fresh;
  } catch (e) {
    const kept = await cache.match('/');
    if (kept) return kept;
    throw e;
  }
}

/** Build files have a hash in their name, so a kept copy is always the right one. */
async function staticFile(request) {
  const cache = await caches.open(STATIC);
  const kept = await cache.match(request);
  if (kept) return kept;
  const fresh = await fetch(request);
  if (fresh.ok && fresh.type === 'basic') {
    await cache.put(request, fresh.clone());
    void trim(STATIC, STATIC_MAX);
  }
  return fresh;
}

self.addEventListener('install', () => { void self.skipWaiting(); });

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name !== SHELL && name !== STATIC) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const kind = kindOf(event.request.method, new URL(event.request.url), self.location.origin, event.request.mode);
  if (kind === 'page') event.respondWith(page(event.request));
  else if (kind === 'static') event.respondWith(staticFile(event.request));
});

/**
 * The page tells the worker which interface files it has already loaded (they were fetched before the
 * worker took control on the first visit), so the app can open without a connection next time.
 */
self.addEventListener('message', (event) => {
  const data = event.data;
  if (!data || data.type !== 'keep' || !Array.isArray(data.urls)) return;
  event.waitUntil((async () => {
    for (const raw of data.urls.slice(0, 300)) {
      try {
        const url = new URL(String(raw), self.location.origin);
        const kind = kindOf('GET', url, self.location.origin, 'precache');
        if (kind === 'page') await page(new Request('/'));
        else if (kind === 'static') await staticFile(new Request(url.pathname + url.search));
      } catch { /* one file failing must not stop the rest */ }
    }
  })());
});

/*
 * Phase 11E — a notification from the server (Q-98 a). The message arrives encrypted for this device;
 * the browser has already decrypted it. It holds only { title, body, link, tag } — fixed words and the
 * student's own title — and is shown as it is. A click opens the page it names, on this site only.
 */
self.addEventListener('push', (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = {}; }
  const title = typeof d.title === 'string' && d.title ? d.title.slice(0, 140) : '…';
  const link = typeof d.link === 'string' && /^\/#[A-Za-z0-9/_-]{1,120}$/.test(d.link) ? d.link : '/#app/notifications';
  event.waitUntil(self.registration.showNotification(title, {
    body: typeof d.body === 'string' ? d.body.slice(0, 300) : '',
    tag: typeof d.tag === 'string' ? d.tag.slice(0, 40) : undefined,
    icon: '/icons/icon-192.png', badge: '/icons/icon-192.png', dir: 'auto',
    data: { link },
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const link = event.notification.data && event.notification.data.link ? event.notification.data.link : '/#app/notifications';
  const target = new URL(link, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const same = open.find((c) => new URL(c.url).origin === self.location.origin);
    if (same) { await same.focus(); if ('navigate' in same) await same.navigate(target.href); return; }
    await self.clients.openWindow(target.href);
  })());
});
