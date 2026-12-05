import {openSecondaryHistory} from './secondary-history-ui.js';
import { openSecondaryMarket } from './secondary-market-ui.js';
import { TOKENS, safeSource } from './core/market.js';
import { openMarketAction } from './market-action-ui.js';
import { openMarketSettlement } from './market-settlement-ui.js';
import { personalRowMatches, personalStatusChoices, nativeMarketEvent } from './core/native-market-view.js';
import { publicationAvailable } from './generated/native/market-publication.js';

const strings = {
  ru: { title: 'Профиль', positions: 'Мои позиции', created: 'Мои события', invitations: 'Входящие приглашения', history: 'История событий',
    close: 'Закрыть', back: 'Назад', wallet: 'Кошелёк', refresh: 'Обновить', loading: 'Проверяем данные в сети…',
    error: 'Не удалось обновить данные. Последние подтверждённые значения сохранены. Повторите обновление.',
    initialError: 'Не удалось загрузить данные. Повторите обновление.',
    rating: 'Рейтинг', search: 'Поиск по названию или #ID', filter: 'Статус', empty: 'Записей по выбранным условиям нет.',
    stats: { eventsTotal: 'Создано событий', eventsResolved: 'Завершено', eventsCancelled: 'Отменено', eventsTimedOut: 'Истёк срок', eventsDisputed: 'Споров' },
    all: 'Все', active: 'В процессе', finished: 'Завершены', refund: 'Возврат', cooling: 'Проверка результата', disputed: 'Споры', frozen: 'Заморожены', sold: 'Проданные',
    statuses: ['', 'Открыто', 'Ожидаем соперника', 'Проверка результата', 'Спор', 'Завершено', 'Отменено', 'Заморожено'],
    owned: 'У вас', listed: 'На продаже', claimed: 'Расчёт завершён', soldLabel: 'Продана', amount: 'Объём позиции', price: 'Цена предложения',
    outcome: 'Исход', open: 'Открыть условия', conditions: 'Правило определения результата', source: 'Источник результата', pool: 'Общий пул',
    deadline: 'Срок события', betting: 'Приём ставок до', private: 'Частное событие', creator: 'Создатель', result: 'Результат',
    blocked: 'Доступ к действиям маркета ограничен', until: 'До', permanent: 'Постоянное ограничение',
  },
  en: { title: 'Profile', positions: 'My positions', created: 'My events', invitations: 'Incoming invitations', history: 'Event history',
    close: 'Close', back: 'Back', wallet: 'Wallet', refresh: 'Refresh', loading: 'Checking network data…',
    error: 'Could not refresh data. Previously confirmed values are preserved. Try refreshing again.',
    initialError: 'Could not load data. Try refreshing again.',
    rating: 'Rating', search: 'Search by title or #ID', filter: 'Status', empty: 'No records match these conditions.',
    stats: { eventsTotal: 'Events created', eventsResolved: 'Completed', eventsCancelled: 'Cancelled', eventsTimedOut: 'Timed out', eventsDisputed: 'Disputes' },
    all: 'All', active: 'In progress', finished: 'Completed', refund: 'Refund', cooling: 'Result review', disputed: 'Disputes', frozen: 'Frozen', sold: 'Sold',
    statuses: ['', 'Open', 'Awaiting opponent', 'Result review', 'Disputed', 'Completed', 'Cancelled', 'Frozen'],
    owned: 'Owned', listed: 'For sale', claimed: 'Settled', soldLabel: 'Sold', amount: 'Position amount', price: 'Listing price',
    outcome: 'Outcome', open: 'View conditions', conditions: 'Result conditions', source: 'Result source', pool: 'Total pool',
    deadline: 'Event deadline', betting: 'Betting closes', private: 'Private event', creator: 'Creator', result: 'Result',
    blocked: 'Market actions are restricted', until: 'Until', permanent: 'Permanent restriction',
  },
};
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function personalRows(data, section, { query = '', status = 'all' } = {}) {
  if (!['positions', 'created', 'invitations', 'history'].includes(section)) throw new Error('INVALID_PERSONAL_SECTION');
  const events = new Map(data.events.map(event => [event.id, event])), created = new Set(data.created), invited = new Set(data.invited);
  const byEvent = new Map();
  for (const position of data.positions) { if (!byEvent.has(position.eventId)) byEvent.set(position.eventId, []); byEvent.get(position.eventId).push(position); }
  let rows;
  if (section === 'positions') rows = data.positions.filter(p => p.owned).map(position => ({ event: events.get(position.eventId), positions: [position] }));
  else rows = data.events.filter(event => section === 'created' ? created.has(event.id)
    : section === 'invitations' ? invited.has(event.id) && event.isPrivate && !event.inviteAccepted && event.status === 2
      : section === 'history' && (created.has(event.id) || byEvent.has(event.id))
        && ([5, 6].includes(event.status) || byEvent.get(event.id)?.some(p => !p.owned)))
    .map(event => ({ event, positions: byEvent.get(event.id) || [] }));
  return rows.filter(({ event, positions }) => {
    if (!event) throw new Error('INVALID_PERSONAL_POSITION');
    return personalRowMatches(event, positions, { query, status });
  });
}

