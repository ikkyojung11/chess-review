// 앱 진입점: 라우팅 + 새 게임 자동 감지 + 미리 준비(엔진·오프닝)
import { html, render, useState, useEffect, useRef, navigate, openGame, LS } from './lib.js';
import { Home } from './home.js';
import { Review } from './review.js';
import { History } from './history.js';
import { startWatcher } from './watcher.js';
import { resultFor, opponentOf } from './chesscom.js';
import { getBatchPool } from './engine.js';
import { loadOpenings } from './openings.js';

let nonce = 0;
function parseRoute() {
  nonce++;
  const h = location.hash.replace(/^#/, '');
  if (h.startsWith('/review')) return { name: 'review', mode: 'pending', nonce };
  const m = h.match(/^\/r\/([\w-]+)/);
  if (m) return { name: 'review', mode: 'saved', id: m[1], nonce };
  if (h.startsWith('/history')) return { name: 'history' };
  return { name: 'home' };
}

const RES_KO = { win: '승', loss: '패', draw: '무' };

// 화면이 뜬 뒤 한가할 때 엔진과 오프닝 데이터를 미리 받아두기
function warmUp() {
  const run = () => {
    loadOpenings().catch(() => {});
    getBatchPool().init().catch(() => {});
  };
  if ('requestIdleCallback' in window) requestIdleCallback(run, { timeout: 2500 });
  else setTimeout(run, 1200);
}

function App() {
  const [route, setRoute] = useState(parseRoute);
  const [autoOn, setAutoOn] = useState(LS.get('autoReview', true));
  const [watch, setWatch] = useState({ ok: true, at: null });
  const [latestEnd, setLatestEnd] = useState(null);
  const [banner, setBanner] = useState(null);
  const routeRef = useRef(route);
  routeRef.current = route;
  const autoRef = useRef(autoOn);
  autoRef.current = autoOn;

  useEffect(() => {
    const on = () => { setRoute(parseRoute()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', on);
    warmUp();
    return () => window.removeEventListener('hashchange', on);
  }, []);

  // 새 게임이 끝나면: 다른 화면이거나 앱을 안 보고 있으면 바로 복기 시작,
  // 다른 복기를 보고 있는 중이면 위에 알림만 띄움
  useEffect(() => startWatcher({
    isEnabled: () => autoRef.current,
    onStatus: setWatch,
    onGames: (games) => setLatestEnd(games[0] ? games[0].end_time : 0),
    onNew: (g) => {
      if (routeRef.current.name === 'review' && !document.hidden) { setBanner(g); return; }
      setBanner(null);
      openGame(g, true);
    },
  }), []);

  const toggleAuto = () => {
    const v = !autoOn;
    setAutoOn(v);
    LS.set('autoReview', v);
  };

  const inReview = route.name === 'review';
  let page;
  if (inReview) page = html`<${Review} key=${route.nonce} route=${route} />`;
  else if (route.name === 'history') page = html`<${History} />`;
  else page = html`<${Home} latestEnd=${latestEnd} autoOn=${autoOn} watch=${watch} />`;

  const liveCls = 'live' + (autoOn ? (watch.ok ? ' on' : ' err') : '');

  return html`
    <header class="top">
      ${inReview
        ? html`<button class="back" onClick=${() => (history.length > 1 ? history.back() : navigate('#/'))} aria-label="뒤로">‹</button><span class="title">복기</span>`
        : html`<a class="logo" href="#/"><span class="logo-mark">♞</span> 체스 복기</a>`}
      <span class="grow"></span>
      <button class=${liveCls} onClick=${toggleAuto} aria-pressed=${autoOn} title="chess.com에서 게임이 끝나면 자동으로 복기를 시작해요">
        <span class="ldot"></span>자동 ${autoOn ? '켜짐' : '꺼짐'}
      </button>
    </header>
    <main class=${inReview ? 'with-toolbar' : 'with-tabbar'}>
      ${banner && html`
        <div class="banner">
          <span>방금 끝난 게임: vs ${opponentOf(banner).username} (${RES_KO[resultFor(banner)] || '-'})</span>
          <span class="grow"></span>
          <button class="btn sm" onClick=${() => { const g = banner; setBanner(null); openGame(g, true); }}>복기하기</button>
          <button class="btn ghost sm" onClick=${() => setBanner(null)} aria-label="닫기">✕</button>
        </div>`}
      ${page}
    </main>
    ${!inReview && html`
      <nav class="tabbar" aria-label="메뉴">
        <a class=${route.name === 'home' ? 'on' : ''} href="#/"><span class="ti">♟</span>게임</a>
        <a class=${route.name === 'history' ? 'on' : ''} href="#/history"><span class="ti">📈</span>내 기록</a>
      </nav>`}
  `;
}

const root = document.getElementById('app');
root.textContent = '';
render(html`<${App} />`, root);
