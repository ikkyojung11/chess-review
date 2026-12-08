// 게임 파싱 → 엔진 분석 → 복기 데이터 생성
import { Chess } from 'chess.js';
import { MATE, CLASSES, CLASS_ORDER, moverWin, winPct, moveAccuracy, gameAccuracy, classify, estimateRating, formatScore, isMate } from './classify.js';
import { matchOpening } from './openings.js';

const VAL = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function parseGame(pgn) {
  const c = new Chess();
  try {
    c.loadPgn(pgn.trim());
  } catch (e) {
    throw new Error('PGN을 읽을 수 없어요: ' + e.message);
  }
  const headers = (c.getHeaders ? c.getHeaders() : c.header()) || {};
  const verbose = c.history({ verbose: true });
  const startFen = verbose.length ? verbose[0].before : headers.FEN || new Chess().fen();
  const moves = verbose.map((m) => ({
    san: m.san,
    uci: m.lan,
    from: m.from,
    to: m.to,
    color: m.color,
    piece: m.piece,
    captured: m.captured || null,
    promotion: m.promotion || null,
    fenBefore: m.before,
    fenAfter: m.after,
  }));
  const fens = [startFen, ...moves.map((m) => m.fenAfter)];
  // 시계 기록 ([%clk h:mm:ss])
  const clkMatches = [...pgn.matchAll(/\[%clk\s+([\d:.]+)\]/g)].map((m) => m[1]);
  const clocks = clkMatches.length === moves.length ? clkMatches.map(fmtClock) : null;
  return { pgn: pgn.trim(), headers, moves, fens, clocks };
}

function fmtClock(s) {
  const parts = s.split(':').map(Number);
  let sec = parts.reduce((a, b) => a * 60 + b, 0);
  const h = Math.floor(sec / 3600);
  sec -= h * 3600;
  const m = Math.floor(sec / 60);
  const r = sec - m * 60;
  const rs = r < 10 ? '0' + (r % 1 ? r.toFixed(1) : r) : r % 1 ? r.toFixed(1) : String(r);
  return h ? `${h}:${String(m).padStart(2, '0')}:${rs}` : `${m}:${rs}`;
}

export function gameKey(game) {
  const link = game.headers.Link || game.headers.Site;
  if (link && /^https?:\/\//.test(link)) return link;
  let h = 0;
  for (const ch of game.pgn) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return 'pgn:' + (h >>> 0).toString(36) + ':' + game.moves.length;
}

// 모든 포지션을 엔진 여러 개로 나눠서 동시에 분석
export async function analyzePositions(game, pool, { depth = 14, onProgress, isCancelled } = {}) {
  const engines = await pool.init();
  pool.newGame();
  const total = game.fens.length;
  const positions = new Array(total);
  let next = 0;
  let done = 0;
  const run = async (engine) => {
    for (;;) {
      if (isCancelled && isCancelled()) throw new Error('cancelled');
      const i = next++;
      if (i >= total) return;
      const fen = game.fens[i];
      const ch = new Chess(fen);
      if (ch.isGameOver()) {
        const score = ch.isCheckmate() ? (ch.turn() === 'w' ? -MATE : MATE) : 0;
        positions[i] = { score, lines: [], depth: 0 };
      } else {
        const r = await engine.analyze(fen, { depth, multipv: 2 });
        const lines = r.lines.map((l) => ({ uci: l.uci, score: l.score, pv: l.pv.slice(0, 12) }));
        positions[i] = { score: lines[0] ? lines[0].score : 0, lines, depth: r.depth };
      }
      done++;
      onProgress && onProgress(done, total);
    }
  };
  try {
    await Promise.all(engines.map(run));
  } catch (e) {
    pool.stop();
    throw e;
  }
  return positions;
}

function material(fen, color) {
  const board = fen.split(' ')[0];
  let s = 0;
  for (const ch of board) {
    const l = ch.toLowerCase();
    if (!VAL[l]) continue;
    s += (ch === l ? -1 : 1) * VAL[l] * (color === 'w' ? 1 : -1);
  }
  return s;
}

function nonPawnMaterial(fen) {
  let s = 0;
  for (const ch of fen.split(' ')[0]) {
    const l = ch.toLowerCase();
    if ('nbrq'.includes(l)) s += VAL[l];
  }
  return s;
}

function applyUci(ch, uci) {
  try {
    return ch.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] || undefined });
  } catch {
    return null;
  }
}

