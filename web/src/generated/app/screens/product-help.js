import { registerScreen, navigateTo } from '../utils/router.js';
import { getLang } from '../utils/i18n.js';
import { isAuthenticated, isWalletReady } from '../utils/session.js';
import { productHelp, helpSectionsHtml } from '../utils/product-help.js';

export function initProductHelpScreens() {
  for (const name of ['help', 'data-privacy']) {
    const privacy = name === 'data-privacy';
    registerScreen(name, () => {
      const c = productHelp(getLang());
      return `<div class="rules-container product-help-container">
        <div class="screen-nav"><button type="button" class="back-btn" id="helpBack">‹ ${c.back}</button></div>
        <header class="rules-header"><h1 class="rules-title">${privacy ? c.privacyTitle : c.title}</h1><p>${privacy ? c.privacyIntro : c.intro}</p></header>
        <article class="rules-content">${helpSectionsHtml(privacy ? c.data : c.questions, !privacy)}</article>
        <nav class="product-help-links" aria-label="${c.title}">
          <button type="button" class="btn-secondary" id="helpRelated">${privacy ? c.title : c.privacyTitle}</button>
          ${!privacy && isAuthenticated() && isWalletReady() ? `<button type="button" class="btn-secondary" id="helpAssistant">${c.assistant}</button>` : ''}
        </nav>
      </div>`;
    }, (root, params = {}) => {
      // Preserve the caller, including a read-only terms page. Links never
      // accept terms, request a secret, open a session or call a service.
      const allowed = ['welcome', 'main', 'settings', 'about-platform', 'rules'];
      const backTo = allowed.includes(params.backTo) ? params.backTo : 'about-platform';
      const backParams = params.backParams || {from: 'welcome'};
      root.querySelector('#helpBack').onclick = () => navigateTo(backTo, backParams);
      root.querySelector('#helpRelated').onclick = () => navigateTo(privacy ? 'help' : 'data-privacy', {backTo, backParams});
      const assistant = root.querySelector('#helpAssistant');
      if (assistant) assistant.onclick = () => navigateTo('ai-manager', {from: 'help', helpReturn: {backTo, backParams}});
    });
  }
}
