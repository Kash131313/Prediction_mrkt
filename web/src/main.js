import {marketCardPhase} from './generated/app/utils/market-catalog.js';
import {mountGuestMarket} from './guest-market-ui.js';
import {EventsClient} from './core/events-client.js';

import './style.css';
import { createWalletUI } from './wallet-ui.js';
import { createCatalogView } from './core/native-market-view.js';
import { publicEventUrl } from './core/app-navigation.js';
import { checkDeviceClock, clockWrong, clockMessage, onClockChange } from './core/device-clock.js';
import { refreshLikes, onCommunity } from './core/community.js';
import { createUpdater } from './update-ui.js';

const translations = {
  ru: { introTitle:'Рынок прогнозов на блокчейне Acki Nacki', introText:'Делайте ставки на события и зарабатывайте на своих.', introSteps:['Создайте кошелёк','Пополните его переводом с официального кошелька Acki Nacki','Ставьте или создайте своё событие'], introCreate:'Создать кошелёк', introHave:'У меня уже есть кошелёк', signIn:'Войти', eventsTitle:'Актуальные события', createPrivate:'Частное пари', createEvent: 'Создать событие', bet: 'Сделать ставку', connectBet: 'Подключить кошелёк для ставки', title: 'Маркет', search: 'Поиск событий', all: 'Актуальные события', open: 'Ставки открыты', closed: 'Ставки закрыты', done: 'Завершённые',
    loading: 'Загружаем события…', error: 'Не удалось обновить события. Последние загруженные данные сохранены.',
    retry: 'Повторить', empty: 'Событий по вашему запросу нет.', details: 'Открыть условия →', back: '← События',
    pool: 'Общий пул', bets: 'Ставок', betting: 'Приём ставок до', deadline: 'Срок события', source: 'Источник результата',
    conditions: 'Правило определения результата', outcomes: 'Исходы', result: 'Результат', share: 'Поделиться', copy: 'Скопировать ссылку', copied: 'Ссылка скопирована',
    invalid: 'Событие недоступно в публичном каталоге.', guest: 'Гостевой просмотр',
    refund: 'Возврат', statuses: ['','Открыто','Ожидаем соперника','Проверка результата','Спор','Завершено','Отменено','Заморожено'],
    people: 'чел.', install: 'Приложение', close: 'Закрыть',
  },
  en: { introTitle:'Prediction market on the Acki Nacki blockchain', introText:'Bet on events and earn from your own events.', introSteps:['Create a wallet','Top it up from your official Acki Nacki wallet','Bet or create your own event'], introCreate:'Create wallet', introHave:'I already have a wallet', signIn:'Sign in', eventsTitle:'Active events', createPrivate:'Private bet', createEvent: 'Create event', bet: 'Place bet', connectBet: 'Connect wallet to bet', title: 'Market', search: 'Search events', all: 'Active events', open: 'Bets open', closed: 'Bets closed', done: 'Completed',
    loading: 'Loading events…', error: 'Could not refresh events. Previously loaded data is preserved.',
    retry: 'Retry', empty: 'No events match your search.', details: 'View conditions →', back: '← Events',
    pool: 'Total pool', bets: 'Bets', betting: 'Betting closes', deadline: 'Event deadline', source: 'Result source',
    conditions: 'Result conditions', outcomes: 'Outcomes', result: 'Result', share: 'Share', copy: 'Copy link', copied: 'Link copied',
    invalid: 'This event is not available in the public catalog.', guest: 'Guest view',
    refund: 'Refund', statuses: ['','Open','Awaiting opponent','Result review','Disputed','Completed','Cancelled','Frozen'],
    people: 'people', install: 'Application', close: 'Close',
  },
};
let lang; try { lang = localStorage.getItem('4all.web.language'); } catch {}
if (!translations[lang]) lang = 'ru';
let catalogStarted=false;
let events = [], loading = false, failed = false, filter = '', search = '', installPrompt;
let installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let disposeGuestEvents;const guestEvents=new EventsClient();let guestRevision=null,guestCounts={},guestRefreshQueued=false,guestFresh=false;
const app = document.querySelector('#app');
const detailId = () => /^#\/event\/([1-9]\d*)$/.exec(location.hash)?.[1];
let updater;
const wallet = createWalletUI(() => lang, () => render(), next => {lang=next;try{localStorage.setItem('4all.web.language',lang);}catch{}render();}, () => Boolean(detailId()));
const guestMarketVisible = () => !wallet.saved || Boolean(detailId());
updater = createUpdater({ language: () => lang, wallet });
// The only interpolated content is escaped; chain text is never interpreted as HTML.
const e = value => String(value).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' })[ch]);
const t = () => translations[lang];
// Подсказка по установке для браузера человека (Chrome/Edge/Android ставят в один клик через
// beforeinstallprompt; Safari и Firefox такого сайтам не позволяют — только вручную).
function installHelp(language) {
  const ua = navigator.userAgent, en = language === 'en';
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const otherIos = /CriOS|FxiOS|EdgiOS|YaBrowser|OPiOS/.test(ua);
  if (ios && !otherIos) return en ? 'Tap Share (the square with an arrow) at the bottom of Safari, then “Add to Home Screen”.'
    : 'Нажмите «Поделиться» (квадрат со стрелкой) внизу Safari, затем «На экран „Домой“».';
  if (ios) return en ? 'Tap Share, then “Add to Home Screen”. If there is no such item, open app.4all.website in Safari.'
    : 'Нажмите «Поделиться», затем «На экран „Домой“». Если такого пункта нет — откройте app.4all.website в Safari.';
  if (/Firefox/.test(ua)) return /Android/.test(ua)
    ? (en ? 'Open the Firefox menu ⋮ and choose “Install” or “Add to Home screen”.' : 'Откройте меню Firefox ⋮ и выберите «Установить» или «Добавить на главный экран».')
    : (en ? 'Firefox on a computer cannot install sites as apps. Open app.4all.website in Chrome or Edge and press “App”.' : 'Firefox на компьютере не умеет устанавливать сайты как приложения. Откройте app.4all.website в Chrome или Edge и нажмите «Приложение».');
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|YaBrowser|OPR/.test(ua))
    return en ? 'In the Safari menu choose File → “Add to Dock”.' : 'В меню Safari выберите «Файл» → «Добавить в Dock».';
  return en ? 'Open the browser menu ⋮ and choose “Install app” or “Add to Home screen”. If there is no such item yet, stay on the site for half a minute and press “App” again.'
    : 'Откройте меню браузера ⋮ и выберите «Установить приложение» или «Добавить на главный экран». Если пункта пока нет — побудьте на сайте полминуты и снова нажмите «Приложение».';
}
const selectCatalog = createCatalogView();
let guestThresholds;const savedPublic=guestEvents.cachedPublic;if(savedPublic){events=savedPublic.catalog.events;guestThresholds=savedPublic.catalog.thresholds;guestCounts=savedPublic.counts||{};guestRevision=savedPublic.revision;}
function drawGuestMarket(){
 const host=app.querySelector('#catalog-results');if(!host)return;const id=detailId(),event=id?events.find(e=>e.id===id):null;
 mountGuestMarket(host,{events:selectCatalog(events,{filter,search},Math.floor(Date.now()/1000)),event,counts:id?guestCounts[id]||null:null,language:lang,thresholds:guestThresholds,loading:loading||failed&&!events.length,onOpen:id=>{location.hash='/event/'+id;},onBack:()=>{location.hash='/';if(wallet.saved)void wallet.open('market-main');},onConnect:()=>wallet.open('wallet-dashboard'),onShare:async()=>{const url=publicEventUrl(id);try{if(navigator.share)await navigator.share({title:event.title||'#4ALL',url});else await navigator.clipboard.writeText(url);}catch{}}});
}
function render() {
  const showGuestMarket = guestMarketVisible();
  if(wallet.ready&&showGuestMarket&&!catalogStarted){catalogStarted=true;disposeGuestEvents=guestEvents.subscribe(state=>{if(state.disconnected)guestFresh=false;if(typeof state.fresh==='boolean')guestFresh=state.fresh;const hint=app.querySelector('#load-status');if(hint&&events.length){hint.hidden=guestFresh;hint.textContent=lang==='en'?'Checking event updates…':'Проверяем актуальность событий…';}if(state.changed||state.reconnected||state.restored||state.retry)void refresh();});queueMicrotask(()=>void refresh());}if(!showGuestMarket&&disposeGuestEvents){controller?.abort();disposeGuestEvents();disposeGuestEvents=null;guestEvents.close();catalogStarted=false;}
  updater?.refresh();
  if(!wallet.ready||!showGuestMarket&&!wallet.catalogVisible){
    app.innerHTML=wallet.ready?`<div class="layout"><button id="resume-wallet">${lang==='en'?'Open application':'Открыть приложение'}</button></div>`:`<div class="layout" role="status">${wallet.bootError?(lang==='en'?'Could not read local wallet access.':'Не удалось прочитать сохранённый доступ к кошельку.'):(lang==='en'?'Checking local access…':'Проверяем локальный доступ…')}${wallet.bootError?'<button id="retry-access">'+(lang==='en'?'Retry':'Повторить')+'</button>':''}</div>`;
    app.querySelector('#resume-wallet')?.addEventListener('click',()=>wallet.open());app.querySelector('#retry-access')?.addEventListener('click',wallet.restoreAccess);return;
  }
  const focused = document.activeElement?.id;
  const selection = focused === 'search' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
  document.documentElement.lang = lang;
  const id = detailId(), event = events.find(item => item.id === id);
  app.innerHTML = `<div class="layout"><header><a href="#/" aria-label="#4ALL"><img class="logo" src="/brand/logo.png" alt="#4ALL PreMarket"></a>
    <div class="header-tools"><button id="wallet-open" class="primary">${wallet.connected?(lang==='en'?'Wallet':'Кошелёк'):t().signIn}</button><select id="language" aria-label="Language"><option value="ru" ${lang === 'ru' ? 'selected' : ''}>RU</option><option value="en" ${lang === 'en' ? 'selected' : ''}>EN</option></select>
    <button id="install" ${installed ? 'hidden' : ''}>${t().install}</button></div></header>
    <div class="message form-error" role="alert" ${clockWrong() ? '' : 'hidden'}>${clockWrong() ? e(clockMessage(lang)) : ''}</div>
    <div id="load-status" role="status" class="message" ${!events.length&&(loading||failed) || events.length&&!guestFresh ? '' : 'hidden'}>${events.length?(lang==='en'?'Checking event updates…':'Проверяем актуальность событий…'):t().loading}</div>
    ${id ? event ? `<div id="catalog-results"></div>` : !loading&&!failed&&guestRevision ? `<p class="message">${t().invalid}</p>` : '' : `${wallet.connected?'':`<section class="intro"><div class="intro-head"><h2>${t().introTitle}</h2><p>${t().introText}</p><div class="intro-actions"><button id="intro-create" class="primary intro-main">${t().introCreate}</button><button id="intro-have" class="intro-link">${t().introHave}</button></div></div><ol>${t().introSteps.map(step=>`<li>${e(step)}</li>`).join('')}</ol></section>`}<div class="catalog-bar"><div class="toolbar">${wallet.connected?`<button id="app-home">← ${lang==='en'?'Menu':'Меню'}</button>`:''}<h1>${wallet.connected?t().title:t().eventsTitle}</h1>${wallet.connected ? `<button id="create-event" class="primary">${t().createEvent}</button><button id="create-private">${t().createPrivate}</button>` : ''}</div>
    <div class="filters"><input class="search" id="search" type="search" placeholder="${t().search}" aria-label="${t().search}" value="${e(search)}">
    <select id="filter" aria-label="${t().title}"><option value="">${t().all}</option><option value="open" ${filter === 'open' ? 'selected' : ''}>${t().open}</option><option value="closed" ${filter === 'closed' ? 'selected' : ''}>${t().closed}</option><option value="done" ${filter === 'done' ? 'selected' : ''}>${t().done}</option><option value="liked" ${filter === 'liked' ? 'selected' : ''}>${lang === 'en' ? '❤ Top' : '❤ Топ'}</option></select></div></div>
    <div id="catalog-results"></div>`}
    </div>`;
  app.querySelector('#language').onchange = event => { lang = event.target.value; try { localStorage.setItem('4all.web.language', lang); } catch {} render(); };
  app.querySelector('#wallet-open').onclick = ()=>wallet.open('wallet-dashboard');
  app.querySelector('#intro-create')?.addEventListener('click',()=>wallet.create());
  app.querySelector('#intro-have')?.addEventListener('click',()=>wallet.restore());
  app.querySelector('#app-home')?.addEventListener('click',wallet.home);

  app.querySelector('#create-event')?.addEventListener('click',wallet.createEvent);
  app.querySelector('#create-private')?.addEventListener('click',wallet.createPrivateBet);
  app.querySelector('#place-bet')?.addEventListener('click', () => wallet.bet(id));
  app.querySelector('#search')?.addEventListener('input', event => {
    search = event.target.value;
      drawGuestMarket();
  });
  app.querySelector('#filter')?.addEventListener('change', event => { filter = event.target.value; render(); });
  app.querySelector('#install').onclick = async () => {
    if (installPrompt) { await installPrompt.prompt(); installPrompt = null; render(); }
    else {
      const dialog = document.createElement('dialog');
      const message = document.createElement('p'); message.textContent = installHelp(lang);
      const close = document.createElement('button'); close.textContent = t().close;
      dialog.append(message, close); document.body.append(dialog);
      close.onclick = () => dialog.close(); dialog.onclose = () => dialog.remove(); dialog.showModal();
    }
  };
  app.querySelector('#share')?.addEventListener('click', async clickEvent => {
    const url = publicEventUrl(id);
    try { if (navigator.share) await navigator.share({ title: event.title || '#4ALL', url });
      else { await navigator.clipboard.writeText(url); clickEvent.target.textContent = t().copied; } } catch {}
  });
  drawGuestMarket();

  if (selection) { const input = app.querySelector('#search'); input?.focus(); input?.setSelectionRange(...selection); }
}
let controller;
async function refresh() {
  if(loading){guestRefreshQueued=true;return;}if(!wallet.ready||!guestMarketVisible())return;
  const wasFailed=failed;let changed=false;loading = true; failed = false; controller = new AbortController(); if(!events.length)render();
  try {
    const next=await guestEvents.publicRead({signal:controller.signal});guestFresh=next.fresh;
    if(guestRevision!==next.revision){events=next.catalog.events;guestThresholds=next.catalog.thresholds;guestCounts=next.counts;guestRevision=next.revision;changed=true;}

  } catch (error) {
    if (error.name !== 'AbortError') {
      failed = true;guestFresh=false;
      const safeCodes = ['CHAIN_NETWORK','CHAIN_QUERY_FAILED','CHAIN_TIMEOUT','CHAIN_CLOSED','CHAIN_WORKER_FAILED','ACCOUNT_NOT_FOUND'];
      console.warn('PUBLIC_READ_FAILED', safeCodes.includes(error.message) ? error.message : error.name === 'TimeoutError' ? 'NETWORK_TIMEOUT' : 'PUBLIC_READ_VALIDATION');
    }
  }
  finally { loading = false;if(events.length&&app.querySelector('#catalog-results')){if(changed)drawGuestMarket();const status=app.querySelector('#load-status');if(status){status.hidden=guestFresh;status.textContent=lang==='en'?'Checking event updates…':'Проверяем актуальность событий…';}}else if(changed||wasFailed!==failed||!events.length)render();if(guestRefreshQueued){guestRefreshQueued=false;void refresh();} }
}
window.addEventListener('hashchange', render);
window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); installPrompt = event; render(); });
window.addEventListener('appinstalled', () => { installed = true; installPrompt = null; render(); });
window.addEventListener('online', () => void refresh());
// Часы сверяются при запуске и при каждом возврате на сайт: исправил время — предупреждение исчезнет само.
onClockChange(() => render());void checkDeviceClock();
// Лайки событий: числа видны и гостям; ♡ у гостя открывает вход в кошелёк.
onCommunity(() => drawGuestMarket());void refreshLikes();
setInterval(() => { if (!document.hidden && guestMarketVisible()) void refreshLikes(); }, 60000);
app.addEventListener('click', event => { if (!event.composedPath().some(node => node?.dataset?.guestLike)) return; event.stopPropagation(); event.preventDefault(); wallet.open(); }, true);
document.addEventListener('visibilitychange', () => { if (!document.hidden) { void refresh(); void checkDeviceClock(); } });
let guestClockKey='';setInterval(()=>{if(document.hidden||!guestMarketVisible()||!events.length)return;const key=JSON.stringify([Math.floor(Date.now()/60000),events.map(e=>[e.id,marketCardPhase(e.model,Math.floor(Date.now()/1000))])]);if(key!==guestClockKey){guestClockKey=key;drawGuestMarket();}},1000);
window.addEventListener('pageshow',event=>{if(event.persisted){disposeGuestEvents?.();disposeGuestEvents=null;catalogStarted=false;render();}});
window.addEventListener('pagehide', () => { controller?.abort(); guestEvents.close(); });
render();
// Обновление сайта: проверка и окно «Вышло обновление» в удобный момент — src/update-ui.js.
if (import.meta.env.PROD) updater.start();