export function pvToSan(fen, pv, max = 8) {
  const ch = new Chess(fen);
  const out = [];
  for (const u of (pv || []).slice(0, max)) {
    const m = applyUci(ch, u);
    if (!m) break;
    out.push(m.san);
  }
  return out;
}

// 기물 희생 여부: 수를 둔 뒤 엔진 최선 수순에서 2점 이상 손해가 즉시 회복되지 않음
function detectSacrifice(move, after) {
  const line = after.lines[0];
  if (!line || !line.pv || line.pv.length < 3) return false;
  const m0 = material(move.fenBefore, move.color);
  const ch = new Chess(move.fenAfter);
  const rec = [];
  for (let k = 0; k < Math.min(line.pv.length, 6); k++) {
    if (!applyUci(ch, line.pv[k])) break;
    if (k % 2 === 0) rec.push(material(ch.fen(), move.color));
  }
  return rec.length >= 2 && rec[0] <= m0 - 2 && rec[1] <= m0 - 2;
}

function legalCount(fen) {
  return new Chess(fen).moves().length;
}

// 저장된 포지션 평가로부터 분류/정확도/요약 계산
export async function buildReview(game, positions) {
  const opening = await matchOpening(game.moves.map((m) => m.san));
  const bookPly = opening.bookPly;
  const n = game.moves.length;
  const winPcts = positions.map((p) => winPct(p.score));
  const moves = [];
  const losses = [];
  for (let i = 0; i < n; i++) {
    const mv = game.moves[i];
    const pb = positions[i];
    const pa = positions[i + 1];
    const color = mv.color;
    const wBefore = moverWin(pb.score, color);
    const wAfter = moverWin(pa.score, color);
    const loss = Math.max(0, wBefore - wAfter);
    losses.push(loss);
    const best = pb.lines[0] ? pb.lines[0].uci : null;
    const second = pb.lines[1] || null;
    const wSecond = second ? moverWin(second.score, color) : null;
    const isSac = detectSacrifice(mv, pa);
    const cls = classify({
      played: mv.uci,
      best: best || mv.uci,
      loss,
      wBefore,
      wAfter,
      wSecond,
      isBook: i < bookPly,
      isForced: legalCount(mv.fenBefore) === 1,
      isSac,
      isRecapture: i > 0 && !!mv.captured && !!game.moves[i - 1].captured && game.moves[i - 1].to === mv.to,
      prevOppLoss: i > 0 ? losses[i - 1] : 0,
      wBeforePrev: i > 0 ? moverWin(positions[i - 1].score, color) : null,
    });
    const bestSan = best ? pvToSan(mv.fenBefore, [best], 1)[0] : null;
    moves.push({
      ...mv,
      cls,
      loss,
      acc: moveAccuracy(loss),
      wBefore,
      wAfter,
      best,
      bestSan,
      bestLine: pb.lines[0] ? pvToSan(mv.fenBefore, pb.lines[0].pv, 8) : [],
      replyLine: pa.lines[0] ? pvToSan(mv.fenAfter, pa.lines[0].pv, 6) : [],
      scoreBefore: pb.score,
      scoreAfter: pa.score,
      clock: game.clocks ? game.clocks[i] : null,
      phase: phaseOf(i, mv.fenBefore, bookPly),
    });
  }
  const firstColor = game.moves[0] ? game.moves[0].color : 'w';
  const accuracy = gameAccuracy(winPcts, firstColor);
  const counts = { w: {}, b: {} };
  for (const c of ['w', 'b']) for (const k of Object.keys(CLASSES)) counts[c][k] = 0;
  for (const m of moves) counts[m.color][m.cls]++;
  const phases = { w: {}, b: {} };
  for (const c of ['w', 'b']) {
    for (const ph of ['opening', 'middlegame', 'endgame']) {
      const xs = moves.filter((m) => m.color === c && m.phase === ph);
      phases[c][ph] = xs.length ? xs.reduce((a, m) => a + m.acc, 0) / xs.length : null;
    }
  }
  const rating = { w: estimateRating(accuracy.w), b: estimateRating(accuracy.b) };
  const openingName = openingFromHeaders(game.headers) || opening.name;
  return { moves, winPcts, accuracy, counts, phases, rating, bookPly, openingName, eco: game.headers.ECO || opening.eco };
}

