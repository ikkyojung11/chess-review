// 평가 막대, 평가 그래프, 수 목록, 분류 아이콘
import { html, useRef, useEffect } from './lib.js';
import { CLASSES, winPct, formatScore, isMate } from './classify.js';

export function ClassIcon({ cls, size = 18 }) {
  const c = CLASSES[cls];
  if (!c) return null;
  return html`<span class="cicon" style=${`background:${c.color};width:${size}px;height:${size}px;font-size:${Math.round(size * 0.55)}px`} title=${c.label}>${c.short}</span>`;
}

export function EvalBar({ score, flipped }) {
  const s = score == null ? 0 : score;
  const w = winPct(s);
  const whiteH = Math.max(3, Math.min(97, w));
  const txt = isMate(s) ? formatScore(s).replace('-', '') : Math.abs(s / 100).toFixed(1);
  const whiteWinning = s >= 0;
  return html`
    <div class=${'evalbar' + (flipped ? ' flipped' : '')}>
      <div class="white" style=${`height:${whiteH}%`}></div>
      <span class=${'evtxt ' + (whiteWinning ? 'on-white' : 'on-black')}>${txt}</span>
    </div>`;
}

// 유불리 그래프. ext가 있으면 그 지점부터 내가 두어본 변화를 파란 선으로 이어서 그림
export function EvalGraph({ winPcts, moves, idx, onSelect, height = 90, ext }) {
  const ref = useRef();
  const n0 = winPcts.length - 1;
  if (n0 < 1) return null;
  const line = ext ? [...winPcts.slice(0, ext.from + 1), ...ext.pcts.slice(1)] : winPcts;
  const n = Math.max(n0, line.length - 1);
  const X = (i) => (i / n) * 1000;
  const Y = (w) => 100 - w;
  const area = (pts) => {
    let d = `M0,100 L0,${Y(pts[0])}`;
    pts.forEach((w, i) => { d += ` L${X(i)},${Y(w)}`; });
    return d + ` L${X(pts.length - 1)},100 Z`;
  };
  const pick = (e) => {
    const r = ref.current.getBoundingClientRect();
    const i = Math.round(((e.clientX - r.left) / r.width) * n);
    onSelect(Math.max(0, Math.min(n0, i)));
  };
  const marks = ['brilliant', 'great', 'blunder', 'mistake', 'miss', 'inaccuracy'];
  const curX = ext ? X(line.length - 1) : X(idx);
  const varPts = ext ? line.slice(ext.from).map((w, k) => `${X(ext.from + k)},${Y(w)}`).join(' ') : '';
  return html`
    <div class=${'graph' + (ext ? ' has-var' : '')} ref=${ref} onClick=${pick} style=${`height:${height}px`}>
      <svg viewBox="0 0 1000 100" preserveAspectRatio="none">
        <rect x="0" y="0" width="1000" height="100" class="g-black" />
        <path d=${area(winPcts)} class=${ext ? 'g-white g-faded' : 'g-white'} />
        ${ext && html`<path d=${area(line)} class="g-white" />`}
        <line x1="0" y1="50" x2="1000" y2="50" class="g-mid" />
        ${ext && html`<polyline points=${varPts} class="g-var" />`}
        <line x1=${curX} y1="0" x2=${curX} y2="100" class=${ext ? 'g-cur var' : 'g-cur'} />
      </svg>
      ${!ext && moves.map((m, i) => marks.includes(m.cls) && html`
        <span class="g-dot" style=${`left:${(X(i + 1) / 10)}%;top:${Y(winPcts[i + 1])}%;background:${CLASSES[m.cls].color}`}></span>`)}
    </div>`;
}

export function MoveList({ moves, idx, onSelect, showIcons = true }) {
  const ref = useRef();
  useEffect(() => {
    const el = ref.current && ref.current.querySelector('.mv.cur');
    if (el) el.scrollIntoView({ block: 'nearest' });
  }, [idx]);
  const rows = [];
  const startBlack = moves[0] && moves[0].color === 'b';
  const list = startBlack ? [null, ...moves] : moves;
  for (let i = 0; i < list.length; i += 2) {
    const num = Math.floor(i / 2) + 1;
    const cell = (m, k) => {
      if (m === undefined) return null;
      if (!m) return html`<span class="mv empty">…</span>`;
      const mi = startBlack ? k - 1 : k;
      const notable = showIcons && m.cls && !['best', 'excellent', 'good', 'book', 'forced'].includes(m.cls);
      return html`
        <span class=${'mv' + (idx === mi + 1 ? ' cur' : '')} onClick=${() => onSelect(mi + 1)}>
          ${showIcons && m.cls && html`<${ClassIcon} cls=${m.cls} size=${15} />`}
          <b style=${notable ? `color:${CLASSES[m.cls].color}` : ''}>${m.san}</b>
          ${m.clock && html`<small class="clk">${m.clock}</small>`}
        </span>`;
    };
    rows.push(html`<div class="mrow"><span class="mnum">${num}.</span>${cell(list[i], i)}${cell(list[i + 1], i + 1)}</div>`);
  }
  return html`<div class="movelist" ref=${ref}>${rows}</div>`;
}

// 모바일용 가로 수 목록: 현재 수가 가운데 오도록 자동 스크롤
export function MoveStrip({ moves, idx, onSelect }) {
  const ref = useRef();
  useEffect(() => {
    const box = ref.current;
    const el = box && box.querySelector('.ms.cur');
    if (!el) return;
    box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2, behavior: 'smooth' });
  }, [idx]);
  return html`
    <div class="movestrip" ref=${ref}>
      <button class=${'ms start' + (idx === 0 ? ' cur' : '')} onClick=${() => onSelect(0)}>시작</button>
      ${moves.map((m, i) => {
        const no = m.fenBefore.split(' ')[5];
        const num = m.color === 'w' ? `${no}.` : i === 0 ? `${no}…` : '';
        const notable = m.cls && !['best', 'excellent', 'good', 'book', 'forced'].includes(m.cls);
        return html`
          ${num && html`<span class="ms-num">${num}</span>`}
          <button class=${'ms' + (idx === i + 1 ? ' cur' : '')} onClick=${() => onSelect(i + 1)}>
            ${m.cls && html`<${ClassIcon} cls=${m.cls} size=${14} />`}
            <span style=${notable ? `color:${CLASSES[m.cls].color}` : ''}>${m.san}</span>
          </button>`;
      })}
    </div>`;
}
