// chess.com 공개 API (브라우저에서 직접 호출, CORS 허용)
const API = 'https://api.chess.com/pub/player/';

export const MY_USERNAME = (window.APP_CONFIG && window.APP_CONFIG.chesscomUser) || 'I_kkyo';

export async function getArchives(username = MY_USERNAME) {
  const r = await fetch(API + encodeURIComponent(username.trim().toLowerCase()) + '/games/archives', { cache: 'no-store' });
  if (r.status === 404) throw new Error('chess.com에서 해당 아이디를 찾을 수 없어요.');
  if (!r.ok) throw new Error('chess.com 응답 오류 (' + r.status + ')');
  const j = await r.json();
  return (j.archives || []).slice().reverse(); // 최신 달이 먼저
}

// fresh: 브라우저 캐시를 쓰지 않고 항상 새로 받기
export async function getMonthGames(archiveUrl, fresh = false) {
  const r = await fetch(archiveUrl, fresh ? { cache: 'no-store' } : undefined);
  if (r.status === 404) return [];
  if (!r.ok) throw new Error('게임 목록을 불러오지 못했어요 (' + r.status + ')');
  const j = await r.json();
  return (j.games || [])
    .filter((g) => g.rules === 'chess' && g.pgn)
    .sort((a, b) => (b.end_time || 0) - (a.end_time || 0));
}

// 특정 달(UTC 기준)의 게임 목록 주소
export function monthArchiveUrl(date, username = MY_USERNAME) {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${API}${encodeURIComponent(username.toLowerCase())}/games/${y}/${m}`;
}

export function monthLabel(archiveUrl) {
  const m = archiveUrl.match(/(\d{4})\/(\d{2})$/);
  return m ? `${m[1]}년 ${+m[2]}월` : archiveUrl;
}

export const TIME_CLASS = { bullet: '불릿', blitz: '블리츠', rapid: '래피드', daily: '데일리', classical: '클래식' };

export function resultFor(game, username = MY_USERNAME) {
  const u = (username || '').toLowerCase();
  const me = game.white.username.toLowerCase() === u ? game.white : game.black.username.toLowerCase() === u ? game.black : null;
  if (!me) return null;
  if (me.result === 'win') return 'win';
  if (['agreed', 'repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'].includes(me.result)) return 'draw';
  return 'loss';
}

export function opponentOf(game, username = MY_USERNAME) {
  return game.white.username.toLowerCase() === username.toLowerCase() ? game.black : game.white;
}
