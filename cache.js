// 분석 결과를 이 기기에 최근 30게임까지 보관 (저장소가 느리거나 꺼져 있어도 바로 열림)
import { LS } from './lib.js';

const KEY = 'reviewCache';
const MAX = 30;

export function getCached(gameKey) {
  const c = LS.get(KEY, {});
  return c && c[gameKey] ? c[gameKey] : null;
}

export function putCached(gameKey, value) {
  const c = LS.get(KEY, {}) || {};
  c[gameKey] = { ...value, t: Date.now() };
  const keys = Object.keys(c).sort((a, b) => c[b].t - c[a].t);
  for (const k of keys.slice(MAX)) delete c[k];
  LS.set(KEY, c);
}
