// Общие детали интерфейса для экранов сайта: стили карточек и кнопок, нижнее меню.
// Экраны рисуются внутри оболочки со старыми стилями, поэтому правила здесь
// заданы с классом .h4 и защищены от посторонних стилей.
export const UI_STYLE = `
.h4{display:flex;flex-direction:column;height:100dvh;background:linear-gradient(rgba(3,10,8,.43),rgba(3,10,8,.65)),url('/brand/wallet-background.jpg') center / cover no-repeat;color:#f2f6f8;font-size:14px;line-height:1.4}
.h4-head{display:flex;align-items:center;gap:8px;padding:10px 16px;border-bottom:1px solid #1d2830;background:rgba(7,16,14,.88)}
.h4-logo{height:36px;width:auto;margin-right:auto}
.h4-pill{position:relative;background:#121a21;border:1px solid #26333d;border-radius:10px;color:#c4ced5;padding:6px 10px;font-size:13px;cursor:pointer}
.h4-badge{position:absolute;top:-6px;right:-6px;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#27e88a;color:#04210f;font-size:11px;display:inline-flex;align-items:center;justify-content:center}
.main-content.h4-main{flex:1 1 0;min-height:0;overflow-y:auto;align-items:stretch;justify-content:flex-start;padding:12px 16px 20px;display:flex;flex-direction:column;gap:12px;max-width:560px;width:100%;margin:0 auto;box-sizing:border-box}
.h4 [hidden]{display:none!important}
.h4 section,.h4 button{margin:0;box-sizing:border-box}
.h4-card{background:rgba(18,26,33,.9);border:1px solid #26333d;border-radius:14px;padding:14px}
.h4-muted{color:#96a3ad;font-size:12px}
.h4-row{display:flex;justify-content:space-between;align-items:center;gap:10px}
.h4-title{font-weight:600;font-size:15px}
.h4-link{background:none;border:0;color:#96a3ad;font-size:13px;cursor:pointer;padding:4px 0}
.h4-bal{display:grid;grid-template-columns:repeat(3,1fr);gap:8px;margin:10px 0 12px}
.h4-bal strong{display:block;font-size:17px;font-weight:600;overflow-wrap:anywhere}
.h4-bal>div{display:grid;grid-template-columns:auto 1fr;grid-template-areas:"amt amt" "ico name";align-items:center;column-gap:5px}
.h4-bal strong{grid-area:amt}.h4-bal .h4-muted{grid-area:name}
.h4-bal-icon{grid-area:ico;width:16px;height:16px;border-radius:50%}
.h4-btns{display:flex;gap:8px}
.h4-btn{flex:1;min-width:0;white-space:nowrap;border-radius:10px;padding:10px;font-size:14px;font-weight:600;cursor:pointer;border:1px solid #26333d;background:transparent;color:#f2f6f8}
.h4-btn.primary{background:#27e88a;border-color:#27e88a;color:#04210f}
.h4-btn.small{flex:0 0 auto;padding:6px 12px;font-size:13px}
.h4-warn{background:rgba(255,98,116,.1);border:1px solid rgba(255,98,116,.35);border-radius:12px;padding:8px 12px;font-size:13px;color:#ffb3bc}
.h4-attn{border-color:rgba(255,180,84,.45)}
.h4-attn .h4-title{color:#ffb454}
.h4-item{display:flex;justify-content:space-between;align-items:center;gap:10px;padding:8px 0;border-top:1px solid #1d2830}
.h4-item:first-of-type{border-top:0}
.h4-item-text{min-width:0;overflow-wrap:anywhere}
.h4-ev{cursor:pointer;text-align:left;width:100%;color:inherit;font:inherit}
.h4-tag{font-size:11px;padding:2px 8px;border-radius:6px;background:rgba(39,232,138,.12);color:#27e88a}
.h4-tag.closed{background:rgba(150,163,173,.14);color:#c4ced5}
.h4-ev-title{font-weight:600;margin:6px 0 4px;overflow-wrap:anywhere}
.h4-outs{display:flex;gap:6px;margin-top:8px}
.h4-out{flex:1;border:1px solid #26333d;border-radius:9px;padding:7px;text-align:center;font-size:12px;overflow-wrap:anywhere}
.h4-links{display:flex;justify-content:center;gap:10px}
.h4-subhead{display:flex;align-items:center;justify-content:center;position:relative;padding:12px 16px;border-bottom:1px solid #1d2830;background:rgba(7,16,14,.88);font-weight:600;font-size:16px}
.h4-subhead .h4-icon{position:absolute;right:12px;top:50%;transform:translateY(-50%)}
.h4-subhead .h4-back{position:absolute;left:8px;top:50%;transform:translateY(-50%);background:none;border:0;color:#27e88a;font-size:15px;cursor:pointer;padding:6px 8px}
.h4-icon{background:#121a21;border:1px solid #26333d;border-radius:10px;color:#c4ced5;width:36px;height:36px;font-size:17px;cursor:pointer}
.h4-center{text-align:center}
.h4-name{font-size:18px;font-weight:600;overflow-wrap:anywhere}
.h4-actions{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.h4-action{background:rgba(18,26,33,.9);border:1px solid #26333d;border-radius:12px;color:#f2f6f8;padding:10px 4px;font-size:13px;cursor:pointer;display:flex;flex-direction:column;align-items:center;gap:3px}
.h4-action span{font-size:19px;line-height:1}
.h4-action:disabled{opacity:.35;cursor:default}
.h4-token{display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px solid #1d2830}
.h4-token:first-child{border-top:0}
.h4-token img{width:28px;height:28px;border-radius:50%}
.h4-token strong{margin-left:auto;font-size:16px;font-weight:600;overflow-wrap:anywhere;text-align:right}
.h4-menu{display:flex;align-items:center;gap:10px;width:100%;background:rgba(18,26,33,.9);border:1px solid #26333d;border-radius:12px;color:#f2f6f8;padding:13px 14px;font-size:15px;cursor:pointer;text-align:left}
.h4-menu b{margin-left:auto;color:#96a3ad;font-weight:400}
.h4-menu.danger{color:#ff8a98}
.h4-plus{color:#27e88a}.h4-minus{color:#ff8a98}

.h4-pair{display:grid;gap:12px;grid-template-columns:1fr;align-items:stretch}
.h4-balance{display:flex;flex-direction:column}
.h4-balance .h4-btns{margin-top:auto}
.h4-idcard{display:flex;flex-direction:column;gap:12px}
.h4-idcard .h4-actions{margin-top:auto}
.h4-tokens{display:flex;flex-direction:column;justify-content:center}
.h4-events{display:grid;gap:12px;grid-template-columns:1fr}
.h4-events>.h4-card{margin:0;height:100%;display:flex;flex-direction:column;justify-content:flex-start;align-items:stretch}
@media (min-width:768px){
  .main-content.h4-main{max-width:none;padding:8px 32px 32px}
  .h4-pair{grid-template-columns:1fr 1fr;gap:14px}
  .h4-events{grid-template-columns:repeat(auto-fill,minmax(340px,1fr));gap:14px}
  .h4-bal{grid-template-columns:1fr;gap:8px;margin:14px 0 18px}
  .h4-bal>div{grid-template-columns:auto 1fr auto;grid-template-areas:"ico name amt";column-gap:14px;padding:12px 16px;border:1px solid #22303a;border-radius:14px;background:#121c23}
  .h4-bal .h4-muted{color:#dce4ea;font-size:15px}
  .h4-bal-icon{width:40px;height:40px}
  .h4-bal strong{font-size:24px;text-align:right}
  .h4-links{display:none}
  .h4-tokens .h4-token{padding:14px 0}
  .h4-idcard .h4-action{padding:16px 4px;font-size:14px}
  .h4-head{padding:14px 32px}
  .h4-subhead{padding-inline:32px}
}
`;

