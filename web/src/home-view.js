// Главный экран после входа: баланс, дела пользователя, мои ставки, актуальные события.
// Только отображение: данные приходят из уже проверенных источников (reader, личный маркет, снимок событий).
import {formatUnits} from './core/bytes.js';
import {TOKENS} from './core/market.js';
import {eventPhase} from './core/native-market-view.js';
import {UI_STYLE, navHtml, balanceAmount} from './ui-kit.js';

const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
const DONE = new Set(['finished', 'refund']);

const TEXT = {
  ru: {
    balance: 'Баланс', topup: 'Пополнить', send: 'Отправить',
    offline: 'Нет связи с сетью. Данные могут быть устаревшими.', attention: 'Нужно ваше действие',
    myBets: 'Мои ставки', all: 'Все →', events: 'Актуальные события', loading: 'Загружаем…',
    noBets: 'Пока нет активных ставок. Выберите событие ниже.', noEvents: 'Сейчас нет открытых событий.',
    loadError: 'Не удалось загрузить. Потяните экран вниз, чтобы повторить.', inactive: 'Кошелёк ещё не активирован. Откройте «Кошелёк», чтобы завершить активацию.',
    claim: 'Забрать', open: 'Открыть', refund: 'Вернуть', win: 'Выигрыш', returnBet: 'Возврат ставки',
    announce: 'Объявите результат', invite: 'Приглашение в пари', event: 'событие', assistant: 'Помощник', help: 'Справка',
    notifications: 'Уведомления', language: 'Язык', betsOpen: 'Ставки открыты', betsClosed: 'Ставки закрыты',
    pool: 'Пул', bets: 'ставок', people: 'чел.', until: 'до', 
  },
  en: {
    balance: 'Balance', topup: 'Top up', send: 'Send',
    offline: 'No network connection. Data may be outdated.', attention: 'Needs your action',
    myBets: 'My bets', all: 'All →', events: 'Active events', loading: 'Loading…',
    noBets: 'No active bets yet. Pick an event below.', noEvents: 'No open events right now.',
    loadError: 'Could not load. Pull down to retry.', inactive: 'Wallet is not activated yet. Open “Wallet” to finish activation.',
    claim: 'Claim', open: 'Open', refund: 'Refund', win: 'Winnings', returnBet: 'Bet refund',
    announce: 'Announce the result', invite: 'Private bet invitation', event: 'event', assistant: 'Assistant', help: 'Help',
    notifications: 'Notifications', language: 'Language', betsOpen: 'Bets open', betsClosed: 'Bets closed',
    pool: 'Pool', bets: 'bets', people: 'people', until: 'until', 
  },
};
export const homeText = lang => TEXT[lang] || TEXT.ru;


export function homeHtml({lang, name, unread, logo = '/brand/4all-premarket-logo.png'}) {
  const s = homeText(lang);
  return `<style>${UI_STYLE}</style><div class="h4">
  <header class="h4-head">
    <img class="h4-logo" src="${esc(logo)}" alt="#4ALL">
    <button id="btnNotifications" class="h4-pill" type="button" aria-label="${s.notifications}">🔔<span id="notifBadge" class="h4-badge" ${unread ? '' : 'hidden'}>${unread}</span></button>
    <button id="homeLang" class="h4-pill" type="button" aria-label="${s.language}">${lang === 'en' ? 'EN' : 'RU'}</button>
  </header>
  <div class="main-content h4-main" id="mainContent">
    <div id="ptrIndicator" hidden></div>
    <div id="homeOffline" class="h4-warn" role="status" hidden>${s.offline}</div>
    <section id="homeActions" class="h4-card h4-attn" hidden></section>
    <div class="h4-pair">
    <section class="h4-card h4-balance">
      <div class="h4-muted">${s.balance} · ${esc(name)}</div>
      <div class="h4-bal">${Object.values(TOKENS).map(t => `<div><img class="h4-bal-icon" src="${t.icon}" alt=""><span class="h4-muted">${t.name}</span><strong id="homeBal${t.name}">—</strong></div>`).join('')}</div>
      <div class="h4-btns"><button id="homeTopup" class="h4-btn primary" type="button">${s.topup}</button><button id="homeSend" class="h4-btn" type="button">${s.send}</button></div>
    </section>
    <section class="h4-card">
      <div class="h4-row"><span class="h4-title">${s.myBets}</span><button id="homeAllBets" class="h4-link" type="button">${s.all}</button></div>
      <div id="homeBets" class="h4-muted" style="margin-top:6px">${s.loading}</div>
    </section>
    </div>
    <div class="h4-row"><span class="h4-title">${s.events}</span><button id="homeAllEvents" class="h4-link" type="button">${s.all}</button></div>
    <div id="homeEvents" class="h4-muted">${s.loading}</div>
    <div class="h4-links"><button id="btnAiManager" class="h4-pill" type="button">✦ ${s.assistant}</button><button id="btnSupport" class="h4-pill" type="button">📖 ${s.help}</button></div>
  </div>
  ${navHtml(lang, 'home')}
</div>`;
}

export function paintBalance(root, overview) {
  for (const t of Object.values(TOKENS)) {
    const node = root.querySelector('#homeBal' + t.name);
    if (node) node.textContent = overview?.balances ? balanceAmount(formatUnits(overview.balances[t.name.toLowerCase()], t.decimals)) : '—';
  }
}

