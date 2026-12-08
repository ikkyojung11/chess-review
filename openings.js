// 오프닝 이론(북) 판별: lichess chess-openings 데이터(CC0)
let entriesPromise = null;
const FILES = ['a', 'b', 'c', 'd', 'e'];
const SOURCES = [
  'https://cdn.jsdelivr.net/gh/lichess-org/chess-openings@master/',
  'https://raw.githubusercontent.com/lichess-org/chess-openings/master/',
];

const norm = (san) => san.replace(/[+#?!]/g, '');

async function fetchTsv(f) {
  for (const base of SOURCES) {
    try {
      const r = await fetch(base + f + '.tsv');
      if (r.ok) return await r.text();
    } catch { /* 다음 주소 시도 */ }
  }
  return '';
}

// 앱을 켤 때 미리 불러두면 복기 때 기다리지 않음
export function loadOpenings() {
  if (!entriesPromise) {
    entriesPromise = Promise.all(FILES.map(fetchTsv)).then((texts) => {
      const out = [];
      for (const t of texts) {
        for (const line of t.split('\n').slice(1)) {
          const [eco, name, pgn] = line.split('\t');
          if (!pgn) continue;
          const sans = pgn.trim().split(/\s+/).filter((x) => !/^\d+\.+$/.test(x)).map(norm);
          out.push({ eco, name, sans });
        }
      }
      if (!out.length) entriesPromise = null; // 실패했으면 다음에 다시 시도
      return out;
    });
  }
  return entriesPromise;
}

// 게임의 SAN 목록과 가장 길게 일치하는 오프닝 찾기
export async function matchOpening(sanList) {
  let entries = [];
  try { entries = await loadOpenings(); } catch { /* 오프닝 데이터 없음 */ }
  const g = sanList.map(norm);
  let best = null;
  for (const e of entries) {
    if (e.sans.length > g.length) continue;
    if (best && e.sans.length <= best.sans.length) continue;
    let ok = true;
    for (let i = 0; i < e.sans.length; i++) if (e.sans[i] !== g[i]) { ok = false; break; }
    if (ok) best = e;
  }
  return best ? { bookPly: best.sans.length, name: best.name, eco: best.eco } : { bookPly: 0, name: null, eco: null };
}