const NAV_TEXT = {ru: {home: 'Главная', market: 'Маркет', wallet: 'Кошелёк', exchange: 'Обмен', settings: 'Настройки'},
  en: {home: 'Home', market: 'Market', wallet: 'Wallet', exchange: 'Exchange', settings: 'Settings'}};
export const NAV = [['home', 'M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z'], ['market', 'M22 12h-4l-3 9L9 3l-3 9H2'],
  ['wallet', 'M4 7a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2zM16 12h4'], ['exchange', 'M7 7h11l-3-3M17 17H6l3 3'],
  ['settings', 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-2.8 1.2V21a2 2 0 0 1-4 0v-.1A1.7 1.7 0 0 0 9 19.4a1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.7 1.7 0 0 0 3.2 14H3a2 2 0 0 1 0-4h.1A1.7 1.7 0 0 0 4.6 9a1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.7 1.7 0 0 0 9 4.6V4a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 2.8 1.2l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0 1.2 2.8H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z']];
export const NAV_ROUTES = {market: 'market-main', wallet: 'wallet-dashboard', exchange: 'exchange-main', settings: 'settings', home: 'main'};

export function navHtml(lang, active) {
  const t = NAV_TEXT[lang] || NAV_TEXT.ru;
  return `<nav class="bottom-nav">${NAV.map(([tab, d]) => `<button class="nav-btn${tab === active ? ' active' : ''}" data-tab="${tab}" type="button"><svg class="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg><span class="nav-label">${t[tab]}</span></button>`).join('')}</nav>`;
}

// Баланс на Главной (18.11.2026): у всех токенов ровно два знака после точки, без округления вверх.
// Если на счёте меньше 0.01, показываем «<0.01», чтобы ненулевой остаток не выглядел как ноль.
export function balanceAmount(text) {
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(String(text ?? ''));
  if (!match) return String(text ?? '');
  const fraction = ((match[2] || '') + '00').slice(0, 2), whole = match[1];
  if (/^-?0$/.test(whole) && fraction === '00' && /[1-9]/.test(match[2] || '')) return '<0.01';
  return `${whole}.${fraction}`;
}

// Баланс для экрана: не больше 4 знаков после запятой, без округления вверх (не завышаем сумму).
export function shortAmount(text, digits = 4) {
  const value = String(text ?? '');
  const match = /^(-?\d+)(?:\.(\d+))?$/.exec(value);
  if (!match) return value;
  const fraction = (match[2] || '').slice(0, digits).replace(/0+$/, '');
  return fraction ? `${match[1]}.${fraction}` : match[1];
}
