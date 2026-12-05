// Product introduction is optional; terms are a separate required step.
import { registerScreen, navigateTo } from '../utils/router.js';
import { getLang } from '../utils/i18n.js';
import { onboardingText, aboutHtml } from '../utils/onboarding.js';
import { productHelp } from '../utils/product-help.js';
import QRCode from 'qrcode';

// Официальный кошелёк Acki Nacki владельца проекта (не кошелёк #4ALL).
const DONATE_ADDRESS = '84bb5b2fec770f0d56d5da4f74fc40d81a4b455c73049589e1024f97afb10557::84bb5b2fec770f0d56d5da4f74fc40d81a4b455c73049589e1024f97afb10557';
const donateText = lang => lang === 'ru'
  ? {title: 'Поддержать проект', hint: 'Переведите любую сумму на этот адрес из официального кошелька Acki Nacki — это поможет развитию #4ALL.', copy: 'Скопировать адрес', copied: 'Адрес скопирован'}
  : {title: 'Support the project', hint: 'Send any amount to this address from your official Acki Nacki wallet to support #4ALL.', copy: 'Copy address', copied: 'Address copied'};

export function initAboutPlatformScreen() {
  registerScreen('about-platform', () => {
    const c = onboardingText(getLang());
    const help = productHelp(getLang());
    return `<div class="rules-container">
      <div class="screen-nav"><button class="back-btn" type="button" id="btnAboutBack">‹ ${c.back}</button></div>
      <div class="rules-header about-header"><img class="about-brand-logo" src="/brand/4all-premarket-logo.png" alt="#4ALL" /><h1 class="rules-title">${c.about}</h1><p>${c.summary}</p></div>
      <article class="rules-content">${aboutHtml(getLang())}<nav class="product-help-links" aria-label="${help.title}"><button type="button" class="btn-secondary" id="aboutHelp">${help.title}</button><button type="button" class="btn-secondary" id="aboutPrivacy">${help.privacyTitle}</button></nav></article>
      <section class="about-donate" style="margin:16px var(--ui-page-pad,16px);padding:16px;border:1px solid #26333d;border-radius:14px;background:#121a21;text-align:center"><h2 style="font-size:17px;margin:0 0 6px">${donateText(getLang()).title}</h2><p style="color:#96a3ad;font-size:13px;margin:0 0 12px">${donateText(getLang()).hint}</p><canvas id="aboutDonateQr" style="display:block;margin:0 auto 12px;border-radius:12px"></canvas><div style="font-size:11px;color:#c4ced5;word-break:break-all;text-align:left;background:#0b1014;border:1px solid #26333d;border-radius:10px;padding:10px;margin-bottom:10px">${DONATE_ADDRESS}</div><button type="button" class="btn-secondary" id="aboutDonateCopy">${donateText(getLang()).copy}</button></section>
      <div class="rules-footer"><button class="btn-primary" type="button" id="btnGoToRules">${c.readTerms}</button></div>
    </div>`;
  }, (root, params) => {
    const origin = params?.from || 'main';
    for (const [id, screen] of [['aboutHelp', 'help'], ['aboutPrivacy', 'data-privacy']]) {
      root.querySelector('#' + id).onclick = () => navigateTo(screen, {backTo: 'about-platform', backParams: {from: origin}});
    }
    root.querySelector('#btnAboutBack').addEventListener('click', () => navigateTo(origin));
    QRCode.toCanvas(root.querySelector('#aboutDonateQr'), DONATE_ADDRESS, {width: 200, margin: 2}).catch(() => {});
    const copy = root.querySelector('#aboutDonateCopy');
    copy.onclick = () => navigator.clipboard.writeText(DONATE_ADDRESS).then(() => { copy.textContent = donateText(getLang()).copied; }).catch(() => {});
    root.querySelector('#btnGoToRules').addEventListener('click', () => navigateTo('rules', {
      readonly: origin !== 'welcome', backTo: 'about-platform', origin,
    }));
  });
}
