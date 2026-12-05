// Экран кошелька и настройки кошелька. Логика (баланс, переходы) — в native-wallet-ui.js.
import {walletOverviewText} from './generated/app/utils/wallet-overview.js';
import {UI_STYLE, navHtml} from './ui-kit.js';
import {TOKENS} from './core/market.js';

const TEXT = {
  ru: {title: 'Кошелёк', settings: 'Настройки кошелька', back: '← Назад', copy: 'копировать', receive: 'Получить', send: 'Отправить', history: 'История',
    activateTitle: 'Активируйте кошелёк', activateHint: 'Без активации нельзя получать деньги и делать ставки. Активация бесплатна — её оплачивает приложение.',
    activate: 'Активировать', afterActivation: 'Кнопки заработают после активации', recent: 'Последние операции', all: 'Все →', noOps: 'Операций пока нет.',
    access: 'Доступ к кошельку', seed: 'Секретная фраза (12 слов)', seedHint: 'Эти слова и имя кошелька восстанавливают доступ к деньгам. Храните их в надёжном месте и никому не показывайте.',
    password: 'Сменить пароль', logout: 'Выйти из кошелька на этом устройстве', logoutHint: 'Кошелёк и деньги останутся в сети. Вернуться можно по имени кошелька и 12 словам.'},
  en: {title: 'Wallet', settings: 'Wallet settings', back: '← Back', copy: 'copy', receive: 'Receive', send: 'Send', history: 'History',
    activateTitle: 'Activate your wallet', activateHint: 'You need to activate the wallet before receiving funds or betting. Activation is free — the app pays for it.',
    activate: 'Activate', afterActivation: 'These buttons work after activation', recent: 'Recent activity', all: 'All →', noOps: 'No activity yet.',
    access: 'Wallet access', seed: 'Secret phrase (12 words)', seedHint: 'These words and the wallet name restore access to your funds. Keep them safe and never share them.',
    password: 'Change password', logout: 'Sign out of the wallet on this device', logoutHint: 'Your wallet and funds stay on the network. Sign back in with the wallet name and 12 words.'},
};
export const dashboardText = locale => String(locale).startsWith('ru') ? TEXT.ru : TEXT.en;

export function nativeWalletDashboard(locale, settings = false) {
  const s = dashboardText(locale), copy = walletOverviewText(locale), lang = String(locale).startsWith('ru') ? 'ru' : 'en';
  const el = document.createElement('div');
  el.className = 'wallet-page' + (settings ? ' wallet-settings' : ' wallet-dashboard');
  const body = settings ? `
      <div class="h4-title">${s.access}</div>
      <button id="btnSeed" class="h4-menu" type="button">🔑 ${s.seed}<b>›</b></button>
      <p class="h4-muted" style="margin:0">${s.seedHint}</p>
      <button id="btnPasswordChange" class="h4-menu" type="button">🔒 ${s.password}<b>›</b></button>
      <button id="btnLogout" class="h4-menu danger" type="button">${s.logout}<b>›</b></button>
      <p class="h4-muted" style="margin:0">${s.logoutHint}</p>` : `
      <section id="notDeployedBanner" class="h4-card h4-attn" hidden>
        <div class="h4-title" style="margin-bottom:4px">${s.activateTitle}</div>
        <p class="h4-muted" style="margin:0 0 12px;font-size:13px">${s.activateHint}</p>
        <button id="btnActivation" class="h4-btn primary" type="button" style="width:100%">${s.activate}</button>
      </section>
      <div class="h4-pair">
      <section class="h4-card h4-idcard">
      <div class="h4-center"><div id="nickDisplay" class="h4-name">…</div>
        <div class="h4-muted"><span id="addrText">…</span> · <button id="btnCopyAddr" class="h4-link" type="button" style="color:#27e88a;padding:0">${s.copy}</button></div></div>
      <div class="h4-actions">
        <button id="btnTopup" class="h4-action" type="button"><span>＋</span>${s.receive}</button>
        <button id="btnTransfer" class="h4-action" type="button"><span>↗</span>${s.send}</button>
        <button id="btnHistory" class="h4-action" type="button"><span>◷</span>${s.history}</button>
      </div>
      <div id="inactiveHint" class="h4-muted h4-center" hidden>${s.afterActivation}</div>
      <div id="walletDataStatus" role="status" class="h4-muted h4-center"></div>
      </section>
      <section class="h4-card h4-tokens" style="padding:4px 14px">${Object.values(TOKENS).map(t => `<div class="h4-token"><img src="${t.icon}" alt=""><span>${t.name}</span><strong id="bal${t.name}">—</strong></div>`).join('')}</section>
      </div>
      <section id="recentCard" class="h4-card" hidden>
        <div class="h4-row"><span class="h4-title">${s.recent}</span><button id="btnRecentAll" class="h4-link" type="button">${s.all}</button></div>
        <div id="recentList" class="h4-muted" style="margin-top:4px"></div>
      </section>`;
  el.innerHTML = `<style>${UI_STYLE}</style><div class="h4">
    <div class="h4-subhead">${settings ? `<button id="btnBack" class="h4-back back-btn" type="button">${s.back}</button>` : ''}${settings ? s.settings : s.title}${settings ? '' : `<button id="btnWalletSettings" class="h4-icon" type="button" aria-label="${s.settings}">⚙</button>`}</div>
    <div class="main-content h4-main"><div id="ptrIndicator" role="status" hidden></div>${body}</div>
    ${settings ? '' : navHtml(lang, 'wallet')}
  </div>
  <div id="logoutOverlay" role="dialog" aria-modal="true" aria-labelledby="logoutTitle" style="display:none;position:fixed;inset:0;background:rgba(0,0,0,.85);z-index:1000;align-items:center;justify-content:center;padding:24px;">
    <div style="background:#121a21;border:1px solid #ff6274;border-radius:16px;padding:24px;max-width:360px;width:100%;max-height:calc(100dvh - 48px);overflow:auto;box-sizing:border-box;overflow-wrap:anywhere;color:#f2f6f8">
      <h3 id="logoutTitle" style="color:#ff8a98;text-align:center;margin:0 0 12px">${s.logout}</h3>
      <p style="color:#c4ced5;font-size:14px;line-height:1.6;margin:0 0 8px">${copy.logoutHint}</p>
      <p style="font-size:14px;line-height:1.6;font-weight:600;margin:0 0 20px">${copy.logoutWarning}</p>
      <div id="logoutError" role="status" style="font-size:12px;color:#ffb74d;margin-bottom:12px"></div>
      <button class="btn-primary" id="btnLogoutConfirm" style="width:100%;margin-bottom:10px;background:#ff6274;border-color:#ff6274">${copy.logoutConfirm}</button>
      <button class="btn-secondary" id="btnLogoutCancel" style="width:100%">${copy.cancel}</button>
    </div>
  </div>`;
  return el;
}
