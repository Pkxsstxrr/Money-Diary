/* 2 too dolls — service worker
   ทุกครั้งที่อัปเดตเกม ให้เปลี่ยนเลข VERSION ด้านล่าง (เช่น 1.0.1) เพื่อให้เครื่องที่ติดตั้งแล้วรู้ว่ามีของใหม่
   และเปลี่ยน <meta name="app-version"> ใน index.html ให้ตรงกัน */
const VERSION = '1.0.29';
const CACHE = '2toodolls-' + VERSION;
const FONTS = '2toodolls-fonts';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'icon-192.png',
  'icon-512.png', 'icon-maskable-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', e => {
  // cache:'reload' = บังคับโหลดใหม่จากเซิร์ฟเวอร์ ไม่ใช้แคชของเบราว์เซอร์
  e.waitUntil(caches.open(CACHE).then(c =>
    c.addAll(CORE.map(u => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('2toodolls-') && k !== CACHE && k !== FONTS)
      .map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', e => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'GET_VERSION') e.source.postMessage({ version: VERSION });
});

self.addEventListener('fetch', e => {
  const r = e.request;
  if (r.method !== 'GET') return;
  const u = new URL(r.url);

  if (u.origin === location.origin) {
    let saved;
    const net = fetch(r, { cache: 'no-cache' }).then(res => {
      if (res.ok) { const cp = res.clone(); saved = caches.open(CACHE).then(c => c.put(r, cp)); }
      return res;
    });
    // ให้ SW ทำงานต่อจนโหลดและบันทึกแคชเสร็จ แม้หน้าเกมจะได้ไฟล์จากแคชไปก่อนแล้ว
    e.waitUntil(net.then(() => saved, () => {}));

    e.respondWith((async () => {
      const cached = await caches.match(r, { ignoreSearch: true });
      try {
        return await Promise.race([net, new Promise((_, rej) =>
          setTimeout(() => rej(new Error('timeout')), cached ? 4000 : 20000))]);
      } catch {
        return cached
          || (r.mode === 'navigate' && await caches.match('index.html'))
          || Response.error();
      }
    })());
    return;
  }

  if (/(^|\.)(fonts\.googleapis\.com|fonts\.gstatic\.com)$/.test(u.hostname)) {
    e.respondWith(caches.open(FONTS).then(async c => {
      const hit = await c.match(r);
      if (hit) return hit;
      try {
        const res = await fetch(r);
        if (res.ok || res.type === 'opaque') c.put(r, res.clone());  // เก็บเฉพาะที่โหลดสำเร็จ
        return res;
      } catch { return Response.error(); }
    }));
  }
});