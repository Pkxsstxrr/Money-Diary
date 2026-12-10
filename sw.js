/* Money Diary — service worker v49
   ของเดิม (v23) แก้ปัญหาแชร์สลิปไม่เข้าแอป:
   1) ไม่ใช้ cache.addAll (ไฟล์เดียวพัง = SW ไม่ติดตั้งเลย)
   2) Response.redirect ใช้ absolute URL เสมอ
   3) จับ POST ได้ทั้ง /  และ /index.html
   4) ครอบ try ทั้งก้อน ไม่ให้ respondWith reject
   v24:
   5) รับ POST ที่ ./share-target ด้วย
   6) ลบเฉพาะแคชของแอปนี้ ไม่ลบของเว็บอื่นในโดเมนเดียวกัน
   7) หน้าเว็บรอเน็ตไม่เกิน 4 วินาที แล้วใช้สำเนาในเครื่อง
   8) เก็บ index.html ชุดเดียว ไม่แยกตาม ?shared=1 / ?action=scan
   เพิ่มใน v25 (ค้นคำว่า [v25]):
   9)  ไม่เก็บหน้าล็อกอิน Wi-Fi / หน้า error ที่ตอบ 200 มาทับสำเนาแอป
   10) แยก cache ไลบรารี+โมเดลภาษา (sabuchi-libs) ออกจากเวอร์ชันแอป
       → ขึ้นเวอร์ชันใหม่ไม่ต้องโหลดซ้ำ และ install ไม่ต้องรอโหลดไฟล์ใหญ่
   11) cache.put ของส่วน cache-first อยู่ใน waitUntil แล้ว
   v49:
   12) เน็ตตอบ 404/500 (res.ok = false) → ใช้สำเนาในเครื่องแทน ไม่ส่งหน้า error ให้ผู้ใช้ */

const CACHE_NAME   = 'sabuchi-v49';
const LIB_CACHE    = 'sabuchi-libs';      // [v25] ไม่ผูกกับเวอร์ชันแอป (URL ของไลบรารีมีเลขเวอร์ชันอยู่แล้ว)
const CACHE_PREFIX = 'sabuchi-';
const SHARE_CACHE  = 'sabuchi-shared-photos';
const SHARE_TTL    = 60 * 60 * 1000;
const NET_TIMEOUT  = 4000;                // ms
const APP_MARKER   = 'Money Diary';          // [v25] ข้อความที่ต้องมีใน index.html ของจริง

const SCOPE      = self.registration.scope;
const SCOPE_PATH = new URL(SCOPE).pathname;
const scopeURL   = (path) => new URL(path, SCOPE).href;
const SHELL_URL  = scopeURL('index.html');

const ASSETS = [
  './',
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
  // [v27] แกน wasm ของ tesseract (ชื่อไฟล์ที่ worker เลือกใช้ขึ้นกับ CPU) — ไฟล์ที่ไม่มีจะถูกข้ามเอง (allSettled)
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core-simd-lstm.wasm.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core-lstm.wasm.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core-simd.wasm.js',
  'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.0.0/tesseract-core.wasm.js',
  'https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js',
  'https://cdn.jsdelivr.net/npm/jsqr@1.4.0/dist/jsQR.js',
  'https://tessdata.projectnaptha.com/4.0.0/tha.traineddata.gz',
  'https://tessdata.projectnaptha.com/4.0.0/eng.traineddata.gz',
];

const RUNTIME_CACHEABLE = /^https:\/\/(cdn\.jsdelivr\.net|cdnjs\.cloudflare\.com|tessdata\.projectnaptha\.com|fonts\.googleapis\.com|fonts\.gstatic\.com)\//;

/* ---------- Install ----------
   [v25] precache เฉพาะไฟล์ของแอป (เล็ก) — ไลบรารี/โมเดลภาษาไปโหลดทีหลังผ่าน WARM_LIBS
   เพื่อไม่ให้การอัปเดตแอปต้องรอดาวน์โหลดไฟล์ใหญ่ */
self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);

    // ห้ามใช้ addAll เด็ดขาด — ไฟล์เดียวโหลดไม่ได้จะทำให้ install ล้มทั้งตัว
    // cache:'reload' = ดึงจากเซิร์ฟเวอร์จริง ไม่เอาสำเนาเก่าใน HTTP cache
    const results = await Promise.allSettled(
      ASSETS.map(u => cache.add(new Request(u, { cache: 'reload' })))
    );
    results.forEach((r, i) => {
      if (r.status === 'rejected') console.warn('[SW] แคชไม่สำเร็จ:', ASSETS[i], r.reason);
    });

    await self.skipWaiting();
  })());
});

