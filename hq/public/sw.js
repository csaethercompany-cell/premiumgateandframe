/* Liquid HQ on the home screen: opens at once (even before the network answers) and shows alerts.
 * An alert arrives sealed twice: by the push service's own encryption, and inside that with the company key,
 * which only this phone holds (kept in this phone's IndexedDB by the app). Neither the relay nor Apple or
 * Google can read it. */
const CACHE = 'lqhq-v6';
const APP = 'lq-app'; // the whole of Liquid, as sent by the shop computer (tunnel.js), under /app/<version>/
const SHELL = ['/', '/hq.js', '/hq.css', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/badge-96.png', '/favicon.svg', '/tunnel.js'];

self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== APP).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
/* The app's own files: from this phone at once, refreshed from the network for next time. Never the data. */
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return;
  if (u.pathname.startsWith('/app/')) {
    // Liquid's own screens: only from this phone. Missing (a new phone, cleared storage): the network sends Liquid HQ's page.
    const p = u.pathname.endsWith('/') ? u.pathname + 'index.html' : u.pathname;
    e.respondWith(caches.open(APP).then(c => c.match(p)).then(hit => hit || fetch(e.request)));
    return;
  }
  const path = e.request.mode === 'navigate' ? '/' : u.pathname;
  e.respondWith(caches.open(CACHE).then(async c => {
    const hit = await c.match(path);
    const net = fetch(e.request).then(r => { if (r.ok && SHELL.indexOf(path) >= 0) c.put(path, r.clone()); return r; });
    if (hit) { e.waitUntil(net.catch(() => {})); return hit; }
    return net;
  }));
});

function idbGet(k) {
  return new Promise(res => {
    const r = indexedDB.open('lqhq', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('kv');
    r.onerror = () => res(null);
    r.onsuccess = () => { const db = r.result; const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => { res(q.result || null); db.close(); }; q.onerror = () => { res(null); db.close(); }; };
  });
}
function b64uBytes(s) {
  const t = String(s).replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '==='.slice((t.length + 3) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
async function openAlert(data) {
  const link = await idbGet('link');
  if (!link || !data.a || !data.d) return null;
  const key = await crypto.subtle.importKey('raw', b64uBytes(link.k), { name: 'AES-GCM' }, false, ['decrypt']);
  const b = b64uBytes(data.a);
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.slice(0, 12), additionalData: new TextEncoder().encode('lq-hq1|' + link.c + '|alert|' + data.d) }, key, b.slice(12));
  return JSON.parse(new TextDecoder().decode(plain));
}
self.addEventListener('push', e => {
  e.waitUntil((async () => {
    let data = {}; try { data = e.data ? e.data.json() : {}; } catch (x) { data = {}; }
    let a = null; try { a = await openAlert(data); } catch (x) { a = null; }
    const title = a ? a.t : 'Liquid HQ';
    const body = a ? String(a.b || '').replace(/\n/g, ' · ') : 'Something new happened at your shop. Open Liquid HQ to see it.';
    await self.registration.showNotification(title, { body, tag: 'lq-' + (data.s || Date.now()), icon: '/icon-192.png', badge: '/badge-96.png', data: { url: '/' }, timestamp: Date.now() });
  })());
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const w = list.find(c => new URL(c.url).origin === location.origin);
    return w ? w.focus() : self.clients.openWindow('/');
  }));
});
