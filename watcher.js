// 새 게임 자동 감지: 앱이 켜져 있는 동안 chess.com 게임 목록을 주기적으로 확인
import { LS } from './lib.js';
import { getMonthGames, monthArchiveUrl } from './chesscom.js';

const POLL_MS = 20000;               // 20초마다 확인
const AUTO_OPEN_SEC = 6 * 3600;      // 6시간 넘게 지난 게임은 자동으로 열지 않음
const FIRST_RUN_SEC = 30 * 60;       // 처음 켰을 때는 30분 안에 끝난 게임만 자동으로 염

export async function fetchRecentGames() {
  const now = new Date();
  const urls = [monthArchiveUrl(now)];
  // 달이 바뀐 직후에는 지난달 목록에 들어가는 게임도 있어서 함께 확인
  if (now.getUTCDate() <= 7) urls.push(monthArchiveUrl(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 15))));
  const all = [];
  for (const u of urls) all.push(...(await getMonthGames(u, true))); // chess.com 권장대로 한 번에 하나씩 요청
  const seen = new Set();
  return all
    .filter((g) => (seen.has(g.url) ? false : seen.add(g.url)))
    .sort((a, b) => b.end_time - a.end_time);
}

// onNew(가장 최근 새 게임), onGames(전체 목록), onStatus({ ok, at, error }), isEnabled()
export function startWatcher({ onNew, onGames, onStatus, isEnabled }) {
  let stopped = false;
  let running = false;

  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      const games = await fetchRecentGames();
      const nowSec = Date.now() / 1000;
      const latest = games[0] ? games[0].end_time : 0;
      let base = LS.get('lastSeenEnd', null);
      if (base == null) base = nowSec - FIRST_RUN_SEC;
      const fresh = games.filter((g) => g.end_time > base && nowSec - g.end_time < AUTO_OPEN_SEC);
      LS.set('lastSeenEnd', Math.max(base, latest));
      if (!stopped) {
        onGames && onGames(games);
        if (fresh.length && isEnabled()) onNew(fresh[0], fresh);
        onStatus && onStatus({ ok: true, at: Date.now() });
      }
    } catch (e) {
      if (!stopped) onStatus && onStatus({ ok: false, at: Date.now(), error: e.message || String(e) });
    }
    running = false;
  };

  tick();
  const timer = setInterval(tick, POLL_MS);
  const onWake = () => { if (document.visibilityState === 'visible') tick(); };
  document.addEventListener('visibilitychange', onWake);
  window.addEventListener('focus', onWake);
  return () => {
    stopped = true;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onWake);
    window.removeEventListener('focus', onWake);
  };
}
