// 앱 설치용 서비스워커
// - 내 앱 파일: 항상 최신을 먼저 받고, 인터넷이 안 되면 저장해둔 것으로 열기
// - 버전이 고정된 외부 파일(엔진·라이브러리): 한 번 받으면 저장해두고 바로 사용
// - chess.com·저장소 요청은 건드리지 않음
const SHELL = 'shell-v2';
const CDN = 'cdn-v1';
// 경로는 이 파일 위치 기준 (깃허브 주소처럼 폴더 아래에 있어도 동작)
const CORE = ['./', './styles.css', './config.js', './main.js', './lib.js', './home.js', './review.js', './history.js',
  './watcher.js', './chesscom.js', './db.js', './engine.js', './analysis.js', './classify.js', './board.js',
  './widgets.js', './openings.js', './cache.js', './history-helpers.js', './install.js', './icon-192.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(SHELL).then((c) => Promise.all(CORE.map((u) => c.add(u).catch(() => {})))));
  self.skipWaiting();
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys()
    .then((keys) => Promise.all(keys.filter((k) => k !== SHELL && k !== CDN).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

const pinned = (u) => (u.hostname === 'unpkg.com' || u.hostname === 'cdn.jsdelivr.net') && /@\d/.test(u.pathname);
const looseCdn = (u) => u.hostname === 'cdn.jsdelivr.net' && u.pathname.startsWith('/gh/');

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const u = new URL(req.url);

  if (u.origin === self.location.origin) {
    if (u.pathname.includes('/api/')) return;
    e.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(req, copy)); }
          return res;
        })
        .catch(async () => (await caches.match(req, { ignoreSearch: true })) ||
          (req.mode === 'navigate' ? caches.match('./') : Response.error())),
    );
    return;
  }

  if (pinned(u)) {
    e.respondWith(caches.open(CDN).then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }

  if (looseCdn(u)) {
    e.respondWith(caches.open(CDN).then(async (c) => {
      const hit = await c.match(req);
      const net = fetch(req).then((res) => { if (res.ok || res.type === 'opaque') c.put(req, res.clone()); return res; });
      if (hit) { net.catch(() => {}); return hit; }
      return net;
    }));
  }
});
