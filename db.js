// 복기 저장: Supabase REST를 직접 호출 (무거운 라이브러리 없이)
const cfg = window.APP_CONFIG || {};
const BASE = cfg.supabaseUrl ? cfg.supabaseUrl.replace(/\/$/, '') + '/rest/v1/reviews' : null;

export const dbEnabled = !!(BASE && cfg.supabaseAnonKey);

const LIST_COLS = 'id,game_key,white,black,white_elo,black_elo,result,played_at,time_class,opening,my_color,white_accuracy,black_accuracy,counts,depth,created_at';

async function req(query, { method = 'GET', body, single = false, prefer } = {}) {
  const headers = { apikey: cfg.supabaseAnonKey };
  if (body) headers['Content-Type'] = 'application/json';
  if (single) headers.Accept = 'application/vnd.pgrst.object+json';
  if (prefer) headers.Prefer = prefer;
  let r;
  try {
    r = await fetch(BASE + query, { method, headers, body: body ? JSON.stringify(body) : undefined });
  } catch {
    throw new Error('저장소에 연결하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
  }
  if (r.status === 204) return null;
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (!r.ok) throw new Error((data && data.message) || '저장소 오류 (' + r.status + ')');
  return data;
}

const eq = (v) => 'eq.' + encodeURIComponent(v);

export async function saveReview(row) {
  const data = await req('?on_conflict=game_key&select=id', {
    method: 'POST',
    body: { ...row, updated_at: new Date().toISOString() },
    single: true,
    prefer: 'resolution=merge-duplicates,return=representation',
  });
  return data.id;
}

export async function findReviewByKey(gameKey) {
  const rows = await req('?select=*&game_key=' + eq(gameKey) + '&limit=1');
  return rows && rows[0] ? rows[0] : null;
}

export async function getReview(id) {
  return req('?select=*&id=' + eq(id), { single: true });
}

export async function listReviews() {
  return (await req('?select=' + LIST_COLS + '&order=played_at.desc.nullslast&limit=300')) || [];
}

// 게임 목록에 "복기 완료" 표시용
export async function listReviewIndex() {
  return (await req('?select=game_key,my_color,white_accuracy,black_accuracy&limit=2000')) || [];
}

export async function updateNotes(id, notes, moveNotes) {
  await req('?id=' + eq(id), { method: 'PATCH', body: { notes, move_notes: moveNotes, updated_at: new Date().toISOString() }, prefer: 'return=minimal' });
}

export async function deleteReview(id) {
  await req('?id=' + eq(id), { method: 'DELETE', prefer: 'return=minimal' });
}