// Выводит дела и ставки из личных данных маркета. Сумму выигрыша считает экран события.
export function homeTasks(data, now) {
  const byId = new Map(data.events.map(e => [e.id, e])), tasks = [], bets = [];
  const created = new Set(data.created), invited = new Set(data.invited), seen = new Set();
  for (const p of data.positions) {
    const event = byId.get(p.eventId);
    if (!event || !p.owned) continue;
    const phase = eventPhase(event, now);
    if (!DONE.has(phase)) { bets.push({event, position: p}); continue; }
    if (p.claimed || seen.has(event.id)) continue;
    if (phase === 'refund') { tasks.push({kind: 'refund', event}); seen.add(event.id); }
    else if (event.winner === p.outcome) { tasks.push({kind: 'win', event}); seen.add(event.id); }
  }
  for (const event of data.events) {
    const phase = eventPhase(event, now);
    if (created.has(event.id) && !event.isPrivate && phase === 'result') tasks.push({kind: 'announce', event});
    if (invited.has(event.id) && event.isPrivate && !event.inviteAccepted && phase === 'agreement') tasks.push({kind: 'invite', event});
  }
  return {tasks, bets};
}

export function paintPersonal(root, data, lang, now) {
  const s = homeText(lang), {tasks, bets} = homeTasks(data, now);
  const box = root.querySelector('#homeActions');
  const label = {win: [s.win, s.claim, true], refund: [s.returnBet, s.refund, true], announce: [s.announce, s.open, false], invite: [s.invite, s.open, false]};
  box.hidden = !tasks.length;
  box.innerHTML = tasks.length ? `<div class="h4-title" style="margin-bottom:4px">${s.attention}</div>` + tasks.map(task => {
    const [title, action, primary] = label[task.kind];
    return `<div class="h4-item"><div class="h4-item-text">${title}<br><span class="h4-muted">${s.event} #${esc(task.event.id)} · ${esc(task.event.title)}</span></div><button class="h4-btn small${primary ? ' primary' : ''}" type="button" data-event="${esc(task.event.id)}">${action}</button></div>`;
  }).join('') : '';
  const list = root.querySelector('#homeBets');
  list.className = bets.length ? '' : 'h4-muted';
  list.style.marginTop = '6px';
  list.innerHTML = bets.length ? bets.slice(0, 3).map(({event, position}) => {
    const token = TOKENS[event.tokenId], outcome = event.outcomes?.find(o => o.index === position.outcome)?.name || '#' + position.outcome;
    return `<button class="h4-item h4-ev" type="button" data-event="${esc(event.id)}" style="background:none;border-left:0;border-right:0;border-bottom:0"><span class="h4-item-text"><span lang="en">${esc(event.title)}</span><br><span class="h4-muted" lang="en">${esc(outcome)}</span></span><span style="white-space:nowrap">${esc(position.amount)} ${token?.name || ''}</span></button>`;
  }).join('') : s.noBets;
}

export function paintPersonalError(root, lang, reason = 'loadError') {
  const node = root.querySelector('#homeBets');
  if (node) { node.className = 'h4-muted'; node.textContent = homeText(lang)[reason]; }
}

export function paintEvents(root, events, lang, now, {limit = 3, counts = {}, locale = lang === 'en' ? 'en-US' : 'ru-RU'} = {}) {
  const s = homeText(lang), box = root.querySelector('#homeEvents');
  if (!box) return;
  const open = events.filter(e => !DONE.has(eventPhase(e, now))).slice(0, limit);
  box.className = open.length ? '' : 'h4-muted';
  box.className = open.length ? 'h4-events' : 'h4-muted';
  box.style.cssText = '';
  box.innerHTML = open.length ? open.map(e => {
    const token = TOKENS[e.tokenId], betting = eventPhase(e, now) === 'betting';
    const date = new Date(e.bettingDeadline * 1000).toLocaleDateString(locale, {day: 'numeric', month: 'short'});
    // Пока ставки открыты, по исходам не показываем ни суммы, ни число людей — только общий пул и участников.
    const people = betting ? [] : counts[e.id]?.outcomes || [], total = counts[e.id]?.total;
    const outs = (e.outcomes || []).map((o, i) => `<div class="h4-out">${esc(o.name)}${Number.isInteger(people[i]) ? ' · ' + people[i] + ' ' + s.people : ''}</div>`).join('');
    const crowd = Number.isInteger(total) ? `${total} ${s.people}` : `${e.betCount} ${s.bets}`;
    return `<button class="h4-card h4-ev" type="button" data-event="${esc(e.id)}"><div class="h4-row"><span class="h4-tag${betting ? '' : ' closed'}">${betting ? s.betsOpen : s.betsClosed}</span><span class="h4-muted">${token?.name || ''}</span></div><div class="h4-ev-title" lang="en">${esc(e.title)}</div><div class="h4-muted">${s.pool} ${esc(e.totalPool)} ${token?.name || ''} · ${crowd}${betting ? ` · ${s.until} ${esc(date)}` : ''}</div>${outs ? `<div class="h4-outs">${outs}</div>` : ''}</button>`;
  }).join('') : s.noEvents;
}
