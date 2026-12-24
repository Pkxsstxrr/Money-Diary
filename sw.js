/* Money Diary — service worker v80
   สรุปของเดิม (v23–v49): ไม่ใช้ addAll, redirect เป็น absolute URL, รับ POST ที่ / /index.html /share-target,
   ลบเฉพาะแคชของแอปนี้, network-first รอไม่เกิน 4 วิ, เก็บ index.html ชุดเดียว,
   ไม่เก็บหน้าล็อกอิน Wi-Fi, แยก LIB_CACHE, เน็ตตอบ 404/500 → ใช้สำเนาในเครื่อง
   v50:
   13) Navigation Preload — เปิดแอปเร็วขึ้น
   14) install ตรวจเนื้อหา index.html/manifest ก่อนเก็บ (กันหน้าล็อกอิน Wi-Fi)
   15) activate: ไฟล์หลักใน cache ใหม่ไม่ครบ → ยกจาก cache เก่ามาก่อนลบ
   16) clone response ทันทีที่ได้มา และอ่าน body ครั้งเดียว
   17) รองรับ opaqueredirect
   18) ไม่ส่ง/ไม่เก็บ opaque ให้คำขอแบบ cors
   19) ล้าง timeout, จำกัดรูปที่แชร์, ล้างแคชรูปด้วย caches.delete
   20) ตอบ GET_VERSION
   v68:
   21) ไม่โหลด tesseract-core แบบ non-LSTM ล่วงหน้าแล้ว (แอปใช้ OEM 1 = LSTM อย่างเดียว)
   22) activate: ลบไฟล์ core ที่ไม่ใช้ออกจาก LIB_CACHE เพื่อคืนพื้นที่
   v69–v70: เปลี่ยนเลขเวอร์ชันให้ตรงกับ index.html (ตรรกะเหมือน v68)
   v71–v72: เปลี่ยนเลขเวอร์ชันให้ตรงกับ index.html (ตรรกะเหมือนเดิม) */

const VERSION      = 'v80';
const CACHE_NAME   = `sabuchi-${VERSION}`;
const LIB_CACHE    = 'sabuchi-libs';
const CACHE_PREFIX = 'sabuchi-';
const SHARE_CACHE  = 'sabuchi-shared-photos';
const SHARE_TTL    = 60 * 60 * 1000;
const SHARE_MAX    = 20;
const NET_TIMEOUT  = 4000;
const APP_MARKER   = 'Money Diary';

const SCOPE      = self.registration.scope;
const SCOPE_PATH = new URL(SCOPE).pathname;
const scopeURL   = (path) => new URL(path, SCOPE).href;
const SHELL_URL  = scopeURL('index.html');

const ASSETS = [
  './index.html',
  './manifest.json',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
  './icon-maskable-192.png',
  './icon-maskable-512.png',
];

const OPTIONAL_ASSETS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.0.4/dist/tesseract.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js@5.0.4/dist/worker.min.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core-simd-lstm.wasm.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core-lstm.wasm.js',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js',
  'https://tessdata.projectnaptha.com/4.0.0/tha.traineddata.gz',
  'https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz',
];

/* [v68] core แบบ non-LSTM ที่เคยโหลดล่วงหน้าไว้ — ลบทิ้งตอน activate */
const DROPPED_LIBS = [
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core-simd.wasm.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core.wasm.js',
];

const RUNTIME_CACHEABLE = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|tessdata\.projectnaptha\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

/* ---------- ตัวช่วย ---------- */
function sleep(ms){
  let id;
  const p = new Promise(r => { id = setTimeout(r, ms); });
  p.cancel = () => clearTimeout(id);
  return p;
}

function isAppBody(body, contentType, kind){
  try{
    if (kind === 'manifest'){ const j = JSON.parse(body); return !!(j && j.short_name); }
    return (contentType || '').toLowerCase().includes('html') && body.includes(APP_MARKER);
  }catch(_){ return false; }
}

function rebuild(res, body){
  return new Response(body, { status: res.status, statusText: res.statusText, headers: res.headers });
}

const kindOf = (u) => u.endsWith('.html') ? 'html' : u.endsWith('manifest.json') ? 'manifest' : null;

/* ---------- Install ---------- */
async function precacheOne(cache, u){
  const req = new Request(u, { cache: 'reload' });
  const res = await fetch(req);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const kind = kindOf(u);
  if (!kind) return cache.put(req, res);
  const body = await res.text();
  if (!isAppBody(body, res.headers.get('content-type'), kind))
    throw new Error('เนื้อหาไม่ใช่ของแอป (อาจเป็นหน้าล็อกอิน Wi-Fi)');
  return cache.put(req, rebuild(res, body));
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const results = await Promise.allSettled(ASSETS.map(u => precacheOne(cache, u)));
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.warn('[SW] แคชไม่สำเร็จ:', ASSETS[i], r.reason);
    });
    await self.skipWaiting();
  })());
});

