// Обновление сайта (15–16.11.2026, вариант владельца «окно в удобный момент»).
// - Проверка новой версии: при запуске, раз в 10 минут у видимой вкладки, при возврате на вкладку и при появлении сети.
// - Когда новая версия есть, окно на весь экран «Вышло обновление · Обновить» появляется в удобный момент:
//   при запуске, при переходе на другой экран, при возврате на вкладку. Посреди действия на экране его не показываем,
//   и никогда — пока идёт подпись или отправка операции. Закрыть окно нельзя, только обновить.
// - Само (без нажатия) — в первые 15 секунд после запуска или когда вкладка в фоне и кошелёк заблокирован.
// - Другие вкладки не мешают: фоновая перезагружается сама, видимая покажет то же окно (кнопка перезагружает страницу).
import {operationActive,onOperationsIdle} from './core/operation-guard.js';

const CHECK_MS = 10 * 60 * 1000;
const text = {
  ru: {title:'Вышло обновление', hint:'Обновите сайт, чтобы продолжить.', apply:'Обновить', wait:'Идёт операция…', applying:'Обновляем…'},
  en: {title:'Update available', hint:'Update the site to continue.', apply:'Update', wait:'Operation in progress…', applying:'Updating…'},
};
// Событие окна, которое страница отправляет при смене экрана (главное окно и разделы).
export const SCREEN_CHANGED = '4all-screen-changed';

export function createUpdater({language, wallet, now = () => performance.now()}) {
  let registration = null, waiting = null, accepted = false, autoTried = false, userActed = false, controlled = false;
  // ready: есть новая версия ('update') или она уже включилась в другой вкладке ('other'); shown: окно показано.
  let ready = null, shown = false, applying = false, offIdle = null, commitTimer = 0, overlay = null;
  const t = () => text[language() === 'en' ? 'en' : 'ru'];
  const idle = () => !operationActive() && !wallet.busy;

  function commit() {
    if (!waiting) return;
    accepted = true; applying = true; draw();
    wallet.prepareForUpdate?.();
    waiting.postMessage({type:'ACTIVATE_UPDATE', safe:true});
    // Браузер включает новую версию, когда догрузит текущие файлы. Если не вышло за 30 с — снова кнопка.
    clearTimeout(commitTimer);
    commitTimer = setTimeout(() => { if (accepted && applying) { accepted = false; applying = false; draw(); } }, 30000);
  }

  function apply() {
    if (applying) return;
    if (!idle()) { offIdle?.(); offIdle = onOperationsIdle(() => { offIdle?.(); offIdle = null; draw(); }); draw(); return; }
    if (ready === 'other') { location.reload(); return; }
    commit();
  }

  // Удобный момент: запуск, переход на другой экран, возврат на вкладку. Во время операции — ждём следующего.
  function moment() {
    if (!ready || shown || !idle() || document.hidden) return;
    shown = true; draw();
  }

  // Тихо: в первые 15 с после запуска, пока человек ничего не нажал; или в фоне при заблокированном кошельке.
  function silent() {
    if (!waiting || accepted || !idle() || !wallet.updateSafeOnLaunch()) return false;
    const launch = !autoTried && !userActed && now() < 15000;
    if (!launch && !document.hidden) return false;
    autoTried = true; commit(); return true;
  }

  function found() {
    waiting = navigator.serviceWorker.controller ? registration?.waiting || null : null;
    if (!waiting) return;
    if (silent()) return;
    if (!ready) ready = 'update';
    if (now() < 15000) moment(); // найдено при запуске — это и есть удобный момент
  }

  function check() { if (registration && !accepted) registration.update().catch(() => {}); }

  // Новая версия включилась (в этой или другой вкладке).
  function controllerChanged() {
    // Самый первый заход: сервис-воркер просто взял страницу под контроль — это не обновление.
    if (!controlled) { controlled = true; return; }
    if (accepted) { location.reload(); return; }
    if (document.hidden && idle()) { location.reload(); return; }
    waiting = null; ready = 'other'; draw();
  }

  function draw() {
    if (!shown) { if (overlay) overlay.hidden = true; return; }
    if (!overlay) {
      overlay = document.createElement('div'); overlay.className = 'update-overlay'; overlay.dataset.updateOverlay = '';
      overlay.setAttribute('role','alertdialog'); overlay.setAttribute('aria-modal','true');
      overlay.innerHTML = '<div class="update-overlay-card"><h2 class="update-overlay-title"></h2><p class="update-overlay-hint"></p><button type="button" class="update-overlay-apply"></button></div>';
      overlay.querySelector('.update-overlay-apply').onclick = () => apply();
      // Клики и клавиши не проходят к экрану под окном.
      for (const type of ['click','pointerdown','keydown']) overlay.addEventListener(type, event => { event.stopPropagation(); if (type === 'keydown' && event.key === 'Escape') event.preventDefault(); });
    }
    const s = t(), busy = !idle();
    overlay.hidden = false;
    overlay.querySelector('.update-overlay-title').textContent = s.title;
    overlay.querySelector('.update-overlay-hint').textContent = s.hint;
    const button = overlay.querySelector('.update-overlay-apply');
    button.textContent = applying ? s.applying : busy ? s.wait : s.apply;
    button.disabled = applying || busy;
    place();
    if (!button.disabled) button.focus({preventScroll:true});
  }

  // Модальные окна лежат поверх страницы, поэтому окно обновления кладём в самое верхнее открытое окно.
  function place() {
    if (!overlay || overlay.hidden) return;
    const host = [...document.querySelectorAll('dialog[open]')].at(-1) || document.body;
    if (overlay.parentNode !== host || host.lastElementChild !== overlay) host.append(overlay);
  }

  function start() {
    for (const type of ['pointerdown','keydown']) addEventListener(type, () => { userActed = true; }, {once:true, capture:true});
    new MutationObserver(place).observe(document.body, {childList:true, subtree:true, attributes:true, attributeFilter:['open']});
    addEventListener(SCREEN_CHANGED, moment);
    addEventListener('hashchange', moment);
    if (!('serviceWorker' in navigator)) return;
    controlled = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker.addEventListener('message', event => {
      if (event.data?.type === 'UPDATE_BLOCKED') { accepted = false; applying = false; draw(); }
    });
    navigator.serviceWorker.addEventListener('controllerchange', controllerChanged);
    navigator.serviceWorker.register('/sw.js').then(reg => {
      registration = reg; found();
      reg.addEventListener('updatefound', () => reg.installing?.addEventListener('statechange', found));
      setInterval(() => { if (!document.hidden) check(); }, CHECK_MS);
    }).catch(() => {});
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { moment(); check(); return; }
      if (ready === 'other' && idle()) { location.reload(); return; }
      silent();
    });
    addEventListener('online', check);
  }

  return {
    start, apply,
    // Вызывается при любом изменении на странице (например, сработала автоблокировка кошелька в фоне).
    refresh() { if (ready === 'other' && document.hidden && idle()) { location.reload(); return; } if (waiting && document.hidden) silent(); if (shown) draw(); },
    get ready() { return ready; },
    get shown() { return shown; },
  };
}
