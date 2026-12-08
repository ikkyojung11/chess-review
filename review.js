// 복기 화면 (모바일 전용 배치)
import { html, useState, useEffect, useRef, useCallback, store, navigate, LS } from './lib.js';
import { Chess } from 'chess.js';
import { Board, uciToArrow } from './board.js';
import { EvalBar, EvalGraph, MoveStrip, ClassIcon } from './widgets.js';
import { parseGame, analyzePositions, buildReview, coachText, gameKey, pvToSan } from './analysis.js';
import { CLASSES, CLASS_ORDER, MATE, formatScore, moverWin, winPct } from './classify.js';
import { getBatchPool, getLiveEngine } from './engine.js';
import { getCached, putCached } from './cache.js';
import * as db from './db.js';
import { MY_USERNAME } from './chesscom.js';

const BAD = ['inaccuracy', 'mistake', 'blunder', 'miss'];
const KEY = ['brilliant', 'great', 'mistake', 'blunder', 'miss'];
const PHASE_KO = { opening: '오프닝', middlegame: '미들게임', endgame: '엔드게임' };
const GREEN = 'rgba(129,182,76,.9)';
const BLUE = 'rgba(80,150,230,.9)';

function playedAt(h, meta) {
  if (meta && meta.end_time) return new Date(meta.end_time * 1000).toISOString();
  const d = (h.UTCDate || h.Date || '').replace(/\./g, '-');
  if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return new Date(d + 'T' + (h.UTCTime || '00:00:00') + 'Z').toISOString();
  return null;
}

function myColorOf(h) {
  const u = MY_USERNAME.toLowerCase();
  if ((h.White || '').toLowerCase() === u) return 'white';
  if ((h.Black || '').toLowerCase() === u) return 'black';
  return null;
}

// 자동 복기가 끝났을 때 다른 창을 보고 있으면 알려주기
function notifyReady(g, rv) {
  if (!document.hidden) return;
  const mc = myColorOf(g.headers);
  const opp = mc === 'white' ? g.headers.Black : g.headers.White;
  const acc = mc ? rv.accuracy[mc[0]] : null;
  const body = `vs ${opp || '상대'}${acc != null ? ` · 내 정확도 ${acc.toFixed(1)}` : ''}`;
  document.title = '✅ 복기 준비 완료 · 체스 복기';
  const reset = () => {
    if (document.hidden) return;
    document.title = '체스 복기';
    document.removeEventListener('visibilitychange', reset);
  };
  document.addEventListener('visibilitychange', reset);
  try {
    if ('Notification' in window && Notification.permission === 'granted') {
      const n = new Notification('복기 준비 완료', { body, tag: 'chess-review' });
      n.onclick = () => { window.focus(); n.close(); };
    }
  } catch { /* 알림 불가 */ }
}

function accColor(a) {
  if (a == null) return '';
  return a >= 90 ? 'var(--good)' : a >= 75 ? 'var(--ok)' : a >= 60 ? '#f7c631' : '#fa412d';
}

const sanOf = (fen, uci) => (uci ? pvToSan(fen, [uci], 1)[0] || null : null);

// "12. Nf3 Nc6 13. Bb5" 처럼 수 번호를 붙여서 보여주기
function numberLine(fen, sans) {
  const parts = fen.split(' ');
  let no = +parts[5] || 1;
  let white = parts[1] === 'w';
  const out = [];
  sans.forEach((s, i) => {
    if (white) out.push(`${no}.`);
    else if (i === 0) out.push(`${no}…`);
    out.push(s);
    if (!white) no++;
    white = !white;
  });
  return out.join(' ');
}