/* ---------- ไลบรารี/โมเดลภาษา ---------- */
async function warmLibs(){
  const libs = await caches.open(LIB_CACHE);
  await Promise.allSettled(OPTIONAL_ASSETS.map(async (u) => {
    if (await libs.match(u)) return;
    await libs.add(new Request(u, { mode: 'cors' }));
  }));
}

async function migrateLibs(oldKeys){
  try{
    const libs = await caches.open(LIB_CACHE);
    for (const k of oldKeys){
      const c = await caches.open(k);
      for (const req of await c.keys()){
        if (!RUNTIME_CACHEABLE.test(req.url)) continue;
        if (DROPPED_LIBS.includes(req.url)) continue;              // [v68]
        if (await libs.match(req)) continue;
        const res = await c.match(req);
        if (res) await libs.put(req, res);
      }
    }
  }catch(e){ console.warn('[SW] ย้ายไลบรารีไม่สำเร็จ', e); }
}

/* [v68] คืนพื้นที่จากไฟล์ core ที่ไม่ได้ใช้ */
async function dropUnusedLibs(){
  try{
    if (!(await caches.has(LIB_CACHE))) return;
    const libs = await caches.open(LIB_CACHE);
    await Promise.all(DROPPED_LIBS.map(u => libs.delete(u, { ignoreVary: true })));
  }catch(_){}
}

async function carryOverShell(oldKeys){
  try{
    const cur = await caches.open(CACHE_NAME);
    for (const url of ASSETS.map(scopeURL)){
      if (await cur.match(url)) continue;
      for (const k of oldKeys){
        const hit = await (await caches.open(k)).match(url);
        if (hit){ await cur.put(url, hit); break; }
      }
    }
  }catch(e){ console.warn('[SW] ยกไฟล์หลักจาก cache เก่าไม่สำเร็จ', e); }
}

/* ---------- Activate ---------- */
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    if (self.registration.navigationPreload){
      try{ await self.registration.navigationPreload.enable(); }catch(_){}
    }
    const keys = await caches.keys();
    const old = keys
      .filter(k => k.startsWith(CACHE_PREFIX))
      .filter(k => ![CACHE_NAME, SHARE_CACHE, LIB_CACHE].includes(k))
      .reverse();
    await carryOverShell(old);
    await migrateLibs(old);
    await Promise.all(old.map(k => caches.delete(k)));
    await dropUnusedLibs();                                          // [v68]
    await pruneShareCache();
    await self.clients.claim();
  })());
});

/* ---------- แคชรูปที่แชร์ ---------- */
const clearShareCache = () => caches.delete(SHARE_CACHE).catch(() => {});

async function pruneShareCache(){
  try{
    if (!(await caches.has(SHARE_CACHE))) return;
    const cache = await caches.open(SHARE_CACHE);
    const meta = await cache.match('/__shared_meta');
    let ts = 0;
    if (meta){ try{ ts = (await meta.json()).ts || 0; }catch(_){} }
    if (!ts || Date.now() - ts > SHARE_TTL) await clearShareCache();
  }catch(_){}
}

self.addEventListener('message', (e) => {
  const type = e.data && e.data.type;
  if (type === 'SHARE_CLEAR')       e.waitUntil(clearShareCache());
  else if (type === 'SKIP_WAITING') self.skipWaiting();
  else if (type === 'WARM_LIBS')    e.waitUntil(warmLibs().catch(() => {}));
  else if (type === 'GET_VERSION' && e.ports && e.ports[0]) e.ports[0].postMessage({ version: VERSION });
});

/* ---------- Share target ---------- */
async function writeShareMeta(cache, count){
  await cache.put('/__shared_count', new Response(String(count)));
  await cache.put('/__shared_meta', new Response(
    JSON.stringify({ ts: Date.now(), count }),
    { headers: { 'Content-Type': 'application/json' } }
  ));
}

