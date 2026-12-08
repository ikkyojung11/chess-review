// Stockfish(WASM) 웹워커 래퍼 + 여러 개를 동시에 돌리는 엔진 풀
import { toWhiteScore } from './classify.js';

const ENGINE_BASE = 'https://unpkg.com/stockfish@18.0.8/bin/stockfish-18-lite-single';

function parseInfo(line, turn) {
  if (line.includes(' lowerbound') || line.includes(' upperbound')) return null;
  const t = line.split(' ');
  const get = (k) => { const i = t.indexOf(k); return i >= 0 ? t[i + 1] : null; };
  const si = t.indexOf('score');
  const pvi = t.indexOf('pv');
  if (si < 0 || pvi < 0) return null;
  const pv = t.slice(pvi + 1).filter(Boolean);
  if (!pv.length) return null;
  return {
    depth: +get('depth') || 0,
    multipv: +(get('multipv') || 1),
    score: toWhiteScore(t[si + 1], +t[si + 2], turn),
    uci: pv[0],
    pv,
  };
}

export class Engine {
  constructor(hashMb = 32) {
    this.hashMb = hashMb;
    this.worker = null;
    this.readyPromise = null;
    this.listeners = new Set();
    this.chain = Promise.resolve();
    this.searching = false;
  }

  init() {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = new Promise((resolve, reject) => {
      try {
        // 같은 출처 워커를 blob으로 만들고, wasm 주소는 # 뒤에 전달
        const blob = new Blob([`importScripts("${ENGINE_BASE}.js");`], { type: 'text/javascript' });
        this.worker = new Worker(URL.createObjectURL(blob) + '#' + encodeURIComponent(ENGINE_BASE + '.wasm'));
      } catch (e) {
        reject(new Error('엔진을 시작할 수 없어요: ' + e.message));
        return;
      }
      this.worker.onmessage = (e) => {
        if (typeof e.data !== 'string') return;
        for (const l of [...this.listeners]) l(e.data);
      };
      const timer = setTimeout(() => reject(new Error('엔진 로딩 시간이 초과됐어요.')), 90000);
      this.worker.onerror = () => { clearTimeout(timer); reject(new Error('엔진 파일을 불러오지 못했어요.')); };
      const off = this.on((l) => {
        if (l === 'uciok') {
          this.send('setoption name Hash value ' + this.hashMb);
          this.send('isready');
        } else if (l === 'readyok') {
          off();
          clearTimeout(timer);
          resolve();
        }
      });
      this.send('uci');
    });
    this.readyPromise.catch(() => {
      this.readyPromise = null;
      try { this.worker && this.worker.terminate(); } catch { /* 무시 */ }
      this.worker = null;
    });
    return this.readyPromise;
  }

  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  send(cmd) { this.worker && this.worker.postMessage(cmd); }

  newGame() {
    this.chain = this.chain.then(() => this.init()).then(() => this.send('ucinewgame')).catch(() => {});
  }

  // 순서대로 실행. opts: { depth, multipv, movetime, onUpdate(lines, depth), isStale() }
  analyze(fen, opts = {}) {
    const job = this.chain.then(() => this._run(fen, opts));
    this.chain = job.catch(() => {});
    return job;
  }

  async _run(fen, { depth = 14, multipv = 1, movetime, onUpdate, isStale } = {}) {
    await this.init();
    if (isStale && isStale()) return null;
    const turn = fen.split(' ')[1];
    return new Promise((resolve) => {
      const lines = [];
      let curDepth = 0;
      const off = this.on((l) => {
        if (l.startsWith('info ')) {
          const p = parseInfo(l, turn);
          if (!p || p.multipv > multipv) return;
          if (p.multipv === 1 && p.depth > curDepth) curDepth = p.depth;
          lines[p.multipv - 1] = p;
          if (onUpdate) onUpdate(lines.filter(Boolean), curDepth);
        } else if (l.startsWith('bestmove')) {
          off();
          this.searching = false;
          const best = l.split(' ')[1];
          const out = lines.filter(Boolean);
          if (out.length && best && best !== '(none)' && out[0].uci !== best) {
            const i = out.findIndex((x) => x.uci === best);
            if (i > 0) out.unshift(out.splice(i, 1)[0]);
          }
          resolve({ lines: out, depth: curDepth, bestmove: best });
        }
      });
      this.searching = true;
      this.send('setoption name MultiPV value ' + multipv);
      this.send('position fen ' + fen);
      this.send(movetime ? 'go movetime ' + movetime : 'go depth ' + depth);
    });
  }

  stop() { if (this.searching) this.send('stop'); }
}

// 동시에 돌릴 엔진 수: 코어 수에 맞추되 휴대폰은 메모리를 생각해 최대 3개
export function poolSize() {
  const cores = navigator.hardwareConcurrency || 2;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  return Math.max(1, Math.min(mobile ? 3 : 4, cores - 1));
}

export class EnginePool {
  constructor(size) {
    this.size = size;
    this.engines = [];
    this.readyPromise = null;
  }

  // 첫 엔진이 파일을 받아 캐시에 넣은 뒤 나머지를 띄워서, 7MB 파일을 여러 번 받지 않게 함
  init() {
    if (this.readyPromise) return this.readyPromise;
    this.readyPromise = (async () => {
      const first = new Engine(16);
      await first.init();
      const rest = Array.from({ length: this.size - 1 }, () => new Engine(16));
      const results = await Promise.allSettled(rest.map((e) => e.init()));
      this.engines = [first, ...rest.filter((_, i) => results[i].status === 'fulfilled')];
      return this.engines;
    })();
    this.readyPromise.catch(() => { this.readyPromise = null; });
    return this.readyPromise;
  }

  newGame() { this.engines.forEach((e) => e.newGame()); }
  stop() { this.engines.forEach((e) => e.stop()); }
}

let batchPool, liveEngine;
export const getBatchPool = () => (batchPool ||= new EnginePool(poolSize()));
export const getLiveEngine = () => (liveEngine ||= new Engine(32));