/* ---------- [v25] ไลบรารี/โมเดลภาษา ---------- */
async function warmLibs(){
  const libs = await caches.open(LIB_CACHE);
  await Promise.allSettled(OPTIONAL_ASSETS.map(async (u) => {
    if (await libs.match(u)) return;                       // มีแล้ว ไม่โหลดซ้ำ
    await libs.add(new Request(u, { mode: 'cors' }));
  }));
}

// ย้ายไลบรารีที่เคยอยู่ใน cache เวอร์ชันเก่า (v23/v24) มาไว้ที่ LIB_CACHE ก่อนลบ — ไม่ต้องโหลดซ้ำตอนอัปเกรด
async function migrateLibs(oldKeys){
  try{
    const libs = await caches.open(LIB_CACHE);
    for (const k of oldKeys){
      const c = await caches.open(k);
      for (const req of await c.keys()){
        if (!RUNTIME_CACHEABLE.test(req.url)) continue;
        if (await libs.match(req)) continue;
        const res = await c.match(req);
        if (res) await libs.put(req, res);
      }
    }
  }catch(e){ console.warn('[SW] ย้ายไลบรารีไม่สำเร็จ', e); }
}

/* ---------- Activate ---------- */
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const keys = await caches.keys();
    const old = keys
      .filter(k => k.startsWith(CACHE_PREFIX))              // ไม่แตะแคชของเว็บอื่น
      .filter(k => k !== CACHE_NAME && k !== SHARE_CACHE && k !== LIB_CACHE);
    await migrateLibs(old);                                  // [v25]
    await Promise.all(old.map(k => caches.delete(k)));
    await pruneShareCache();
    await self.clients.claim();
  })());
});

/* ---------- แคชรูปที่แชร์ ---------- */
async function clearShareCache(){
  try{
    const cache = await caches.open(SHARE_CACHE);
    const keys = await cache.keys();
    await Promise.all(keys.map(k => cache.delete(k)));
  }catch(e){}
}
async function pruneShareCache(){
  try{
    const cache = await caches.open(SHARE_CACHE);
    const meta = await cache.match('/__shared_meta');
    if(!meta){ await clearShareCache(); return; }
    let ts = 0;
    try{ ts = (await meta.json()).ts || 0; }catch(e){}
    if(!ts || Date.now() - ts > SHARE_TTL) await clearShareCache();
  }catch(e){}
}

self.addEventListener('message', (e) => {
  if(!e.data) return;
  if(e.data.type === 'SHARE_CLEAR') e.waitUntil(clearShareCache());
  if(e.data.type === 'SKIP_WAITING') self.skipWaiting();
  if(e.data.type === 'WARM_LIBS') e.waitUntil(warmLibs().catch(() => {}));   // [v25]
});

/* ---------- Share target ---------- */
async function handleShareTarget(request){
  let cache = null;
  try{
    cache = await caches.open(SHARE_CACHE);
    await clearShareCache();

    const contentLength = request.headers.get('content-length') || '0';
    const formData = await request.formData();

    const debugParts = [`body=${contentLength}B`];
    for(const [key, value] of formData.entries()){
      if(value instanceof File) debugParts.push(`${key}=File("${value.name}", ${value.type || 'no-type'}, ${value.size}B)`);
      else debugParts.push(`${key}=text("${String(value).slice(0,60)}")`);
    }
    await cache.put('/__shared_debug',
      new Response(debugParts.length > 1 ? debugParts.join(' | ') : `${debugParts[0]} | (formData ว่างเปล่า ไม่มีฟิลด์ใดๆ)`));

    // รับทั้งชื่อฟิลด์ photos และชื่ออื่นที่ระบบส่งมา
    let files = formData.getAll('photos').filter(f => f instanceof File && f.size > 0);
    if(!files.length){
      files = [];
      for(const v of formData.values()){
        if(v instanceof File && v.size > 0) files.push(v);
      }
    }

    await cache.put('/__shared_count', new Response(String(files.length)));
    for(let i = 0; i < files.length; i++){
      await cache.put(`/__shared_photo_${i}`, new Response(files[i], {
        headers: {
          'Content-Type': files[i].type || 'image/jpeg',
          'X-File-Name': encodeURIComponent(files[i].name || `photo_${i}`),
        }
      }));
    }
    await cache.put('/__shared_meta', new Response(
      JSON.stringify({ ts: Date.now(), count: files.length }),
      { headers: { 'Content-Type': 'application/json' } }
    ));
  }catch(err){
    console.error('[SW] share target ล้มเหลว', err);
    try{
      if(!cache) cache = await caches.open(SHARE_CACHE);
      await cache.put('/__shared_debug', new Response(`ERROR: ${err && err.message ? err.message : err}`));
      await cache.put('/__shared_count', new Response('0'));
      await cache.put('/__shared_meta', new Response(
        JSON.stringify({ ts: Date.now(), count: 0 }),
        { headers: { 'Content-Type': 'application/json' } }
      ));
    }catch(e){}
  }

  // ต้องเป็น absolute URL — relative ทำให้บางเบราว์เซอร์โยน TypeError แล้วเงียบไปเลย
  return Response.redirect(scopeURL('index.html?shared=1'), 303);
}

