// 내 기록: 저장된 복기 목록 + 약점 통계 (모바일 배치)
import { html, useState, useEffect, navigate } from './lib.js';
import * as db from './db.js';
import { CLASSES, ClassIconRow } from './history-helpers.js';
import { MY_USERNAME } from './chesscom.js';

export function History() {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!db.dbEnabled) return;
    db.listReviews().then(setRows).catch((e) => setErr(e.message));
  }, []);

  if (!db.dbEnabled) return html`<div class="card center"><p>저장소가 설정되지 않았어요.</p></div>`;
  if (err) return html`<div class="card center"><p class="error">${err}</p><button class="btn" onClick=${() => location.reload()}>다시 시도</button></div>`;
  if (!rows) return html`<div class="games">${[0, 1, 2].map(() => html`<div class="game skeleton"></div>`)}</div>`;
  if (!rows.length) return html`<div class="card center"><p>아직 저장된 복기가 없어요. 게임 탭에서 게임을 골라 복기해보세요.</p><button class="btn primary" onClick=${() => navigate('#/')}>게임 고르기</button></div>`;

  // 내 색 기준 통계
  const mine = rows.filter((r) => r.my_color);
  const accOf = (r) => (r.my_color === 'white' ? r.white_accuracy : r.black_accuracy);
  const acc = mine.map(accOf).filter((x) => x != null);
  const avgAcc = acc.length ? acc.reduce((a, b) => a + b, 0) / acc.length : null;
  const sum = {};
  for (const k of Object.keys(CLASSES)) sum[k] = 0;
  for (const r of mine) {
    const c = r.counts && r.counts[r.my_color === 'white' ? 'w' : 'b'];
    if (c) for (const k of Object.keys(sum)) sum[k] += c[k] || 0;
  }
  const per = (k) => (mine.length ? (sum[k] / mine.length).toFixed(1) : '-');
  const trend = mine.slice(0, 30).reverse().map(accOf).filter((x) => x != null);

  const del = async (id) => {
    if (!confirm('이 복기를 삭제할까요?')) return;
    try { await db.deleteReview(id); setRows(rows.filter((r) => r.id !== id)); } catch (e) { alert(e.message); }
  };

  return html`
    <div class="history">
      ${mine.length > 0 && html`
        <section class="card">
          <h3>나의 약점 <small class="muted">최근 ${mine.length}게임</small></h3>
          <div class="stats">
            <div class="stat"><div class="big">${avgAcc != null ? avgAcc.toFixed(1) : '-'}</div><small>평균 정확도</small></div>
            ${['blunder', 'mistake', 'miss', 'inaccuracy', 'great'].map((k) => html`
              <div class="stat"><div class="big" style=${`color:${CLASSES[k].color}`}>${per(k)}</div><small>게임당 ${CLASSES[k].label}</small></div>`)}
          </div>
          ${trend.length > 1 && html`
            <div class="trend">
              <small class="muted">정확도 추이 (오래된 → 최근)</small>
              <svg viewBox=${`0 0 ${(trend.length - 1) * 20} 100`} preserveAspectRatio="none">
                <polyline points=${trend.map((a, i) => `${i * 20},${100 - a}`).join(' ')} />
              </svg>
            </div>`}
        </section>`}
      <h3 class="listtitle">저장된 복기 ${rows.length}개</h3>
      <div class="games">
        ${rows.map((r) => {
          const c = r.counts && r.my_color ? r.counts[r.my_color === 'white' ? 'w' : 'b'] : null;
          const iAmWhite = (r.white || '').toLowerCase() === MY_USERNAME.toLowerCase();
          const opp = iAmWhite ? r.black : r.white;
          const myAcc = accOf(r);
          return html`
            <div class="game hist" role="button" tabindex="0" onClick=${() => navigate('#/r/' + r.id)}>
              <span class="ginfo">
                <span class="gname"><span class=${'pc ' + (iAmWhite ? 'b' : 'w')}></span>vs ${opp}</span>
                <span class="gmeta">${r.played_at ? new Date(r.played_at).toLocaleDateString('ko-KR') : ''} · ${r.result || ''}</span>
                ${c && html`<${ClassIconRow} counts=${c} />`}
              </span>
              <span class="gacc"><b>${myAcc != null ? myAcc.toFixed(1) : '-'}</b><small>내 정확도</small></span>
              <button class="iconbtn del" aria-label="삭제" onClick=${(e) => { e.stopPropagation(); del(r.id); }}>🗑</button>
            </div>`;
        })}
      </div>
    </div>`;
}
