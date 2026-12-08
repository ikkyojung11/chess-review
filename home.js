// 홈: 내 chess.com 게임 목록 (I_kkyo 전용, 모바일 배치)
import { html, useState, useEffect, openGame, LS } from './lib.js';
import { MY_USERNAME, getArchives, getMonthGames, monthLabel, TIME_CLASS, resultFor, opponentOf } from './chesscom.js';
import * as db from './db.js';
import { InstallCard } from './install.js';

export { MY_USERNAME };

export const DEPTHS = [
  { v: 12, label: '빠름' },
  { v: 15, label: '보통' },
  { v: 18, label: '정밀' },
];

function fmtDate(ts) {
  const d = new Date(ts * 1000);
  return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  return s < 60 ? `${s}초 전` : `${Math.round(s / 60)}분 전`;
}

const RESULT_KO = {
  win: '승리', checkmated: '체크메이트', resigned: '기권', timeout: '시간패', abandoned: '포기', lose: '패배',
  agreed: '합의 무승부', repetition: '반복 무승부', stalemate: '스테일메이트', insufficient: '기물 부족', '50move': '50수 규칙', timevsinsufficient: '무승부',
};

export function Home({ latestEnd, autoOn, watch }) {
  const [archives, setArchives] = useState([]);
  const [ai, setAi] = useState(0);
  const [games, setGames] = useState(null);
  const [err, setErr] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState(LS.get('filter', 'all'));
  const [depth, setDepth] = useState(LS.get('depth', 12));
  const [done, setDone] = useState({});
  const [notif, setNotif] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'unsupported');
  const [, setTick] = useState(0);
  const [retryKey, setRetryKey] = useState(0);

  // 일시적인 연결 오류는 4초 뒤 자동으로 다시 시도
  const fail = (e) => {
    setErr(e.message || '연결 오류');
    setLoading(false);
    setTimeout(() => setRetryKey((k) => k + 1), 4000);
  };

  // "n초 전" 표시 갱신
  useEffect(() => {
    const t = setInterval(() => setTick((x) => x + 1), 5000);
    return () => clearInterval(t);
  }, []);

  // 새 게임이 생기면 월 목록부터 다시 확인
  useEffect(() => {
    getArchives()
      .then((a) => { setErr(''); setArchives(a); if (!a.length) { setGames([]); setLoading(false); } })
      .catch(fail);
  }, [latestEnd, archives.length ? 0 : retryKey]);

  useEffect(() => {
    if (!archives.length) return;
    const i = Math.min(ai, archives.length - 1);
    setErr('');
    getMonthGames(archives[i], true)
      .then((g) => { setErr(''); setGames(g); setLoading(false); })
      .catch(fail);
  }, [archives, ai, archives.length ? retryKey : 0]);

  // 이미 복기한 게임 표시
  useEffect(() => {
    if (!db.dbEnabled) return;
    db.listReviewIndex()
      .then((rows) => { const m = {}; for (const r of rows) m[r.game_key] = r; setDone(m); })
      .catch(() => {});
  }, [latestEnd]);

  const changeMonth = (i) => { setAi(i); setGames(null); setLoading(true); };
  const askNotif = () => {
    try { Notification.requestPermission().then(setNotif); } catch { setNotif('unsupported'); }
  };
  const pickDepth = (v) => { setDepth(v); LS.set('depth', v); };

  const shown = (games || []).filter((g) => filter === 'all' || g.time_class === filter);
  const me = MY_USERNAME.toLowerCase();

  let status;
  if (!autoOn) status = '자동 복기 꺼짐 · 위의 버튼으로 켤 수 있어요';
  else if (!watch.ok) status = 'chess.com 확인 오류 · 20초 뒤 다시 시도해요';
  else status = watch.at ? `새 게임 확인 ${ago(watch.at)}` : '새 게임 확인 중…';

  return html`
    <div class="home">
      <section class="card hero">
        <h1>${MY_USERNAME}</h1>
        <p class="muted small">게임이 끝나면 앱이 알아서 분석을 시작해요. 켜두기만 하세요.</p>
        <p class=${'status' + (autoOn && watch.ok ? ' ok' : '')}>${status}</p>
        <div class="setting">
          <span class="small muted">분석 정밀도</span>
          <div class="segmini" role="radiogroup" aria-label="분석 정밀도">
            ${DEPTHS.map((d) => html`<button role="radio" aria-checked=${depth === d.v} class=${depth === d.v ? 'on' : ''} onClick=${() => pickDepth(d.v)}>${d.label}</button>`)}
          </div>
        </div>
        ${notif === 'default' && html`<button class="btn wide" onClick=${askNotif}>분석 끝나면 알림 받기</button>`}
      </section>
      <${InstallCard} />

      <div class="monthbar">
        <button class="iconbtn" disabled=${ai >= archives.length - 1} onClick=${() => changeMonth(ai + 1)} aria-label="이전 달">‹</button>
        <b>${archives[ai] ? monthLabel(archives[ai]) : ''}</b>
        <button class="iconbtn" disabled=${ai <= 0} onClick=${() => changeMonth(ai - 1)} aria-label="다음 달">›</button>
      </div>
      <div class="chips">
        ${['all', 'bullet', 'blitz', 'rapid', 'daily'].map((f) => html`
          <button class=${'chip' + (filter === f ? ' on' : '')} onClick=${() => { setFilter(f); LS.set('filter', f); }}>${f === 'all' ? '전체' : TIME_CLASS[f]}</button>`)}
      </div>

      ${err && html`<p class="error small">${err} · 잠시 뒤 다시 시도해요</p>`}
      ${loading && html`<div class="games">${[0, 1, 2, 3].map(() => html`<div class="game skeleton"></div>`)}</div>`}
      ${games && !shown.length && !loading && html`<p class="muted empty">이 달에 둔 게임이 없어요.</p>`}
      <div class="games">
        ${shown.map((g) => {
          const r = resultFor(g);
          const iAmWhite = g.white.username.toLowerCase() === me;
          const mine = iAmWhite ? g.white : g.black;
          const opp = opponentOf(g);
          const rv = done[g.url];
          const myAcc = rv ? (rv.my_color === 'white' ? rv.white_accuracy : rv.black_accuracy) : null;
          return html`
            <button class=${'game' + (rv ? ' reviewed' : '')} onClick=${() => openGame(g)}>
              <span class=${'res ' + (r || '')}>${r === 'win' ? '승' : r === 'loss' ? '패' : r === 'draw' ? '무' : '-'}</span>
              <span class="ginfo">
                <span class="gname"><span class=${'pc ' + (iAmWhite ? 'b' : 'w')}></span>${opp.username} <small>${opp.rating}</small></span>
                <span class="gmeta">${TIME_CLASS[g.time_class] || g.time_class} · ${RESULT_KO[mine.result] || mine.result} · ${fmtDate(g.end_time)}</span>
              </span>
              ${rv
                ? html`<span class="gacc"><b>${myAcc != null ? myAcc.toFixed(1) : '✓'}</b><small>내 정확도</small></span>`
                : html`<span class="chev">›</span>`}
            </button>`;
        })}
      </div>
      <p class="credits">분석 엔진 Stockfish.js (GPLv3) · 기물 이미지 cburnett (CC BY-SA 3.0) · 오프닝 데이터 lichess (CC0) · 게임 데이터 chess.com 공개 API</p>
    </div>`;
}
