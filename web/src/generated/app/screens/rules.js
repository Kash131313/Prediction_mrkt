// Условия на сайте — только для чтения (открываются из «Настроек»).

import { registerScreen, navigateTo } from '../utils/router.js';
import { getLang } from '../utils/i18n.js';

import {TERMS_VERSION,onboardingText,termsHtml} from '../utils/onboarding.js';
import { productHelp } from '../utils/product-help.js';

export function installTerms({root, params = {}, navigateTo, document: doc = document}) {
  let alive = true;const busy = false;
  const current = () => alive && root.isConnected && doc.visibilityState !== 'hidden';
  const privacy = root.querySelector('#rulesPrivacy');
  if (privacy) privacy.onclick = () => {
    if (current() && !busy) navigateTo('data-privacy', {backTo: 'rules', backParams: params});
  };
  root.querySelector('#btnBack').addEventListener('click', () => {
    if (!current() || busy) return;
    const target = params.backTo || params.from || 'welcome';
    navigateTo(target, target === 'about-platform' ? {from: params.origin || 'main'} : {});
  });
  return {dispose() {alive = false;}};
}

export function initRulesScreen() {
  registerScreen('rules', params => {
    const c = onboardingText(getLang());
    const help = productHelp(getLang());
    return `<div class="rules-container">
      <div class="screen-nav"><button class="back-btn" type="button" id="btnBack">‹ ${c.back}</button></div>
      <div class="rules-header"><h1 class="rules-title">${c.terms}</h1><p>${c.edition}: ${TERMS_VERSION}</p></div>
      <article class="rules-content">${termsHtml(getLang())}<button type="button" class="btn-secondary" id="rulesPrivacy">${help.privacyTitle}</button></article>
    </div>`;
  }, (root, params) => {
    const controller = installTerms({root, params, navigateTo});
    return () => controller.dispose();
  });
}