function phaseOf(ply, fen, bookPly) {
  if (nonPawnMaterial(fen) <= 26) return 'endgame';
  if (ply < Math.max(bookPly, 20)) return 'opening';
  return 'middlegame';
}

function openingFromHeaders(h) {
  const url = h.ECOUrl || '';
  const m = url.match(/openings\/([^?#]+)/);
  if (!m) return null;
  return decodeURIComponent(m[1]).replace(/-/g, ' ').replace(/\.\.\./g, '…');
}

// 코치 설명 (규칙 기반)
export function coachText(m) {
  if (!m) return { title: '시작 포지션', body: '→ 키나 아래 버튼으로 한 수씩 넘겨보세요.' };
  const c = CLASSES[m.cls];
  const who = m.color === 'w' ? '백' : '흑';
  const title = `${m.san} — ${c.label}`;
  const lines = [];
  const bestTxt = m.bestSan && m.bestSan !== m.san ? `최선은 ${m.bestSan}였어요.` : '';
  const mateFor = (s, color) => isMate(s) && (color === 'w' ? s > 0 : s < 0);
  switch (m.cls) {
    case 'book': lines.push('오프닝 이론에 있는 수예요.'); break;
    case 'forced': lines.push('둘 수 있는 수가 이것 하나뿐이었어요.'); break;
    case 'brilliant': lines.push('기물을 희생하는 강력한 수! 내준 기물 이상의 이득을 얻어요.'); break;
    case 'great': lines.push('이 포지션에서 유일하게 좋은 수를 찾아냈어요.'); break;
    case 'best': lines.push('엔진이 추천하는 최선의 수예요.'); break;
    case 'excellent': lines.push('최선에 거의 가까운 우수한 수예요. ' + bestTxt); break;
    case 'good': lines.push('나쁘지 않은 수지만 더 좋은 수가 있었어요. ' + bestTxt); break;
    case 'inaccuracy': lines.push('조금 부정확했어요. ' + bestTxt); break;
    case 'mistake': lines.push('실수예요. 형세가 눈에 띄게 나빠졌어요. ' + bestTxt); break;
    case 'blunder': lines.push('큰 실수(블런더)! ' + bestTxt); break;
    case 'miss': lines.push('상대의 실수를 응징할 기회를 놓쳤어요. ' + bestTxt); break;
  }
  if (['inaccuracy', 'mistake', 'blunder', 'miss', 'good'].includes(m.cls)) {
    if (mateFor(m.scoreBefore, m.color) && !mateFor(m.scoreAfter, m.color)) lines.push('메이트로 끝낼 수 있는 수순이 있었어요.');
    const opp = m.color === 'w' ? 'b' : 'w';
    if (mateFor(m.scoreAfter, opp) && !mateFor(m.scoreBefore, opp)) {
      lines.push(`이 수 이후 상대에게 ${MATE - Math.abs(m.scoreAfter)}수 메이트를 허용해요.`);
    } else if (m.replyLine[0]) {
      const r = m.replyLine[0];
      const cap = r.includes('x');
      lines.push(cap ? `상대는 ${r}로 기물을 잡을 수 있어요.` : `상대의 최선 응수는 ${r}예요.`);
    }
    if (m.bestLine.length > 1) lines.push('추천 수순: ' + m.bestLine.slice(0, 5).join(' '));
  }
  const evalTxt = `평가 ${formatScore(m.scoreBefore)} → ${formatScore(m.scoreAfter)} (${who} 승률 ${Math.round(m.wBefore)}% → ${Math.round(m.wAfter)}%)`;
  return { title, body: lines.filter(Boolean).join(' '), evalTxt };
}

export { CLASSES, CLASS_ORDER };
