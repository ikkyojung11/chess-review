import { h, render } from 'preact';
import { useState, useEffect, useRef, useMemo, useCallback } from 'preact/hooks';
import htm from 'htm';

export const html = htm.bind(h);
export { h, render, useState, useEffect, useRef, useMemo, useCallback };

// 간단한 전역 스토어 (분석 대기 중인 게임 등)
export const store = { pending: null, lastReview: null };

export function navigate(hash) {
  if (location.hash !== hash) location.hash = hash;
  else window.dispatchEvent(new HashChangeEvent('hashchange'));
}

export const LS = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* 저장 불가 */ } },
};

// chess.com 게임 하나를 복기 화면으로 열기 (auto: 자동 감지로 열림)
export function openGame(g, auto = false) {
  store.pending = {
    pgn: g.pgn,
    meta: { url: g.url, time_class: g.time_class, end_time: g.end_time, auto },
    depth: LS.get('depth', 12),
  };
  navigate('#/review');
}
