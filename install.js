// 앱 설치: 서비스워커 등록 + 홈 화면의 '앱으로 설치' 안내 카드
import { html, useState, useEffect, LS } from './lib.js';

if ('serviceWorker' in navigator) {
  const reg = () => navigator.serviceWorker.register('./sw.js').catch(() => {});
  if (document.readyState === 'complete') reg(); else window.addEventListener('load', reg);
}

const subs = new Set();
const ping = () => subs.forEach((f) => f());
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window.__bip = e; ping(); });
window.addEventListener('appinstalled', () => { window.__bip = null; LS.set('installed', true); ping(); });

const ua = navigator.userAgent;
const isIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const inApp = /KAKAOTALK|Instagram|FBAN|FBAV|NAVER\(inapp|Line\//i.test(ua);
const isStandalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const WEEK = 7 * 24 * 3600 * 1000;

export function InstallCard() {
  const [, force] = useState(0);
  const [help, setHelp] = useState(false);
  const [hiddenAt, setHiddenAt] = useState(LS.get('installHiddenAt', 0));

  useEffect(() => {
    const f = () => force((x) => x + 1);
    subs.add(f);
    return () => subs.delete(f);
  }, []);

  if (isStandalone() || Date.now() - hiddenAt < WEEK) return null;

  const bip = window.__bip;
  const install = async () => {
    if (bip) {
      bip.prompt();
      try { await bip.userChoice; } catch { /* 취소 */ }
      window.__bip = null;
      force((x) => x + 1);
    } else setHelp(true);
  };
  const later = () => { const t = Date.now(); setHiddenAt(t); LS.set('installHiddenAt', t); };

  let msg = '홈 화면에 아이콘이 생기고, 주소창 없이 전체 화면 앱처럼 열려요.';
  if (inApp) msg = '카카오톡·인스타그램 안에서 열린 화면에서는 설치가 안 돼요. 오른쪽 위 메뉴에서 "다른 브라우저로 열기"를 누른 뒤 설치해주세요.';

  return html`
    <section class="card" style="display:flex;gap:12px;align-items:center">
      <img src="./icon-192.png" alt="" width="48" height="48" style="border-radius:12px;flex:none" />
      <div style="flex:1;min-width:0">
        <b>앱으로 설치하기</b>
        <p class="muted small" style="margin:2px 0 0">${msg}</p>
        ${!inApp && html`
          <div class="btnrow" style="margin-top:10px">
            <button class="btn primary sm" onClick=${install}>${bip ? '설치하기' : '설치 방법 보기'}</button>
            <button class="btn ghost sm" onClick=${later}>나중에</button>
          </div>`}
      </div>
    </section>
    ${help && html`
      <div class="modal" onClick=${() => setHelp(false)}>
        <div class="card" style="max-width:360px;width:100%" onClick=${(e) => e.stopPropagation()}>
          <h3>앱으로 설치하는 방법</h3>
          ${isIOS ? html`
            <ol style="padding-left:20px;margin:0;line-height:1.8">
              <li><b>공유 버튼</b>(네모에 위쪽 화살표 ⬆︎)을 눌러요<br /><span class="muted small">사파리는 화면 아래, 크롬은 주소창 오른쪽에 있어요</span></li>
              <li>목록을 내려서 <b>"홈 화면에 추가"</b>를 눌러요</li>
              <li>오른쪽 위 <b>"추가"</b>를 누르면 끝!</li>
            </ol>` : html`
            <ol style="padding-left:20px;margin:0;line-height:1.8">
              <li>브라우저 오른쪽 위 <b>메뉴(⋮)</b>를 눌러요</li>
              <li><b>"앱 설치"</b> 또는 <b>"홈 화면에 추가"</b>를 눌러요</li>
              <li><b>"설치"</b>를 누르면 끝!</li>
            </ol>`}
          <p class="muted small">설치한 뒤에는 홈 화면의 ♞ 아이콘으로 열어주세요.</p>
          <button class="btn wide" onClick=${() => setHelp(false)}>확인</button>
        </div>
      </div>`}`;
}
