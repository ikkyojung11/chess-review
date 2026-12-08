// 순수 계산 로직 (외부 의존성 없음): 승률, 수 분류, 정확도, 레이팅 추정
export const MATE = 100000;

export const CLASSES = {
  brilliant:  { label: '브릴리언트', short: '!!', color: '#26c2a3' },
  great:      { label: '훌륭한 수',  short: '!',  color: '#749bbf' },
  best:       { label: '최선',       short: '★',  color: '#81b64c' },
  excellent:  { label: '우수',       short: '👍', color: '#81b64c' },
  good:       { label: '좋음',       short: '✓',  color: '#95b776' },
  book:       { label: '이론',       short: '📖', color: '#a88865' },
  forced:     { label: '강제',       short: '→',  color: '#97af8b' },
  inaccuracy: { label: '부정확',     short: '?!', color: '#f7c631' },
  mistake:    { label: '실수',       short: '?',  color: '#ffa459' },
  miss:       { label: '놓침',       short: '✕',  color: '#ff7769' },
  blunder:    { label: '블런더',     short: '??', color: '#fa412d' },
};
export const CLASS_ORDER = ['brilliant', 'great', 'best', 'excellent', 'good', 'book', 'inaccuracy', 'mistake', 'miss', 'blunder'];

// UCI 점수(둘 차례 기준) → 백 기준 정수 점수. 메이트는 ±(MATE - n)
export function toWhiteScore(type, value, turn) {
  let s;
  if (type === 'mate') {
    if (value > 0) s = MATE - value;
    else if (value < 0) s = -MATE - value;
    else s = -MATE;
  } else s = value;
  return turn === 'w' ? s : -s;
}

export const isMate = (s) => Math.abs(s) > MATE - 1000;

export function formatScore(s) {
  if (s == null) return '';
  if (isMate(s)) {
    const n = MATE - Math.abs(s);
    if (n === 0) return s > 0 ? '1-0' : '0-1';
    return (s > 0 ? 'M' : '-M') + n;
  }
  const v = s / 100;
  return (v > 0 ? '+' : '') + v.toFixed(2);
}

export function winPct(s) {
  if (isMate(s)) return s > 0 ? 100 : 0;
  const cp = Math.max(-1000, Math.min(1000, s));
  return 50 + 50 * (2 / (1 + Math.exp(-0.00368208 * cp)) - 1);
}

export const moverWin = (s, color) => (color === 'w' ? winPct(s) : 100 - winPct(s));

export function moveAccuracy(loss) {
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * Math.max(0, loss)) - 3.166924740191411 + 1;
  return Math.max(0, Math.min(100, raw));
}

function stdDev(xs) {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return Math.sqrt(xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length);
}

// lichess 방식 정확도: 변동성 가중 평균 + 조화 평균의 평균
// winPcts: 포지션별 백 기준 승률 (길이 = 수 + 1), firstColor: 첫 수를 둔 쪽
export function gameAccuracy(winPcts, firstColor = 'w') {
  const n = winPcts.length;
  if (n < 2) return { w: null, b: null };
  const ws = Math.max(2, Math.min(8, Math.round(n / 10)));
  const first = winPcts.slice(0, ws);
  const windows = [];
  for (let i = 0; i < Math.min(ws, n) - 2; i++) windows.push(first);
  for (let i = 0; i + ws <= n; i++) windows.push(winPcts.slice(i, i + ws));
  if (windows.length < n - 1) while (windows.length < n - 1) windows.push(first);
  const weights = windows.map((w) => Math.max(0.5, Math.min(12, stdDev(w))));
  const per = { w: [], b: [] };
  for (let i = 0; i < n - 1; i++) {
    const color = (i % 2 === 0) === (firstColor === 'w') ? 'w' : 'b';
    const before = color === 'w' ? winPcts[i] : 100 - winPcts[i];
    const after = color === 'w' ? winPcts[i + 1] : 100 - winPcts[i + 1];
    per[color].push({ acc: moveAccuracy(before - after), weight: weights[i] });
  }
  const res = {};
  for (const c of ['w', 'b']) {
    const xs = per[c];
    if (!xs.length) { res[c] = null; continue; }
    const wsum = xs.reduce((a, x) => a + x.weight, 0);
    const weighted = xs.reduce((a, x) => a + x.acc * x.weight, 0) / wsum;
    const harmonic = xs.length / xs.reduce((a, x) => a + 1 / Math.max(x.acc, 1), 0);
    res[c] = (weighted + harmonic) / 2;
  }
  return res;
}

// 수 분류 (chess.com 기대점수 모델과 유사한 임계값, 단위: 승률 %p)
export function classify(c) {
  if (c.isBook) return 'book';
  if (c.isForced) return 'forced';
  const isBest = c.played === c.best;
  let cls;
  if (isBest) cls = 'best';
  else if (c.loss < 2) cls = 'excellent';
  else if (c.loss < 5) cls = 'good';
  else if (c.loss < 10) cls = 'inaccuracy';
  else if (c.loss < 20) cls = 'mistake';
  else cls = 'blunder';

  if ((isBest || c.loss < 2) && c.isSac && c.wAfter >= 50) {
    const alreadyCrushing = c.wBefore > 97 && c.wSecond != null && c.wSecond > 97;
    if (!alreadyCrushing) return 'brilliant';
  }
  if (isBest && !c.isRecapture && c.wSecond != null && c.wBefore - c.wSecond >= 15 && c.wAfter >= 30) return 'great';
  if ((cls === 'mistake' || cls === 'blunder') && c.prevOppLoss >= 10 && c.wBeforePrev != null && c.wAfter >= c.wBeforePrev - 5) {
    return 'miss';
  }
  return cls;
}

// 정확도 → 게임 레이팅 추정 (참고용 근사치)
const RATING_CURVE = [[0, 200], [40, 400], [50, 600], [60, 900], [70, 1200], [80, 1600], [85, 1850], [90, 2150], [94, 2450], [97, 2750], [100, 3100]];
export function estimateRating(acc) {
  if (acc == null) return null;
  for (let i = 1; i < RATING_CURVE.length; i++) {
    const [a1, r1] = RATING_CURVE[i - 1], [a2, r2] = RATING_CURVE[i];
    if (acc <= a2) return Math.round((r1 + ((acc - a1) / (a2 - a1)) * (r2 - r1)) / 50) * 50;
  }
  return 3100;
}
