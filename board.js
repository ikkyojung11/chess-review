// 체스판 컴포넌트: 드래그/클릭 이동, 화살표, 분류 배지
import { html, useState, useRef, useMemo } from './lib.js';
import { Chess } from 'chess.js';
import { CLASSES } from './classify.js';

const FILES = 'abcdefgh';

function parseBoard(fen) {
  const map = {};
  const rows = fen.split(' ')[0].split('/');
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) { f += +ch; continue; }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      map[FILES[f] + (8 - r)] = color + ch.toUpperCase();
      f++;
    }
  });
  return map;
}

function sqToXY(sq, flipped) {
  const f = FILES.indexOf(sq[0]);
  const r = +sq[1];
  return flipped ? { x: 7 - f, y: r - 1 } : { x: f, y: 8 - r };
}

export const pieceSrc = (p) => `${(window.APP_CONFIG && window.APP_CONFIG.pieceBase) || 'https://cdn.jsdelivr.net/gh/lichess-org/lila@master/public/piece/cburnett/'}${p}.svg`;

export function Board({ fen, flipped = false, lastMove, arrows = [], badge, onMove, interactive = true }) {
  const ref = useRef();
  const [sel, setSel] = useState(null);
  const [drag, setDrag] = useState(null);
  const board = useMemo(() => parseBoard(fen), [fen]);
  const chess = useMemo(() => { try { return new Chess(fen); } catch { return null; } }, [fen]);
  const turn = fen.split(' ')[1];
  const legal = useMemo(() => (sel && chess ? chess.moves({ square: sel, verbose: true }).map((m) => m.to) : []), [sel, chess]);
  const checkSq = useMemo(() => {
    if (!chess || !chess.inCheck()) return null;
    return Object.keys(board).find((s) => board[s] === turn + 'K');
  }, [chess, board, turn]);

  const squareAt = (cx, cy) => {
    const rect = ref.current.getBoundingClientRect();
    const x = Math.floor(((cx - rect.left) / rect.width) * 8);
    const y = Math.floor(((cy - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    return flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
  };

  const tryMove = (from, to) => {
    setSel(null);
    const p = board[from];
    if (!p || !onMove) return;
    const promo = p[1] === 'P' && (to[1] === '8' || to[1] === '1') ? 'q' : undefined;
    onMove(from, to, promo);
  };

  const onDown = (e) => {
    if (!interactive) return;
    const sq = squareAt(e.clientX, e.clientY);
    if (!sq) return;
    if (sel && sel !== sq && legal.includes(sq)) { tryMove(sel, sq); return; }
    const p = board[sq];
    if (p && p[0] === turn) {
      setSel(sq);
      const rect = ref.current.getBoundingClientRect();
      setDrag({ from: sq, piece: p, x: e.clientX - rect.left, y: e.clientY - rect.top, moved: false });
      try { ref.current.setPointerCapture(e.pointerId); } catch { /* 무시 */ }
    } else setSel(null);
  };
  const onMoveEv = (e) => {
    if (!drag) return;
    const rect = ref.current.getBoundingClientRect();
    setDrag({ ...drag, x: e.clientX - rect.left, y: e.clientY - rect.top, moved: true });
  };
  const onUp = (e) => {
    if (!drag) return;
    const sq = squareAt(e.clientX, e.clientY);
    const d = drag;
    setDrag(null);
    if (sq && sq !== d.from && d.moved) tryMove(d.from, sq);
  };

  const squares = [];
  for (let y = 0; y < 8; y++) {
    for (let x = 0; x < 8; x++) {
      const sq = flipped ? FILES[7 - x] + (y + 1) : FILES[x] + (8 - y);
      const light = (x + y) % 2 === 0;
      const p = board[sq];
      const hl = lastMove && (lastMove.from === sq || lastMove.to === sq);
      const hidden = drag && drag.moved && drag.from === sq;
      squares.push(html`
        <div class=${'sq ' + (light ? 'light' : 'dark') + (hl ? ' hl' : '') + (sel === sq ? ' sel' : '') + (checkSq === sq ? ' check' : '')} key=${sq}>
          ${x === 0 && html`<span class="coord rank">${sq[1]}</span>`}
          ${y === 7 && html`<span class="coord file">${sq[0]}</span>`}
          ${p && !hidden && html`<img class="piece" src=${pieceSrc(p)} alt=${p} draggable="false" />`}
          ${legal.includes(sq) && html`<span class=${p ? 'ring' : 'dot'}></span>`}
        </div>`);
    }
  }

  let badgeEl = null;
  if (badge && CLASSES[badge.cls]) {
    const { x, y } = sqToXY(badge.square, flipped);
    const c = CLASSES[badge.cls];
    badgeEl = html`<div class="badge" style=${`left:${(x + 1) * 12.5}%;top:${y * 12.5}%;background:${c.color}`} title=${c.label}>${c.short}</div>`;
  }

  return html`
    <div class="board" ref=${ref} onPointerDown=${onDown} onPointerMove=${onMoveEv} onPointerUp=${onUp} onPointerCancel=${() => setDrag(null)}>
      ${squares}
      <svg class="arrows" viewBox="0 0 800 800">
        <defs>
          ${arrows.map((a, i) => html`<marker id=${'ah' + i} markerWidth="4" markerHeight="4" refX="2" refY="2" orient="auto"><path d="M0,0 L4,2 L0,4 z" fill=${a.color} /></marker>`)}
        </defs>
        ${arrows.map((a, i) => {
          const s = sqToXY(a.from, flipped), t = sqToXY(a.to, flipped);
          const x1 = s.x * 100 + 50, y1 = s.y * 100 + 50, x2 = t.x * 100 + 50, y2 = t.y * 100 + 50;
          const len = Math.hypot(x2 - x1, y2 - y1) || 1;
          const ex = x2 - ((x2 - x1) / len) * 30, ey = y2 - ((y2 - y1) / len) * 30;
          return html`<line x1=${x1} y1=${y1} x2=${ex} y2=${ey} stroke=${a.color} stroke-width=${a.width || 16} stroke-linecap="round" opacity=${a.opacity || 0.85} marker-end=${`url(#ah${i})`} />`;
        })}
      </svg>
      ${badgeEl}
      ${drag && drag.moved && html`<img class="piece ghost" src=${pieceSrc(drag.piece)} style=${`left:${drag.x}px;top:${drag.y}px`} />`}
    </div>`;
}

export const uciToArrow = (uci, color) => (uci ? { from: uci.slice(0, 2), to: uci.slice(2, 4), color } : null);