export function Review({ route }) {
  const [status, setStatus] = useState('loading');
  const [err, setErr] = useState('');
  const [progress, setProgress] = useState([0, 1]);
  const [game, setGame] = useState(null);
  const [positions, setPositions] = useState(null);
  const [review, setReview] = useState(null);
  const [depth, setDepth] = useState(15);
  const [savedId, setSavedId] = useState(null);
  const [saveMsg, setSaveMsg] = useState('');
  const [notes, setNotes] = useState('');
  const [moveNotes, setMoveNotes] = useState({});
  const [idx, setIdx] = useState(0);
  const [tab, setTab] = useState('summary');
  const [flipped, setFlipped] = useState(false);
  const [variation, setVariation] = useState(null);
  const [retry, setRetry] = useState(null);
  const [showNext, setShowNext] = useState(false);
  const [engineOpen, setEngineOpen] = useState(LS.get('engineOpen', false));
  const [live, setLive] = useState(null);
  const [startedAt] = useState(() => Date.now());
  const [tookSec, setTookSec] = useState(null);
  const cancelled = useRef(false);
  const liveTok = useRef(0);

  // 1) 게임 불러오기 + 분석
  useEffect(() => {
    cancelled.current = false;
    (async () => {
      try {
        let g, pos = null, d = 15, id = null, row = null, meta = {};
        if (route.mode === 'saved') {
          if (!db.dbEnabled) throw new Error('저장소가 설정되지 않았어요.');
          row = await db.getReview(route.id);
          g = parseGame(row.pgn);
          pos = row.analysis && row.analysis.positions;
          d = row.depth || 15;
          id = row.id;
        } else {
          const p = store.pending;
          if (!p) { navigate('#/'); return; }
          g = parseGame(p.pgn);
          meta = p.meta || {};
          d = p.depth || 15;
          const key = gameKey(g);
          const usable = (x) => x && (x.depth || 0) >= d && x.positions && x.positions.length === g.fens.length;
          const local = getCached(key);
          if (usable(local)) { pos = local.positions; d = local.depth; }
          if (db.dbEnabled) {
            try {
              row = await db.findReviewByKey(key);
              if (row) id = row.id;
              if (!pos && row && usable({ depth: row.depth, positions: row.analysis && row.analysis.positions })) {
                pos = row.analysis.positions; d = row.depth;
              } else if (row && pos && (row.depth || 0) < d) {
                id = null; // 이 기기의 더 깊은 분석으로 저장소를 갱신
              }
            } catch { /* 저장소가 안 되면 이 기기 기록만 사용 */ }
          }
        }
        if (!g.moves.length) throw new Error('수가 하나도 없는 게임이에요.');
        setGame(g); setDepth(d);
        const mc = myColorOf(g.headers);
        setFlipped(mc === 'black');
        if (row) { setNotes(row.notes || ''); setMoveNotes(row.move_notes || {}); }
        if (!pos) {
          setStatus('analyzing');
          pos = await analyzePositions(g, getBatchPool(), {
            depth: d,
            onProgress: (a, b) => setProgress([a, b]),
            isCancelled: () => cancelled.current,
          });
          setTookSec(Math.round((Date.now() - startedAt) / 1000));
          putCached(gameKey(g), { depth: d, positions: pos });
        }
        const rv = await buildReview(g, pos);
        if (cancelled.current) return;
        setPositions(pos); setReview(rv); setSavedId(id);
        setStatus('ready');
        store.lastReview = { game: g, positions: pos, review: rv };
        if (meta.auto) notifyReady(g, rv);
        if (!id && db.dbEnabled) {
          try {
            const h = g.headers;
            const newId = await db.saveReview({
              game_key: gameKey(g),
              source: meta.url ? 'chess.com' : 'pgn',
              pgn: g.pgn,
              white: h.White || '백',
              black: h.Black || '흑',
              white_elo: parseInt(h.WhiteElo) || null,
              black_elo: parseInt(h.BlackElo) || null,
              result: h.Result || null,
              played_at: playedAt(h, meta),
              time_class: meta.time_class || null,
              opening: rv.openingName,
              my_color: mc,
              white_accuracy: rv.accuracy.w,
              black_accuracy: rv.accuracy.b,
              depth: d,
              counts: rv.counts,
              analysis: { v: 1, positions: pos },
              notes: row ? row.notes : null,
              move_notes: row ? row.move_notes : null,
            });
            setSavedId(newId);
            setSaveMsg('내 기록에 저장했어요');
          } catch (e) {
            setSaveMsg('저장 실패: ' + e.message + ' (이 기기에는 보관돼요)');
          }
        }
      } catch (e) {
        if (e.message === 'cancelled') return;
        setErr(e.message || String(e));
        setStatus('error');
      }
    })();
    return () => { cancelled.current = true; getBatchPool().stop(); };
  }, [route.mode, route.id]);

  const N = game ? game.moves.length : 0;
  const m = review && idx > 0 ? review.moves[idx - 1] : null;

  // 현재 화면의 포지션
  let fen = game ? game.fens[idx] : new Chess().fen();
  let lastMove = m ? { from: m.from, to: m.to } : null;
  if (variation) {
    fen = variation.fens[variation.fens.length - 1];
    lastMove = variation.lastMove;
  }
  if (retry && review) {
    const rm = review.moves[retry.mi];
    fen = retry.fen || rm.fenBefore;
    lastMove = retry.lastMove || (retry.mi > 0 ? { from: review.moves[retry.mi - 1].from, to: review.moves[retry.mi - 1].to } : null);
  }

  // 2) 실시간 엔진: 직접 두어보는 중이거나 엔진 창을 열었을 때만 (휴대폰 배터리·속도 절약)
  const liveWanted = status === 'ready' && (variation || retry || engineOpen);
  useEffect(() => {
    if (!liveWanted) { setLive(null); return; }
    const tok = ++liveTok.current;
    let ch;
    try { ch = new Chess(fen); } catch { return; }
    if (ch.isGameOver()) { setLive({ fen, lines: [], depth: 0, over: true }); return; }
    const eng = getLiveEngine();
    const t = setTimeout(() => {
      eng.stop();
      let last = 0;
      eng.analyze(fen, {
        depth: 18,
        multipv: 2,
        isStale: () => tok !== liveTok.current,
        onUpdate: (lines, d) => {
          if (tok !== liveTok.current) return;
          const now = Date.now();
          if (now - last < 300) return;
          last = now;
          setLive({ fen, lines: lines.slice(), depth: d });
        },
      }).then((r) => { if (r && tok === liveTok.current) setLive({ fen, lines: r.lines, depth: r.depth, done: true }); });
    }, 120);
    return () => { clearTimeout(t); };
  }, [fen, liveWanted]);

  useEffect(() => () => { liveTok.current++; getLiveEngine().stop(); }, []);

  // 두어본 변화의 각 포지션 평가를 실시간 엔진 결과로 채움 (그래프·수 분류에 사용)
  useEffect(() => {
    if (!variation || !live || !live.lines[0]) return;
    const j = variation.fens.length - 1;
    if (variation.fens[j] !== live.fen) return;
    if (!(live.done || live.depth >= 12)) return;
    if ((variation.sdepth[j] || 0) >= live.depth) return;
    setVariation((v) => {
      if (!v || v.fens[j] !== live.fen) return v;
      const scores = v.scores.slice(); const sdepth = v.sdepth.slice();
      scores[j] = live.lines[0].score; sdepth[j] = live.depth;
      return { ...v, scores, sdepth };
    });
  }, [live, variation]);

  // 변화 줄에서 k번째 수의 분류 (추천 수였으면 바로 최선, 아니면 평가가 나온 뒤 손실로 판단)
  const varCls = (v, k) => {
    const mk = v.marks[k];
    if (mk && mk.ok) return 'best';
    // 직전 포지션 평가가 아직 없으면(빠르게 넘긴 경우) 그 전에 알던 평가를 씀
    let a = null;
    for (let i = k; i >= 0 && a == null; i--) a = v.scores[i];
    const b = v.scores[k + 1];
    if (a == null || b == null) return null;
    const color = v.fens[k].split(' ')[1];
    const loss = Math.max(0, moverWin(a, color) - moverWin(b, color));
    return loss < 2 ? 'excellent' : loss < 5 ? 'good' : loss < 10 ? 'inaccuracy' : loss < 20 ? 'mistake' : 'blunder';
  };
  const lastKnown = (arr) => { for (let i = arr.length - 1; i >= 0; i--) if (arr[i] != null) return arr[i]; return 0; };

  // 지금 포지션에서 엔진이 추천하는 수 (저장된 수순이 있으면 바로, 없으면 실시간 엔진)
  const liveHere = live && live.fen === fen && live.lines[0] ? live.lines[0] : null;
  const bestAt = (v) => {
    const cur = v.fens[v.fens.length - 1];
    const pv = v.pvs[v.pvs.length - 1];
    const lv = live && live.fen === cur && live.lines[0] ? live : null;
    if (lv && (lv.depth >= 14 || !pv)) return lv.lines[0].uci;
    return (pv && pv[0]) || (lv && lv.lines[0].uci) || null;
  };

  // 탐색 줄에 한 수 더 두기 → 추천 수였는지 표시하고 다음 추천 수순을 이어감
  const varStep = (v, from, to, promotion) => {
    const cur = v.fens[v.fens.length - 1];
    const ch = new Chess(cur);
    let mv;
    try { mv = ch.move({ from, to, promotion }); } catch { return null; }
    if (!mv) return null;
    const best = bestAt(v);
    const pv = v.pvs[v.pvs.length - 1];
    const nextPv = pv && pv[0] === mv.lan && pv.length > 1 ? pv.slice(1) : null;
    const mark = best ? { ok: mv.lan === best, bestSan: mv.lan === best ? null : sanOf(cur, best) } : { ok: null };
    let score = null;
    if (ch.isCheckmate()) score = ch.turn() === 'w' ? -MATE : MATE;
    else if (ch.isGameOver()) score = 0;
    return {
      ...v,
      scores: [...v.scores, score],
      sdepth: [...v.sdepth, score == null ? 0 : 99],
      fens: [...v.fens, ch.fen()],
      sans: [...v.sans, mv.san],
      moves: [...v.moves, { from, to }],
      marks: [...v.marks, mark],
      pvs: [...v.pvs, nextPv],
      lastMove: { from, to },
    };
  };

  const startVar = (baseIdx) => ({
    baseIdx,
    fens: [game.fens[baseIdx]],
    sans: [], moves: [], marks: [],
    scores: [positions[baseIdx].score], sdepth: [positions[baseIdx].depth || 99],
    pvs: [positions[baseIdx].lines[0] ? positions[baseIdx].lines[0].pv : null],
    lastMove: baseIdx > 0 ? { from: game.moves[baseIdx - 1].from, to: game.moves[baseIdx - 1].to } : null,
  });

  const playUci = (v, uci) => (uci ? varStep(v, uci.slice(0, 2), uci.slice(2, 4), uci[4]) : null);

  // 실수한 자리에서 추천 수를 두어보기
  const tryBestLine = () => {
    if (!m || !m.best) return;
    const v = playUci(startVar(idx - 1), m.best);
    if (v) { setRetry(null); setVariation(v); setTab('review'); }
  };

  // 이동
  const go = useCallback((i) => {
    setVariation(null); setRetry(null); setShowNext(false);
    setIdx(Math.max(0, Math.min(N, i)));
  }, [N]);

  const back = () => {
    if (retry) { setRetry(null); return; }
    if (variation) {
      if (variation.fens.length <= 2) { setVariation(null); return; }
      const cut = (a) => a.slice(0, -1);
      const moves = cut(variation.moves);
      setVariation({ ...variation, fens: cut(variation.fens), sans: cut(variation.sans), moves, marks: cut(variation.marks), pvs: cut(variation.pvs), scores: cut(variation.scores), sdepth: cut(variation.sdepth), lastMove: moves[moves.length - 1] || null });
      return;
    }
    go(idx - 1);
  };
  const fwd = () => {
    if (retry) return;
    if (variation) {
      const v = playUci(variation, bestAt(variation));
      if (v) setVariation(v);
      return;
    }
    go(idx + 1);
  };

  useEffect(() => {
    const onKey = (e) => {
      if (/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      if (status !== 'ready') return;
      if (e.key === 'ArrowLeft') { e.preventDefault(); back(); }
      else if (e.key === 'ArrowRight') { e.preventDefault(); fwd(); }
      else if (e.key === 'Home') { e.preventDefault(); go(0); }
      else if (e.key === 'End') { e.preventDefault(); go(N); }
      else if (e.key === 'f') setFlipped((f) => !f);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  // 판에서 직접 수 두기 (탐색 / 다시 시도)
  const onBoardMove = (from, to, promotion) => {
    if (retry) {
      const ch = new Chess(fen);
      let mv;
      try { mv = ch.move({ from, to, promotion }); } catch { return false; }
      if (!mv) return false;
      const rm = review.moves[retry.mi];
      const pb = positions[retry.mi];
      // 맞히면 그 수부터 추천 수순을 이어서 보여줌
      const toVariation = () => {
        const v = varStep(startVar(retry.mi), from, to, promotion);
        if (v) { v.fromRetry = true; setRetry(null); setVariation(v); }
      };
      if (mv.lan === rm.best) { toVariation(); return true; }
      setRetry({ ...retry, status: 'checking', fen: ch.fen(), lastMove: { from, to }, tried: mv.san });
      const line2 = pb.lines.find((l) => l.uci === mv.lan);
      const judge = (score) => {
        const lossNow = moverWin(pb.score, rm.color) - moverWin(score, rm.color);
        if (lossNow < 2) toVariation();
        else setRetry((r) => (r && r.tried === mv.san ? { ...r, status: 'wrong', score } : r));
      };
      if (line2) judge(line2.score);
      else getLiveEngine().analyze(ch.fen(), { depth: 12, multipv: 1 }).then((r) => judge(r && r.lines[0] ? r.lines[0].score : 0));
      return true;
    }
    if (!variation && idx < N && review.moves[idx].uci === from + to + (promotion || '')) { go(idx + 1); return true; }
    if (!variation && idx < N && review.moves[idx].from === from && review.moves[idx].to === to) { go(idx + 1); return true; }
    const v = varStep(variation || startVar(idx), from, to, promotion);
    if (!v) return false;
    setVariation(v);
    setTab('review');
    return true;
  };

  if (status === 'error') {
    return html`<div class="card center"><p class="error">${err}</p><button class="btn" onClick=${() => navigate('#/')}>홈으로</button></div>`;
  }
  if (status !== 'ready') {
    const pct = Math.round((progress[0] / progress[1]) * 100);
    return html`
      <div class="card center analyzing">
        <div class="spinner" aria-hidden="true">♞</div>
        <h2>${status === 'loading' ? '불러오는 중…' : '엔진 분석 중…'}</h2>
        ${game && html`<p class="muted">${game.headers.White} vs ${game.headers.Black} · ${N}수 · 깊이 ${depth}</p>`}
        ${status === 'analyzing' && html`
          <div class="pbar"><div style=${`width:${pct}%`}></div></div>
          <p class="muted">${progress[0]} / ${progress[1]} 포지션 (${pct}%)</p>`}
        <button class="btn ghost" onClick=${() => navigate('#/')}>취소</button>
      </div>`;
  }

  const h = game.headers;
  const posScore = retry
    ? (retry.score ?? positions[retry.mi].score)
    : variation
      ? (liveHere ? liveHere.score : lastKnown(variation.scores))
      : positions[idx].score;

  // 화살표
  const varBest = variation ? bestAt(variation) : null;
  const arrows = [];
  if (!variation && !retry && m && m.best && m.best !== m.uci && BAD.concat(['good']).includes(m.cls)) arrows.push(uciToArrow(m.best, GREEN));
  if (retry && retry.showAnswer) arrows.push(uciToArrow(review.moves[retry.mi].best, GREEN));
  if (variation && varBest) arrows.push(uciToArrow(varBest, BLUE));
  if (showNext && !retry && !variation && positions[idx].lines[0]) arrows.push(uciToArrow(positions[idx].lines[0].uci, BLUE));
  let badge = !variation && !retry && m ? { square: m.to, cls: m.cls } : null;
  if (variation && variation.moves.length) {
    const k = variation.moves.length - 1;
    const c = varCls(variation, k);
    if (c) badge = { square: variation.moves[k].to, cls: c };
  }
  // 그래프에 이어 그릴 변화 줄 (평가가 아직 없는 칸은 앞의 값으로 채움)
  let graphExt = null;
  if (variation) {
    let prev = variation.scores[0];
    graphExt = { from: variation.baseIdx, pcts: variation.scores.map((x) => winPct((prev = x == null ? prev : x))) };
  }

  const topColor = flipped ? 'w' : 'b';
  const botColor = flipped ? 'b' : 'w';
  const clockAt = (color) => {
    if (!game.clocks) return null;
    for (let i = Math.min(idx, N) - 1; i >= 0; i--) if (game.moves[i].color === color) return game.clocks[i];
    return null;
  };
  const PlayerBar = ({ color }) => html`
    <div class="player">
      <span class=${'pc ' + color}></span>
      <b>${color === 'w' ? h.White || '백' : h.Black || '흑'}</b>
      <small>${color === 'w' ? h.WhiteElo || '' : h.BlackElo || ''}</small>
      <span class="grow"></span>
      ${!variation && !retry && clockAt(color) && html`<span class="clock">${clockAt(color)}</span>`}
    </div>`;

  const keyIdx = review.moves.map((x, i) => (KEY.includes(x.cls) ? i + 1 : -1)).filter((i) => i > 0);
  const prevKey = [...keyIdx].reverse().find((i) => i < idx);
  const nextKey = keyIdx.find((i) => i > idx);

  const coach = coachText(m);
  const saveNotes = async (nt, mn) => {
    if (!savedId) return;
    try { await db.updateNotes(savedId, nt, mn); setSaveMsg('메모 저장됨'); } catch (e) { setSaveMsg('메모 저장 실패: ' + e.message); }
  };

  const mc = myColorOf(h);
  const me = mc ? mc[0] : 'w';
  const startReview = () => { setTab('review'); if (idx === 0 && !variation) go(1); window.scrollTo(0, 0); };
  const toSummary = () => { setVariation(null); setRetry(null); setTab('summary'); window.scrollTo(0, 0); };
  const resume = () => { setVariation(null); setRetry(null); };
  const nextBig = () => { if (variation || retry) { resume(); return; } go(nextKey != null ? nextKey : idx + 1); };
  const exploring = !!(variation || retry);

  // 판 위 코치 말풍선 (높이 고정: 수를 넘겨도 판이 움직이지 않게)
  const coachBox = (icon, title, score, children) => html`
    <section class="coachbox">
      <div class="avatar" aria-hidden="true">♞</div>
      <div class="bubble">
        <div class="bscroll">
          <div class="bhead">${icon}<b>${title}</b><span class="grow"></span>${score != null && html`<${EvalChip} score=${score} />`}</div>
          ${children}
        </div>
      </div>
    </section>`;

  let coachEl;
  let actions = null;
  let chips = null;
  if (tab === 'summary') {
    const a = review.accuracy[me];
    const c = review.counts[me];
    const parts = [];
    if (a != null) parts.push(`정확도 ${a.toFixed(1)}${a >= 90 ? '! 아주 정확하게 뒀어요.' : a >= 80 ? '. 잘 뒀어요.' : a >= 70 ? '. 괜찮은 게임이었어요.' : '. 아쉬운 장면이 몇 번 있었어요.'}`);
    if (c.brilliant) parts.push(`브릴리언트 ${c.brilliant}번!`);
    const bad = [['blunder', '블런더'], ['mistake', '실수'], ['miss', '놓침']].filter(([k]) => c[k]).map(([k, l]) => `${l} ${c[k]}번`);
    parts.push(bad.length ? `${bad.join(', ')}이 있었어요. 함께 살펴봐요.` : '큰 실수 없이 잘 뒀어요!');
    coachEl = coachBox(null, '게임 리뷰', null, html`<p>${parts.join(' ')}</p>${review.openingName && html`<p class="muted">${review.openingName}</p>`}`);
  } else if (retry) {
    const rm = review.moves[retry.mi];
    coachEl = coachBox(null, `다시 시도 · ${rm.color === 'w' ? '백' : '흑'} 차례`, null, html`
        <p>${retry.status === 'try' ? `실전에서는 ${rm.san}를 뒀어요. 더 좋은 수를 판에 직접 두어보세요.` : retry.status === 'checking' ? `${retry.tried} 확인 중…` : `${retry.tried}는 아쉬워요 (${formatScore(retry.score)}). 다시 해보세요.`}</p>`);
    actions = html`
      ${retry.status === 'wrong' && html`<button class="btn" onClick=${() => setRetry({ mi: retry.mi, status: 'try' })}>↻ 다시</button>`}
      <button class="btn" onClick=${() => setRetry({ ...retry, showAnswer: true })}>${retry.showAnswer ? `정답: ${rm.bestSan}` : '💡 정답 보기'}</button>`;
  } else if (variation) {
    const k = variation.marks.length - 1;
    const last = variation.marks[k];
    const lastSan = variation.sans[k];
    const cls = k >= 0 ? varCls(variation, k) : null;
    const cur = variation.fens[variation.fens.length - 1];
    const nextSan = sanOf(cur, varBest);
    const over = live && live.over && live.fen === cur;
    const solved = variation.fromRetry && variation.marks.length === 1;
    let title = '직접 두어보기';
    let body = '판에서 수를 두거나 ▶로 추천 수를 따라가 보세요.';
    if (k >= 0) {
      title = cls ? `${lastSan}${cls === 'best' ? '는 최선의 수' : ` — ${CLASSES[cls].label}`}` : `${lastSan} — 평가 중…`;
      if (solved) title = '정답! ' + title;
      if (last && last.ok) body = '엔진이 추천하는 수예요.';
      else if (!cls) body = '';
      else if (last && last.bestSan) {
        body = ['inaccuracy', 'mistake', 'blunder'].includes(cls)
          ? `더 좋은 수가 있었어요. 추천 수는 ${last.bestSan}였어요.`
          : `나쁘지 않아요. 엔진 추천은 ${last.bestSan}였어요.`;
      } else body = '';
    }
    const sc = variation.scores[variation.scores.length - 1];
    coachEl = coachBox(cls && html`<${ClassIcon} cls=${cls} size=${22} />`, title, liveHere ? liveHere.score : sc, html`
        ${body && html`<p>${body}</p>`}
        <p class="next">${over ? '게임이 끝나는 포지션이에요.' : nextSan ? html`다음 추천 수: <b>${nextSan}</b> <span class="muted">(파란 화살표)</span>` : '다음 추천 수 계산 중…'}</p>`);
    actions = nextSan && !over && html`<button class="btn" onClick=${fwd}>최선 수 두기 ▶</button>`;
    chips = variation.sans.length > 0 && html`
      <div class="varchips">
        ${variation.sans.map((san, i) => {
          const f = variation.fens[i].split(' ');
          const no = f[1] === 'w' ? `${f[5]}.` : i === 0 ? `${f[5]}…` : '';
          const c = varCls(variation, i);
          return html`${no && html`<span class="vn">${no}</span>`}<span class=${'vc' + (i === k ? ' cur' : '')}>${c && html`<${ClassIcon} cls=${c} size=${14} />`}${san}</span>`;
        })}
      </div>`;
  } else {
    const title = m ? (m.cls === 'best' ? `${m.san}는 최선의 수` : coach.title) : coach.title;
    coachEl = coachBox(m && html`<${ClassIcon} cls=${m.cls} size=${22} />`, title, m ? m.scoreAfter : null, html`
        <p>${coach.body}</p>
        ${coach.evalTxt && html`<p class="muted small">${coach.evalTxt}</p>`}`);
    actions = html`
      ${m && m.best && m.best !== m.uci && !['book', 'forced'].includes(m.cls) && html`<button class="btn" onClick=${tryBestLine}>★ 최선</button>`}
      ${m && BAD.includes(m.cls) && html`<button class="btn" onClick=${() => setRetry({ mi: idx - 1, status: 'try' })}>↻ 다시 시도</button>`}
      <button class=${'btn' + (showNext ? ' on' : '')} onClick=${() => setShowNext(!showNext)}>${showNext ? '후속 수 숨기기' : '후속 수 보기'}</button>`;
  }

  const phaseCls = (a) => (a == null ? null : a >= 95 ? 'best' : a >= 85 ? 'excellent' : a >= 75 ? 'good' : a >= 65 ? 'inaccuracy' : a >= 50 ? 'mistake' : 'blunder');
  const nameOf = (c) => (c === 'w' ? h.White || '백' : h.Black || '흑');

  return html`
    <div class="review">
      ${coachEl}
      <section class="boardwrap">
        ${PlayerBar({ color: topColor })}
        <div class="boardrow">
          <${EvalBar} score=${posScore} flipped=${flipped} />
          <${Board} fen=${fen} flipped=${flipped} lastMove=${lastMove} arrows=${arrows.filter(Boolean)} badge=${badge} onMove=${onBoardMove} interactive=${!retry || retry.status === 'try'} />
        </div>
        ${PlayerBar({ color: botColor })}
      </section>

      ${tab === 'summary' && html`
        <section class="summary">
          <${EvalGraph} winPcts=${review.winPcts} moves=${review.moves} idx=${idx} onSelect=${(i) => { go(i); setTab('review'); }} />
          <div class="sumgrid">
            <span class="lab">플레이어</span>
            ${['w', 'b'].map((c, i) => html`
              ${i === 1 && html`<span></span>`}
              <span class="pav"><span class=${'face ' + c}>${nameOf(c).slice(0, 1).toUpperCase()}</span><small>${nameOf(c)}</small></span>`)}
            <span class="lab">정확도</span>
            <span class="accbox w">${review.accuracy.w != null ? review.accuracy.w.toFixed(1) : '-'}</span><span></span>
            <span class="accbox b">${review.accuracy.b != null ? review.accuracy.b.toFixed(1) : '-'}</span>
            <span class="sep"></span>
            ${CLASS_ORDER.map((k) => html`
              <span class="lab" style=${`color:${CLASSES[k].color}`}>${CLASSES[k].label}</span>
              <span class="val" style=${review.counts.w[k] ? `color:${CLASSES[k].color}` : ''}>${review.counts.w[k]}</span>
              <span class="ic"><${ClassIcon} cls=${k} size=${20} /></span>
              <span class="val" style=${review.counts.b[k] ? `color:${CLASSES[k].color}` : ''}>${review.counts.b[k]}</span>`)}
            <span class="sep"></span>
            <span class="lab">게임 레이팅</span>
            <span class="accbox w sm">${review.rating.w ?? '-'}</span><span></span>
            <span class="accbox b sm">${review.rating.b ?? '-'}</span>
            <span class="sep"></span>
            ${['opening', 'middlegame', 'endgame'].map((ph) => html`
              <span class="lab">${PHASE_KO[ph]}</span>
              ${['w', 'b'].map((c, i) => html`
                ${i === 1 && html`<span></span>`}
                <span class="ic" title=${review.phases[c][ph] != null ? `정확도 ${Math.round(review.phases[c][ph])}` : ''}>${phaseCls(review.phases[c][ph]) ? html`<${ClassIcon} cls=${phaseCls(review.phases[c][ph])} size=${24} />` : html`<span class="muted">-</span>`}</span>`)}`)}
          </div>
          <p class="muted small">추정 레이팅·단계 평가는 이 앱의 참고용 계산이에요 · 분석 깊이 ${depth}${tookSec != null ? ` · ${tookSec}초 걸림` : ''}</p>
          ${savedId && html`
            <label class="small muted" for="gnote">이 게임 메모</label>
            <textarea id="gnote" class="inp notes" value=${notes} placeholder="이 게임에서 배운 점을 적어두세요" onInput=${(e) => setNotes(e.target.value)} onBlur=${() => saveNotes(notes, moveNotes)}></textarea>`}
          ${saveMsg && html`<p class="muted small">${saveMsg}</p>`}
        </section>
        <nav class="toolbar">
          <button class="nextbtn wide" onClick=${startReview}>복기 시작</button>
        </nav>`}

      ${tab === 'review' && html`
        <div class="actions">${actions}</div>
        ${chips}
        ${exploring && html`
          <section class="reviewpane">
            <${EvalGraph} winPcts=${review.winPcts} moves=${review.moves} idx=${idx} onSelect=${go} height=${56} ext=${graphExt} />
            ${variation && html`<div class="graph-legend"><i></i>파란 선: 내가 두어본 수순의 유불리 · 흐린 부분은 실제 게임</div>`}
          </section>`}
        <${MoveStrip} moves=${review.moves} idx=${exploring ? -1 : idx} onSelect=${go} />
        <section class="reviewpane">
          ${!exploring && html`<${EvalGraph} winPcts=${review.winPcts} moves=${review.moves} idx=${idx} onSelect=${go} height=${56} />`}
          <details class="engine" open=${engineOpen} onToggle=${(e) => { setEngineOpen(e.target.open); LS.set('engineOpen', e.target.open); }}>
            <summary>엔진 수순 보기${live && live.fen === fen ? ` · 깊이 ${live.depth}${live.done ? '' : '…'}` : ''}</summary>
            ${live && live.fen === fen && live.lines.map((l) => html`
              <div class="eline"><span class="evbadge">${formatScore(l.score)}</span> ${numberLine(fen, pvToSan(fen, l.pv, 8))}</div>`)}
            ${live && live.over && html`<div class="eline muted">게임 종료</div>`}
          </details>
          ${savedId && m && !exploring && html`
            <textarea class="inp mnote" placeholder="이 수에 대한 메모" value=${moveNotes[idx] || ''}
              onInput=${(e) => setMoveNotes({ ...moveNotes, [idx]: e.target.value })}
              onBlur=${() => saveNotes(notes, moveNotes)}></textarea>`}
        </section>
        <nav class="toolbar" aria-label="수 이동">
          <button class="tb" title="요약" onClick=${toSummary}><span>📊</span><small>요약</small></button>
          <button class="tb" title="판 뒤집기" onClick=${() => setFlipped(!flipped)}><span>⇅</span><small>뒤집기</small></button>
          <button class="big" title="이전" onClick=${back}>◀</button>
          <button class="big" title=${variation ? '최선 수 두기' : '다음 수'} disabled=${retry ? true : variation ? !varBest : idx >= N} onClick=${fwd}>▶</button>
          <button class="nextbtn" disabled=${!exploring && idx >= N} onClick=${nextBig}>${exploring ? '재개' : '다음'}</button>
        </nav>`}
    </div>`;
}

// 평가 점수 칸: 백이 유리하면 흰 칸, 흑이 유리하면 검은 칸
function EvalChip({ score }) {
  const white = score >= 0;
  return html`<span class=${'evchip ' + (white ? 'w' : 'b')}>${formatScore(score).replace(/^\+/, '')}</span>`;
}
