// Общее меню сайта (18.11.2026, этап 1 адаптации; образец — markets.dex.do).
// - Монитор и планшет (от 768 точек): полоска со значками слева; кнопка раскрывает полное меню с подписями.
//   При первом заходе меню раскрыто; дальше выбор «свёрнуто/раскрыто» запоминается и одинаков в обоих окнах.
// - Телефон: полоски нет; нижнее меню экранов выглядит «таблеткой» (BOTTOM_NAV_CSS).
// Меню подключают два окна: окно кошелька (native-wallet-ui.js) и окно разделов (app-feature-entry.js).
import {NAV} from './ui-kit.js';

const OPEN_KEY = '4all.web.rail-open';
const ICONS = Object.fromEntries(NAV);
ICONS.assistant = 'M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z';
ICONS.notifications = 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 0 1-3.4 0';
const PANEL = 'M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2zM9 4v16';
const TEXT = {
  ru: {home:'Главная', market:'Маркет', wallet:'Кошелёк', exchange:'Обмен', settings:'Настройки', assistant:'Помощник', notifications:'Уведомления', open:'Развернуть меню', close:'Свернуть меню'},
  en: {home:'Home', market:'Market', wallet:'Wallet', exchange:'Exchange', settings:'Settings', assistant:'Assistant', notifications:'Notifications', open:'Expand menu', close:'Collapse menu'},
};
export const RAIL_ROUTES = {home:'main', market:'market-main', wallet:'wallet-dashboard', exchange:'exchange-main', settings:'settings', assistant:'ai-manager', notifications:'notifications-center'};

// Какой пункт подсвечивать для экрана.
export function railTab(screen = '') {
  if (screen === 'main') return 'home';
  if (screen.startsWith('market-')) return 'market';
  if (screen.startsWith('wallet-') && screen !== 'wallet-password-change') return 'wallet';
  if (screen === 'exchange-main') return 'exchange';
  if (screen === 'ai-manager') return 'assistant';
  if (screen === 'notifications-center') return 'notifications';
  return 'settings';
}

const svg = d => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);

export const RAIL_CSS = `
:root{--rail-w:0px}
.app-rail{display:none}
@media (min-width:768px){
  :root{--rail-w:76px}
  :root.rail-open{--rail-w:248px}
  .app-rail{position:fixed;z-index:50;top:0;bottom:0;left:0;width:var(--rail-w);display:flex;flex-direction:column;gap:4px;padding:14px 12px;box-sizing:border-box;background:rgba(9,15,19,.97);border-right:1px solid #1d2830;font:14px/1.3 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;overflow:hidden auto}
  .app-rail[hidden]{display:none}
  .app-rail button{display:flex;align-items:center;gap:14px;width:100%;min-height:46px;padding:0 13px;border:0;border-radius:12px;background:none;color:#96a3ad;font:inherit;font-size:15px;text-align:left;cursor:pointer;white-space:nowrap;box-sizing:border-box}
  .app-rail button:hover{background:rgba(255,255,255,.05);color:#dce4ea}
  .app-rail button.active{background:rgba(39,232,138,.13);color:#27e88a}
  .app-rail svg{width:22px;height:22px;flex:none}
  .app-rail .rail-label{display:none}
  .app-rail .rail-brand{display:flex;align-items:center;gap:10px;min-height:48px;margin-bottom:4px}
  .app-rail .rail-brand img{height:38px;width:auto}
  .app-rail .rail-logo-full,.app-rail .rail-close{display:none}
  .app-rail .rail-close{margin-left:auto;width:36px;min-height:36px;padding:0;justify-content:center;border:1px solid #26333d;border-radius:10px}
  .app-rail .rail-sep{height:1px;background:#1d2830;margin:8px 2px;flex:none}
  .app-rail .rail-grow{flex:1}
  .app-rail .rail-me{gap:10px;padding:8px;border:1px solid #26333d;background:rgba(18,26,33,.92);border-radius:14px;min-height:54px}
  .app-rail .rail-avatar{width:36px;height:36px;border-radius:50%;background:#1b2a33;color:#27e88a;font-weight:700;display:flex;align-items:center;justify-content:center;flex:none}
  .app-rail .rail-name{font-weight:600;color:#f2f6f8;overflow:hidden;text-overflow:ellipsis}
  :root.rail-open .app-rail .rail-label,:root.rail-open .app-rail .rail-logo-full,:root.rail-open .app-rail .rail-close{display:block}
  :root.rail-open .app-rail .rail-close{display:flex}
  :root.rail-open .app-rail .rail-open-btn,:root.rail-open .app-rail .rail-logo-mini{display:none}
  .rail-content{margin-left:var(--rail-w)!important;width:auto!important;transition:margin-left .18s}
}`;