/* ---------- [v25] ตรวจว่าที่ได้มาเป็นไฟล์ของแอปจริง ก่อนเก็บทับสำเนาในเครื่อง ---------- */
async function looksLikeApp(res, kind){
  try{
    if (kind === 'manifest'){
      const j = JSON.parse(await res.text());
      return !!(j && j.short_name);
    }
    const ct = (res.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('html')) return false;
    return (await res.text()).includes(APP_MARKER);
  }catch(err){ return false; }
}

/* ---------- network-first แบบจำกัดเวลา ---------- */
function networkFirst(e, key, fallbackKey, kind){
  const network = fetch(e.request);

  // เก็บสำเนาล่าสุดไว้ใช้ตอนออฟไลน์ (ทำต่อจนเสร็จ แม้จะตอบด้วยสำเนาในเครื่องไปก่อนแล้ว)
  e.waitUntil(network.then(async (res) => {
    if (!res || !res.ok) return;
    const copy  = res.clone();   // ต้อง clone ทันที ก่อนส่ง res ให้หน้าเว็บ
    const probe = res.clone();
    if (!(await looksLikeApp(probe, kind))) return;     // [v25] หน้าล็อกอิน Wi-Fi / หน้า error → ไม่เก็บ
    const c = await caches.open(CACHE_NAME);
    await c.put(key, copy);
  }).catch(() => {}));

  return (async () => {
    try{
      const res = await Promise.race([
        network,
        new Promise(r => setTimeout(r, NET_TIMEOUT)),   // หมดเวลา → ได้ undefined
      ]);
      if (res && res.ok) return res;
      var bad = res;                                    // ตอบมาแต่เป็น error (404/500) เก็บไว้ใช้ถ้าไม่มีสำเนา
    }catch(err){ /* ออฟไลน์ */ }

    const cached = (await caches.match(key, { ignoreSearch: true }))
                || (fallbackKey && await caches.match(fallbackKey));
    if (cached) return cached;
    if (bad) return bad;

    try{ return await network; }   // ยังไม่มีสำเนาในเครื่อง → รอเน็ตต่อ
    catch(err){
      return new Response('ออฟไลน์อยู่ และยังไม่มีสำเนาในเครื่อง', {
        status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }
  })();
}

/* ---------- Fetch ---------- */
self.addEventListener('fetch', (e) => {
  const req = e.request;
  let url;
  try{ url = new URL(req.url); }catch(err){ return; }
  if (url.pathname.startsWith('/api/')) return;   // ไม่ให้ SW แตะ endpoint cloud OCR

  const sameOrigin = url.origin === self.location.origin;

  const isShareTarget =
    req.method === 'POST' && sameOrigin &&
    (url.pathname === SCOPE_PATH ||
     url.pathname.endsWith('/index.html') ||
     url.pathname.endsWith('/share-target'));

  if (isShareTarget) {
    e.respondWith(handleShareTarget(req));
    return;
  }
  if (req.method !== 'GET') return;

  // หน้าเว็บ: network-first ให้ deploy ใหม่เห็นผลทันที
  const isShell = sameOrigin &&
    (url.pathname === SCOPE_PATH || url.pathname === SCOPE_PATH + 'index.html');
  if (req.mode === 'navigate' || isShell) {
    // index.html ใช้คีย์เดียว ไม่แยกตาม ?shared=1 / ?action=scan
    const key = isShell ? SHELL_URL : url.origin + url.pathname;
    e.respondWith(networkFirst(e, key, SHELL_URL, 'html'));
    return;
  }
  if (sameOrigin && url.pathname.endsWith('/manifest.json')) {
    e.respondWith(networkFirst(e, url.origin + url.pathname, null, 'manifest'));
    return;
  }

  // ที่เหลือ cache-first
  e.respondWith((async () => {
    const cached = await caches.match(req);
    if (cached) return cached;
    try{
      const res = await fetch(req);
      if (res && (res.ok || res.type === 'opaque')
          && (sameOrigin || RUNTIME_CACHEABLE.test(url.href))) {
        const copy = res.clone();
        // [v25] ไลบรารีข้ามโดเมนไปไว้ LIB_CACHE, ไฟล์ของแอปไว้ CACHE_NAME; ใส่ waitUntil กันถูกตัดก่อนเขียนเสร็จ
        e.waitUntil(caches.open(sameOrigin ? CACHE_NAME : LIB_CACHE)
          .then(c => c.put(req, copy)).catch(() => {}));
      }
      return res;
    }catch(err){
      return new Response('', { status: 504 });
    }
  })());
});