export function openMarketProfile({ service, actions, session, language, onBack }) {
  const s = strings[language] || strings.ru, access = session.actionSignal, controller = new AbortController();
  if (!session.identity || access.aborted) throw new Error('SESSION_CHANGED');
  const dialog = document.createElement('dialog'); dialog.className = 'wallet-dialog market-profile-dialog';
  let data = null, loading = false, failed = false, section = 'profile', selected = null, disposed = false, progress = '';
  const filters = Object.fromEntries(['positions', 'created', 'invitations', 'history'].map(key => [key, { query: '', status: 'all' }]));
  const button = (id, label, primary = false) => `<button type="button" id="${id}" class="${primary ? 'primary' : ''}">${escape(label)}</button>`;
  const date = value => value ? new Date(value * 1000).toLocaleString(language === 'ru' ? 'ru-RU' : 'en-GB') : '—';
  const token = event => `<span class="token"><img src="${TOKENS[event.tokenId].icon}" alt="">${TOKENS[event.tokenId].name}</span>`;
  const status = event => event.refundable ? s.refund : s.statuses[event.status];
  function positionText(position, event) {
    const tokenName = TOKENS[event.tokenId].name;
    return `<div class="personal-position"><strong>${escape(!position.owned ? s.soldLabel : position.claimed ? s.claimed : position.listed ? s.listed : s.owned)}</strong>
      <p>${s.outcome}: ${escape(event.outcomes.find(o => o.index === position.outcome).name)}</p>
      <p>${s.amount}: <span translate="no">${escape(position.amount)} ${tokenName}</span></p>
      ${actions&&position.owned&&!position.claimed&&position.poolKind===2?`<div class="wallet-actions">${position.listed?`<button data-secondary-action="listing-edit" data-bet="${position.betId}" data-event="${event.id}">${language==='en'?'Change price':'Изменить цену'}</button><button data-secondary-action="listing-cancel" data-bet="${position.betId}" data-event="${event.id}">${language==='en'?'Remove from sale':'Снять с продажи'}</button>`:event.status===1&&event.deadline>Date.now()/1000?`<button data-secondary-action="listing-create" data-bet="${position.betId}" data-event="${event.id}">${language==='en'?'Sell position':'Выставить на продажу'}</button>`:''}</div>`:''}
      ${position.listed && position.owned ? `<p>${s.price}: ${escape(position.askPrice)} ${tokenName}</p>` : ''}</div>`;
  }
  function list() {
    const target = dialog.querySelector('#personal-records'); if (!target || !data) return;
    const rows = personalRows(data, section, filters[section]);
    target.innerHTML = rows.map(({ event, positions }) => `<article class="card"><div class="card-top"><span class="status">${escape(status(event))}</span>${token(event)}</div>
      <h2>${escape(event.title)}</h2><p class="muted small">#${event.id}${event.isPrivate ? ' · ' + s.private : ''}</p>
      ${positions.map(p => positionText(p, event)).join('')}${button('personal-event-' + event.id + '-' + (positions[0]?.betId || '0'), s.open)}</article>`).join('') || `<p role="status">${s.empty}</p>`;
    target.querySelectorAll('[id^=personal-event-]').forEach((element, index) => { element.onclick = () => { selected = rows[index].event.id; render(); }; });
    bindSecondary(target);
  }
  function bindSecondary(root){root.querySelectorAll('[data-secondary-action]').forEach(b=>b.onclick=()=>openMarketAction({service:actions,session,language,eventId:b.dataset.event,positionId:b.dataset.bet,action:b.dataset.secondaryAction,onDone:()=>{if(!disposed)void refresh();}}));}
  function render() {
    if (disposed || !dialog.open) return;
    const focus = document.activeElement?.id, selection = focus === 'personal-search' ? [document.activeElement.selectionStart, document.activeElement.selectionEnd] : null;
    const event = selected && data?.events.find(event => event.id === selected), profile = data?.profile;
    let body = '';
    if (event) {
      const source = safeSource(event.source);
      const canPublish=publicationAvailable(nativeMarketEvent(event),event.creator!==event.opponent&&(event.creator===data.wallet||event.opponent===data.wallet),event.creator===data.wallet,Math.floor(Date.now()/1000));
      body = `<article class="card"><div class="card-top"><span class="status">${escape(status(event))}</span>${token(event)}</div><h1>${escape(event.title)}</h1>
        <p class="small muted">#${event.id}${event.isPrivate ? ' · ' + s.private : ''}</p><p>${s.pool}: ${escape(event.totalPool)} ${TOKENS[event.tokenId].name}</p>
        <dl><dt>${s.betting}</dt><dd>${escape(date(event.bettingDeadline))}</dd><dt>${s.deadline}</dt><dd>${escape(date(event.deadline))}</dd></dl>
        ${event.status === 5 && event.winner > 0 ? `<h2>${s.result}: ${escape(event.outcomes.find(o => o.index === event.winner).name)}</h2>` : ''}
        <h2>${s.conditions}</h2><p class="original">${escape(event.conditions)}</p><h2>${s.source}</h2><p class="original">${source ? `<a href="${escape(source)}" target="_blank" rel="noopener noreferrer">${escape(event.source)}</a>` : escape(event.source)}</p>
        <div class="outcomes">${event.outcomes.map(outcome => `<div class="outcome"><strong>${escape(outcome.name)}</strong><p>${escape(outcome.pool)} ${TOKENS[event.tokenId].name}</p></div>`).join('')}</div>
        ${(data.positions.filter(p => p.eventId === event.id)).map(p => positionText(p, event)).join('')}
        ${service.settlement?button('personal-settlement',language==='en'?'Check result and payout':'Проверить результат и выплату'):''}
        ${actions&&canPublish?button('personal-publish',language==='en'?'Agree to publication':'Согласиться на публикацию',true):''}
        ${actions && event.isPrivate && !event.inviteAccepted && event.status === 2 && event.opponent === data.wallet
          ? `<div class="wallet-actions">${!event.isPublished && event.creator !== data.wallet && event.bettingDeadline > Date.now() / 1000
            ? button('personal-accept', language === 'en' ? 'Accept invitation' : 'Принять приглашение', true) : ''}
            ${button('personal-decline', language === 'en' ? 'Decline invitation' : 'Отклонить приглашение')}</div>` : ''}</article>`;
    } else if (profile && section === 'profile') {
      body = `<section class="card"><h2 translate="no">${escape(data.name)}</h2><p class="wallet-address" translate="no">${escape(data.wallet)}</p>
        <p class="personal-rating">${s.rating}: <strong translate="no">${profile.rating}/1000</strong></p>
        <dl>${Object.entries(s.stats).map(([key, label]) => `<dt>${label}</dt><dd>${profile[key]}</dd>`).join('')}</dl>
        ${profile.permanentBan || profile.tempBanUntil > Date.now() / 1000 ? `<p class="error">${s.blocked}: ${profile.permanentBan ? s.permanent : s.until + ' ' + escape(date(profile.tempBanUntil))}</p>` : ''}</section>
        <div class="wallet-actions personal-menu">${['positions', 'created', 'invitations', 'history'].map(key => button('personal-' + key, s[key])).join('')}</div>`;
    } else if (data && section !== 'profile') {
      const filter = filters[section], choices = personalStatusChoices(section);
      body = `<div class="filters personal-filters"><div class="personal-field"><label for="personal-search">${s.search}</label><input id="personal-search" type="search" value="${escape(filter.query)}"></div>
        <div class="personal-field"><label for="personal-filter">${s.filter}</label><select id="personal-filter">${choices.map(key => `<option value="${key}" ${filter.status === key ? 'selected' : ''}>${s[key]}</option>`).join('')}</select></div></div><div id="personal-records" class="grid"></div>`;
    }
    dialog.innerHTML = `<div class="wallet-heading"><h2>${escape(selected ? s.open : s[section] || s.title)}</h2>${button('personal-close', '×')}</div>
      <div class="toolbar">${button('personal-back', section === 'profile' && !selected ? s.wallet : s.back)}${button('personal-refresh', s.refresh)}</div>
      ${service.trades?button('personal-trades',language==='en'?'Trade history':'История сделок'):''}
      ${service.offers ? button('personal-offers',language==='en'?'Positions for sale':'Позиции на продаже') : ''}
      ${actions ? button('personal-operations', language === 'en' ? 'Market operations' : 'Операции маркета') : ''}
      ${loading ? `<p class="muted small" role="status">${s.loading}${escape(progress)}</p>` : ''}${failed ? `<p class="error" role="alert">${data ? s.error : s.initialError}</p>` : ''}${body}`;
    dialog.querySelector('#personal-close').setAttribute('aria-label', s.close);
    dialog.querySelector('#personal-close').onclick = () => dialog.close();
    dialog.querySelector('#personal-back').onclick = () => { if (selected) selected = null; else if (section !== 'profile') section = 'profile'; else { dialog.close(); onBack?.(); return; } render(); };
    dialog.querySelector('#personal-refresh').disabled = loading; dialog.querySelector('#personal-refresh').onclick = () => void refresh();
    const action = options => openMarketAction({ service: actions, session, language, ...options, onDone: () => { if (!disposed) void refresh(); } });
    dialog.querySelector('#personal-trades')?.addEventListener('click',()=>openSecondaryHistory({service,session,language,onOpenEvent:id=>{if(disposed)return;selected=id;render();if(!data?.events.some(e=>e.id===id)){dialog.close();location.hash='/event/'+id;}}}));
    dialog.querySelector('#personal-offers')?.addEventListener('click',()=>openSecondaryMarket({service,actions,session,language,onDone:()=>{if(!disposed)void refresh();}}));
    dialog.querySelector('#personal-operations')?.addEventListener('click', () => action({ mode: 'history' }));
    dialog.querySelector('#personal-accept')?.addEventListener('click', () => action({ eventId: event.id, action: 'accept' }));
    dialog.querySelector('#personal-decline')?.addEventListener('click', () => action({ eventId: event.id }));
    dialog.querySelector('#personal-settlement')?.addEventListener('click',()=>openMarketSettlement({service,actions,session,eventId:event.id,language,onDone:()=>{if(!disposed)void refresh();}}));
    dialog.querySelector('#personal-publish')?.addEventListener('click',()=>action({eventId:event.id,action:'publish'}));
    for (const key of ['positions', 'created', 'invitations', 'history']) dialog.querySelector('#personal-' + key)?.addEventListener('click', () => { section = key; selected = null; render(); });
    const search = dialog.querySelector('#personal-search'); if (search) search.oninput = () => { filters[section].query = search.value; list(); };
    const filter = dialog.querySelector('#personal-filter'); if (filter) filter.onchange = () => { filters[section].status = filter.value; list(); };
    if (data && !selected && section !== 'profile') list();
    bindSecondary(dialog);
    if (selection) { const search = dialog.querySelector('#personal-search'); search?.focus(); search?.setSelectionRange(...selection); }
  }
  async function refresh() {
    if (disposed || loading) return;
    loading = true; failed = false; progress = ''; render();
    try {
      const result = await service.load({ signal: controller.signal, onProgress: (done, total) => {
        if (!disposed) { progress = ` ${done}/${total}`; const status = dialog.querySelector('[role=status]'); if (status) status.textContent = s.loading + progress; }
      } });
      if (!disposed) data = result;
    } catch (err) { if (!disposed && !controller.signal.aborted) failed = true; }
    finally { if (!disposed) { loading = false; render(); } }
  }
  function visible() { if (!document.hidden) void refresh(); }
  const timer = setInterval(visible, 30_000);
  function dispose() {
    if (disposed) return; disposed = true; controller.abort(); clearInterval(timer); data = null;
    access.removeEventListener('abort', dispose); window.removeEventListener('pagehide', dispose); document.removeEventListener('visibilitychange', visible);
    dialog.replaceChildren(); dialog.remove();
  }
  dialog.onclose = dispose; access.addEventListener('abort', dispose, { once: true }); window.addEventListener('pagehide', dispose);
  document.addEventListener('visibilitychange', visible);
  document.body.append(dialog); dialog.showModal(); void refresh();
}