// Нижнее меню экранов: на телефоне — «таблетка», на мониторе его заменяет полоска слева.
export const BOTTOM_NAV_CSS = `
@media (max-width:767px){
  .bottom-nav{margin:0 10px max(10px,env(safe-area-inset-bottom,0px));min-height:62px;padding:5px 6px;border:1px solid #26333d!important;border-radius:22px;background:rgba(14,21,27,.95)!important;box-shadow:0 10px 30px rgba(0,0,0,.45)}
  .bottom-nav .nav-btn{min-height:50px;border-radius:14px}
}
@media (min-width:768px){.bottom-nav{display:none!important}.h4-head .h4-logo{visibility:hidden}}`;

// Первый заход — меню раскрыто (решение владельца 18.11.2026); дальше — как человек оставил в прошлый раз.
export function readRailOpen() { try { return localStorage.getItem(OPEN_KEY) !== '0'; } catch { return true; } }
function writeRailOpen(open) { try { localStorage.setItem(OPEN_KEY, open ? '1' : '0'); } catch {} }

export function installRailStyles(doc = document) {
  if (doc.getElementById('app-rail-style')) return;
  const style = doc.createElement('style'); style.id = 'app-rail-style'; style.textContent = RAIL_CSS + BOTTOM_NAV_CSS;
  doc.head.append(style);
}

// host — куда положить меню; onSelect(route) — переход; name() — имя кошелька.
export function createRail({host, doc = document, language = () => 'ru', name = () => '', onSelect}) {
  installRailStyles(doc);
  const root = doc.documentElement, el = doc.createElement('nav');
  el.className = 'app-rail'; el.setAttribute('aria-label', 'Menu');
  let active = '';
  const apply = open => root.classList.toggle('rail-open', open);
  const draw = () => {
    const t = TEXT[language() === 'en' ? 'en' : 'ru'], item = tab => `<button type="button" data-rail="${tab}" class="${tab === active ? 'active' : ''}" title="${t[tab]}">${svg(ICONS[tab])}<span class="rail-label">${t[tab]}</span></button>`;
    const who = name() || '', letter = esc(who.slice(0, 1).toUpperCase() || '#');
    el.innerHTML = `<div class="rail-brand"><img class="rail-logo-mini" src="/icons/icon-128.png" alt="#4ALL"><img class="rail-logo-full" src="/brand/logo.png" alt="#4ALL"><button type="button" class="rail-close" data-rail-toggle title="${t.close}">${svg(PANEL)}</button></div>
      <button type="button" class="rail-open-btn" data-rail-toggle title="${t.open}">${svg(PANEL)}</button>
      ${['home','market','wallet','exchange','settings'].map(item).join('')}<div class="rail-sep"></div>${['assistant','notifications'].map(item).join('')}
      <div class="rail-grow"></div><button type="button" class="rail-me" data-rail="wallet" title="${esc(who)}"><span class="rail-avatar">${letter}</span><span class="rail-label rail-name">${esc(who)}</span></button>`;
  };
  el.addEventListener('click', event => {
    const button = event.target.closest('button'); if (!button) return;
    if (button.hasAttribute('data-rail-toggle')) { const open = !root.classList.contains('rail-open'); writeRailOpen(open); apply(open); return; }
    const tab = button.dataset.rail; if (tab) onSelect?.(RAIL_ROUTES[tab], tab);
  });
  // Другое окно (рамка разделов или главное) свернуло/раскрыло меню — повторяем.
  const sync = event => { if (event.key === OPEN_KEY) apply(event.newValue === '1'); };
  doc.defaultView.addEventListener('storage', sync);
  apply(readRailOpen()); draw(); host.append(el);
  return {
    el,
    setActive(screen) { const next = railTab(screen); if (next !== active) { active = next; draw(); } },
    redraw: draw,
    set hidden(value) { el.hidden = value; },
    destroy() { doc.defaultView.removeEventListener('storage', sync); el.remove(); },
  };
}
