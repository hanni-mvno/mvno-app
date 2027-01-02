/* 서비스워커: 앱 파일을 폰에 저장해 인터넷 없이도 열리게 한다(여행 가계부 sw.js 구조).
   배포할 때마다 VERSION을 올려야 새 버전이 설치된다(js/shell.mjs의 APP_VERSION과 같게).
   행사 자료(data/)는 '인터넷 먼저, 안 되면 저장본'. 개인 자료(IndexedDB)는 건드리지 않는다. */
const VERSION = 'w5.0.1';
const CACHE = 'mvno-app-' + VERSION;
const DATA_CACHE = 'mvno-app-data';
const FILES = [
  './', './index.html', './manifest.webmanifest', './css/app.css',
  './js/app.js', './js/shell.mjs', './js/store.mjs', './js/view.mjs', './js/ai.mjs', './js/lines-ui.mjs', './js/wait-ui.mjs', './js/move-ui.mjs', './js/fit-ui.mjs', './js/home-ui.mjs',
  './lib/parse-ssalmuk.mjs', './lib/match.mjs', './lib/schedule.mjs',
  './lib/interpret/amount.mjs', './lib/interpret/benefit.mjs', './lib/interpret/conditions.mjs', './lib/interpret/count.mjs',
  './lib/interpret/payout.mjs', './lib/interpret/profit.mjs', './lib/interpret/reading.mjs', './lib/interpret/read-eval.mjs', './lib/interpret/free-read.mjs', './lib/interpret/hello-read.mjs', './lib/interpret/ktm-read.mjs', './lib/interpret/hold.mjs', './lib/interpret/detail-notes.mjs', './lib/interpret/benefit-class.mjs', './lib/analyze/status.mjs', './lib/analyze/event.mjs', './lib/lines.mjs', './lib/waitplans.mjs', './lib/moves.mjs', './lib/fit.mjs', './lib/board.mjs', './lib/ics.mjs', './lib/interpret/target.mjs', './lib/interpret/text.mjs', './lib/interpret/variable.mjs',
  './lib/official/html.mjs', './lib/official/carriers.mjs', './lib/official/read.mjs',
  './collector/record.mjs', './collector/official-link.mjs',
  './icons/icon.svg', './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png',
];

self.addEventListener('install', (e) => {
  /* cache:'reload' — 브라우저 HTTP 캐시(GitHub Pages 10분)의 옛 파일이 새 버전에 섞이지 않게 */
  e.waitUntil(caches.open(CACHE).then((c) => Promise.all(FILES.map((f) =>
    fetch(new Request(f, { cache: 'reload' })).then((r) => { if (!r.ok) throw new Error(f + ' ' + r.status); return c.put(f, r); })
  ))).then(() => caches.keys()).then((keys) => {
    /* w4.11.0까지는 '업데이트' 단추를 눌러야만 바뀌어 옛 화면에 머물렀다(01-02 하니 님). 그 버전이 남아 있으면 바로 교체.
       w4.11.1부터는 화면 쪽(js/shell.mjs)이 입력 중이 아닐 때 스스로 적용한다. */
    if (keys.some((k) => /^mvno-app-w4\.(\d|10|11\.0)(\.|$)/.test(k))) return self.skipWaiting();
  }));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('mvno-app-w') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'skip') self.skipWaiting();
});

async function dataFirst(req) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) await cache.put(req, res.clone());
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: true });
    if (!hit) throw err;
    const headers = new Headers(hit.headers);
    headers.set('x-sw-cache', '1'); // 화면에 '저장본(오프라인)' 표시용
    return new Response(await hit.blob(), { status: hit.status, statusText: hit.statusText, headers });
  }
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  const path = url.pathname.slice(new URL(self.registration.scope).pathname.length);
  if (path.startsWith('data/')) { e.respondWith(dataFirst(req)); return; }
  if (req.mode === 'navigate') {
    e.respondWith(caches.match('./index.html').then((r) => r || fetch(req)));
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((hit) => hit || fetch(req)));
});