async function handleShareTarget(request){
  try{
    await clearShareCache();
    const cache = await caches.open(SHARE_CACHE);

    const contentLength = request.headers.get('content-length') || '0';
    const formData = await request.formData();

    const debugParts = [`body=${contentLength}B`];
    for (const [key, value] of formData.entries()){
      if (value instanceof File) debugParts.push(`${key}=File("${value.name}", ${value.type || 'no-type'}, ${value.size}B)`);
      else debugParts.push(`${key}=text("${String(value).slice(0,60)}")`);
    }

    let files = formData.getAll('photos').filter(f => f instanceof File && f.size > 0);
    if (!files.length){
      files = [...formData.values()].filter(v => v instanceof File && v.size > 0);
    }
    if (files.length > SHARE_MAX){
      debugParts.push(`ตัดเหลือ ${SHARE_MAX} จาก ${files.length} รูป`);
      files = files.slice(0, SHARE_MAX);
    }

    await cache.put('/__shared_debug',
      new Response(debugParts.length > 1 ? debugParts.join(' | ') : `${debugParts[0]} | (formData ว่างเปล่า ไม่มีฟิลด์ใดๆ)`));

    for (let i = 0; i < files.length; i++){
      await cache.put(`/__shared_photo_${i}`, new Response(files[i], {
        headers: {
          'Content-Type': files[i].type || 'image/jpeg',
          'X-File-Name': encodeURIComponent(files[i].name || `photo_${i}`),
        }
      }));
    }
    await writeShareMeta(cache, files.length);
  }catch(err){
    console.error('[SW] share target ล้มเหลว', err);
    try{
      const cache = await caches.open(SHARE_CACHE);
      await cache.put('/__shared_debug', new Response(`ERROR: ${err && err.message ? err.message : err}`));
      await writeShareMeta(cache, 0);
    }catch(_){}
  }
  return Response.redirect(scopeURL('index.html?shared=1'), 303);
}

/* ---------- network-first แบบจำกัดเวลา ---------- */
async function fetchFresh(e){
  if (e.preloadResponse){
    try{ const pre = await e.preloadResponse; if (pre) return pre; }catch(_){}
  }
  return fetch(e.request);
}

function networkFirst(e, key, fallbackKey, kind){
  const network = fetchFresh(e).then(res => ({ res, copy: (res && res.ok) ? res.clone() : null }));

  e.waitUntil(network.then(async ({ copy }) => {
    if (!copy) return;
    const body = await copy.text();
    if (!isAppBody(body, copy.headers.get('content-type'), kind)) return;
    const c = await caches.open(CACHE_NAME);
    await c.put(key, rebuild(copy, body));
  }).catch(() => {}));

  return (async () => {
    let bad = null;
    const timer = sleep(NET_TIMEOUT);
    try{
      const r = await Promise.race([network.then(x => x.res), timer]);
      if (r && (r.ok || r.type === 'opaqueredirect')) return r;
      if (r) bad = r;
    }catch(_){}
    finally{ timer.cancel(); }

    const cached = (await caches.match(key, { ignoreSearch: true }))
                || (fallbackKey && await caches.match(fallbackKey));
    if (cached) return cached;
    if (bad) return bad;

    try{ return (await network).res; }
    catch(_){
      return new Response('ออฟไลน์อยู่ และยังไม่มีสำเนาในเครื่อง', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })();
}

/* ---------- cache-first ---------- */
async function cacheFirst(e, url, sameOrigin){
  const req = e.request;
  const cached = await caches.match(req);
  if (cached && !(cached.type === 'opaque' && req.mode === 'cors')) return cached;

  try{
    const res = await fetch(req);
    const allowed = sameOrigin || RUNTIME_CACHEABLE.test(url.href);
    const storable = res.ok || (res.type === 'opaque' && req.mode === 'no-cors');
    if (allowed && storable && res.status !== 206){
      const copy = res.clone();
      e.waitUntil(caches.open(sameOrigin ? CACHE_NAME : LIB_CACHE)
        .then(c => c.put(req, copy)).catch(() => {}));
    }
    return res;
  }catch(_){
    return cached || new Response('', { status: 504 });
  }
}

/* ---------- Fetch ---------- */
self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.cache === 'only-if-cached' && req.mode !== 'same-origin') return;

  let url;
  try{ url = new URL(req.url); }catch(_){ return; }
  if (!url.protocol.startsWith('http')) return;
  if (url.pathname.startsWith('/api/')) return;

  const sameOrigin = url.origin === self.location.origin;

  const isShareTarget =
    req.method === 'POST' && sameOrigin &&
    (url.pathname === SCOPE_PATH ||
     url.pathname.endsWith('/index.html') ||
     url.pathname.endsWith('/share-target'));
  if (isShareTarget){ e.respondWith(handleShareTarget(req)); return; }

  if (req.method !== 'GET') return;

  const isShell = sameOrigin &&
    (url.pathname === SCOPE_PATH || url.pathname === SCOPE_PATH + 'index.html');
  if (req.mode === 'navigate' || isShell){
    const key = isShell ? SHELL_URL : url.origin + url.pathname;
    e.respondWith(networkFirst(e, key, SHELL_URL, 'html'));
    return;
  }
  if (sameOrigin && url.pathname.endsWith('/manifest.json')){
    e.respondWith(networkFirst(e, url.origin + url.pathname, null, 'manifest'));
    return;
  }

  e.respondWith(cacheFirst(e, url, sameOrigin));
});