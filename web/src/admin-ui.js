// Админка сайта: обычный экран в общем стиле (вкладки «Обзор», «Настройки», «Действия»).
// Проверка, подготовка и подпись действий — в core/admin-market.js и core/admin-actions.js.
// Приватные ключи вводятся только для входа и подписи, не сохраняются и не показываются.
import {parseUnits, formatUnits} from './core/bytes.js';
import {UI_STYLE} from './ui-kit.js';
import {ADMIN_CONFIG_GROUPS} from './generated/admin-definitions.js';
import {adminSettingsText, adminConfigLabel, adminConfigGroupTitle, formatAdminTokenAmount, formatDHM, secondsToDHM} from './generated/admin-settings.js';

const e = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const TOKENS = {1: 'NACKL', 2: 'SHELL', 3: 'USDC'};
const decimalsOf = token => token === 3 || token === 'USDC' ? 6 : 9;
// Скрыты настройки, которые контракт не применяет (проверено 10.11.2026): 17, 18 — не используются;
// 19, 20 — только как готовые значения штрафа в форме решения по событию; 23 — Бронза = всё ниже Серебра;
// 64 — скриншоты действовали только в старом приложении. В контракте они остаются.
const HIDDEN_KEYS = new Set([17, 18, 19, 20, 23, 64]);
const visibleItems = group => group.items.filter(item => !HIDDEN_KEYS.has(item.key));
const shortAddr = a => typeof a === 'string' && a.length > 20 ? a.slice(0, 8) + '…' + a.slice(-6) : String(a ?? '');
const isAddress = v => /^0:[0-9a-f]{64}$/i.test(v);

// --- Курс обменника: «1 FROM = X TO» ⇄ числитель/знаменатель контракта (amountOut = amountIn·num/den в нано).
const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return a; };
export function rateToFraction(text, fromToken, toToken) {
  const m = /^(\d{1,18})(?:[.,](\d{1,18}))?$/.exec(String(text ?? '').trim());
  if (!m) throw new Error('ADMIN_RATE');
  const frac = m[2] || '';
  const num = BigInt(m[1] + frac) * 10n ** BigInt(decimalsOf(toToken));
  const den = 10n ** BigInt(frac.length + decimalsOf(fromToken));
  if (num === 0n) throw new Error('ADMIN_RATE');
  const g = gcd(num, den);
  return {num: (num / g).toString(), den: (den / g).toString()};
}
export function fractionToRate(num, den, fromToken, toToken) {
  if (!/^[1-9]\d*$/.test(String(num)) || !/^[1-9]\d*$/.test(String(den))) return '—';
  const scaled = BigInt(num) * 10n ** BigInt(decimalsOf(fromToken) + 9) / (BigInt(den) * 10n ** BigInt(decimalsOf(toToken)));
  const whole = scaled / 10n ** 9n, frac = (scaled % 10n ** 9n).toString().padStart(9, '0').replace(/0+$/, '');
  return whole.toString() + (frac ? '.' + frac : '');
}

export function adminValueLabel(item, value, language = 'ru') {
  if (value === undefined || value === null) return '—';
  if (item.type === 'nano' && value === '0' && item.key % 1000 === 11) return language === 'en' ? 'no limit' : 'без лимита';
  if (item.type === 'nano') return formatAdminTokenAmount(value, item.unitLabel === 'USDC' ? 6 : 9) + ' ' + item.unitLabel;
  if (item.type === 'durationDHM') return formatDHM(value, language);
  if (item.type === 'bool') return value === '1' ? adminSettingsText(language).yes : adminSettingsText(language).no;
  return value + (item.type === 'percent' ? '%' : '');
}

export function adminSettingsHTML(data, language = 'ru', search = '') {
  const values = new Map(data.configs.map(c => [c.key, c.value])), query = search.trim().toLocaleLowerCase();
  return ADMIN_CONFIG_GROUPS.map((group, index) => {
    const items = visibleItems(group).filter(item => !query || [String(item.key), adminConfigLabel(item, language), item.unitLabel || '']
      .some(s => s.toLocaleLowerCase().includes(query)));
    if (!items.length) return '';
    return `<details class="adm-group"${query ? ' open' : ''}><summary>${e(adminConfigGroupTitle(group, index, language))}<span class="h4-muted">${items.length}</span></summary>${items.map(item =>
      `<button type="button" class="adm-row" data-admin-config="${item.key}"><span class="adm-row-text">${e(adminConfigLabel(item, language))}</span><span class="adm-row-value" translate="no">${e(adminValueLabel(item, values.get(item.key), language))}</span><b>›</b></button>`).join('')}</details>`;
  }).join('') || `<p class="h4-muted">${adminSettingsText(language).empty}</p>`;
}

const KIND_TITLE = {config: ['Изменение настройки', 'Setting change'], ban: ['Ограничение пользователя', 'User restriction'],
  resolution: ['Решение по событию', 'Event decision'], withdraw: ['Вывод средств', 'Withdrawal'], exchange: ['Обменник', 'Exchange']};
const EXCHANGE_TITLE = {rate: ['Курс пары', 'Pair rate'], limits: ['Лимиты пары', 'Pair limits'], enabled: ['Включение пары', 'Pair status'],
  refill: ['Резерв газа обменника', 'Exchange gas reserve'], sync: ['Учесть поступившие токены', 'Count received tokens']};

// Обменник: проверка «ничего не меняется» по текущим значениям контракта (before = [enabled, num, den, min, max]).
export function exchangeUnchanged(request, before) {
  if (!Array.isArray(before)) return false;
  const [b0, b1, b2, b3, b4] = before;
  if (request.kind === 'rate') return b1 !== '0' && b2 !== '0' && BigInt(request.num) * BigInt(b2) === BigInt(b1) * BigInt(request.den);
  if (request.kind === 'limits') return String(request.min) === b3 && String(request.max) === b4;
  if (request.kind === 'enabled') return (request.enabled ? '1' : '0') === b0;
  if (request.kind === 'refill') return String(request.threshold) === b0 && String(request.amount) === b1;
  return false;
}

// Итог действия простыми словами — показывается перед вводом ключа.
export function adminReviewHTML(selection, language = 'ru', labels = {}) {
  const en = language === 'en', t = (ru, eng) => en ? eng : ru, r = selection.request || {}, q = selection.reviewed || {};
  const yes = v => v ? t('Да', 'Yes') : t('Нет', 'No'), who = (field, address) => labels[field] ? `${labels[field]} (${shortAddr(address)})` : address;
  const rows = [];
  const add = (label, value) => rows.push(`<div class="adm-kv"><span>${e(label)}</span><strong>${e(value)}</strong></div>`);
  let title = (KIND_TITLE[selection.kind] || ['Действие', 'Action'])[en ? 1 : 0];
  if (selection.kind === 'ban') {
    add(t('Кошелёк', 'Wallet'), who('user', r.user));
    add(t('Действие', 'Action'), r.clear ? t('Снять ограничение', 'Remove restriction') : r.permanent ? t('Постоянный запрет', 'Permanent ban') : t('Временный запрет', 'Temporary ban'));
    if (!r.clear && !r.permanent) add(t('Дней', 'Days'), r.days);
    if (!r.clear) add(t('Причина (видна всем в блокчейне)', 'Reason (public on-chain)'), r.reason);
  } else if (selection.kind === 'resolution') {
    add(t('Событие', 'Event'), '#' + r.event_id);
    add(t('Решение', 'Decision'), r.freeze_payouts ? t('Заморозить выплаты', 'Freeze payouts') : r.refund_all ? t('Вернуть ставки всем', 'Refund everyone') : t('Выплатить победителям: исход ', 'Pay winners: outcome ') + r.winner);
    if (r.return_deposit) add(t('Залог создателя', 'Creator deposit'), t('Вернуть', 'Return'));
    if (r.confiscate_deposit) add(t('Залог создателя', 'Creator deposit'), t('Конфисковать', 'Confiscate'));
    if (r.publication_fault) add(t('Вина в публикации', 'Publication fault'), [, t('Создатель', 'Creator'), t('Соперник', 'Opponent'), t('Оба', 'Both')][r.publication_fault]);
    if (r.rating_penalty) add(t('Снять рейтинга', 'Rating penalty'), r.rating_penalty);
    if (r.emit_warning) add(t('Предупреждение создателю', 'Warning to creator'), yes(true));
    if (r.temp_ban_days) add(t('Запрет создателю, дней', 'Creator ban, days'), r.temp_ban_days);
    if (r.permanent_ban) add(t('Постоянный запрет создателю', 'Permanent creator ban'), yes(true));
    if (r.comment) add(t('Комментарий (виден всем)', 'Comment (public)'), r.comment);
  } else if (selection.kind === 'withdraw') {
    add(t('Откуда', 'From'), r.source === 'exchange' ? t('Обменник', 'Exchange') : t('Кошелёк платформы (Multisig)', 'Platform wallet (Multisig)'));
    add(t('Сумма', 'Amount'), formatUnits(String(r.amount), decimalsOf(r.token)) + ' ' + r.token);
    add(t('Получатель', 'Recipient'), who('dest', r.dest_dapp ? `${r.dest_dapp}::${String(r.dest).slice(2)}` : r.dest));
  } else if (selection.kind === 'exchange') {
    title = (EXCHANGE_TITLE[r.kind] || KIND_TITLE.exchange)[en ? 1 : 0];
    const pair = r.from ? `${TOKENS[r.from]} → ${TOKENS[r.to]}` : '';
    const before = Array.isArray(q.before) ? q.before : null;
    if (pair) add(t('Пара', 'Pair'), pair);
    if (r.kind === 'rate') {
      if (before) add(t('Было', 'Before'), `1 ${TOKENS[r.from]} = ${fractionToRate(before[1], before[2], r.from, r.to)} ${TOKENS[r.to]}`);
      add(t('Станет', 'After'), `1 ${TOKENS[r.from]} = ${fractionToRate(r.num, r.den, r.from, r.to)} ${TOKENS[r.to]}`);
    }
    if (r.kind === 'limits') {
      const f = v => v === '0' ? t('без лимита', 'no limit') : formatUnits(String(v), decimalsOf(r.from)) + ' ' + TOKENS[r.from];
      if (before) add(t('Было', 'Before'), `${formatUnits(before[3], decimalsOf(r.from))} … ${f(before[4])}`);
      add(t('Станет', 'After'), `${formatUnits(String(r.min), decimalsOf(r.from))} … ${f(String(r.max))}`);
    }
    if (r.kind === 'enabled') {
      if (before) add(t('Было', 'Before'), before[0] === '1' ? t('включена', 'enabled') : t('выключена', 'disabled'));
      add(t('Станет', 'After'), r.enabled ? t('включена', 'enabled') : t('выключена', 'disabled'));
    }
    if (r.kind === 'refill') {
      if (before) add(t('Было', 'Before'), `${formatUnits(before[0])} / ${formatUnits(before[1])} VMSHELL`);
      add(t('Порог / пополнение', 'Threshold / refill'), `${formatUnits(String(r.threshold))} / ${formatUnits(String(r.amount))} VMSHELL`);
    }
    if (r.kind === 'sync') {
      add(t('Токен', 'Token'), TOKENS[r.token]);
      if (before) add(t('Будет учтено', 'Will be counted'), formatUnits((BigInt(before[1]) - BigInt(before[0])).toString(), decimalsOf(r.token)) + ' ' + TOKENS[r.token]);
    }
  } else if (selection.kind === 'config') {
    add(t('Настройка', 'Setting'), '#' + r.key);
  }
  return `<section class="h4-card"><div class="h4-title">${e(title)}</div>${rows.join('')}</section>`;
}

const STYLE = `
.adm-dialog{position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;margin:0;padding:0;border:0;background:#05100c;color:#f2f6f8}
.adm-dialog::backdrop{background:#05100c}
.adm .h4-subhead{min-height:48px;box-sizing:border-box}
.adm-tabs{display:flex;gap:6px}
.adm-tab{flex:1;padding:9px 4px;border-radius:10px;border:1px solid #26333d;background:rgba(18,26,33,.9);color:#c4ced5;font-size:14px;cursor:pointer}
.adm-tab.on{background:rgba(39,232,138,.14);color:#27e88a;border-color:rgba(39,232,138,.45)}
.adm-stats{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.adm-stat{background:rgba(18,26,33,.9);border:1px solid #26333d;border-radius:12px;padding:10px 12px}
.adm-stat strong{display:block;font-size:20px;font-weight:600;margin-top:2px}
.adm-section{font-size:12px;color:#96a3ad;text-transform:uppercase;letter-spacing:.04em;margin:6px 2px -4px}
.adm-group{background:rgba(18,26,33,.9);border:1px solid #26333d;border-radius:12px;padding:0 12px}
.adm-group summary{display:flex;justify-content:space-between;align-items:center;padding:13px 0;font-weight:600;cursor:pointer;list-style:none}
.adm-group summary::-webkit-details-marker{display:none}
.adm-group[open] summary{border-bottom:1px solid #1d2830}
.adm-row{display:flex;align-items:center;gap:10px;width:100%;background:none;border:0;border-top:1px solid #1d2830;color:#f2f6f8;padding:11px 0;font-size:14px;text-align:left;cursor:pointer}
.adm-group .adm-row:first-of-type{border-top:0}
.adm-row-text{flex:1;min-width:0;overflow-wrap:anywhere}
.adm-row-value{color:#c4ced5;white-space:nowrap}
.adm-row b{color:#96a3ad;font-weight:400}
.adm-form{display:flex;flex-direction:column;gap:12px}
.adm label{display:flex;flex-direction:column;gap:6px;font-size:13px;color:#c4ced5}
.adm label.adm-check{flex-direction:row;align-items:center;gap:10px;font-size:14px;color:#f2f6f8}
.adm input:not([type=checkbox]):not([type=radio]),.adm select,.adm textarea{width:100%;box-sizing:border-box;background:#0c1419;border:1px solid #26333d;border-radius:10px;color:#f2f6f8;padding:11px 12px;font-size:15px;font-family:inherit}
.adm input[type=checkbox],.adm input[type=radio]{width:20px;height:20px;accent-color:#27e88a;margin:0}
.adm-choices{display:flex;flex-direction:column;gap:6px}
.adm-choice{flex-direction:row!important;align-items:flex-start!important;gap:10px!important;border:1px solid #26333d;border-radius:10px;padding:10px 12px;color:#f2f6f8!important;font-size:14px!important;cursor:pointer}
.adm-choice small{display:block;color:#96a3ad;font-size:12px;margin-top:2px}
.adm-choice:has(input:checked){border-color:rgba(39,232,138,.6);background:rgba(39,232,138,.08)}
.adm-kv{display:flex;justify-content:space-between;gap:12px;padding:8px 0;border-top:1px solid #1d2830;font-size:14px}
.adm-kv:first-of-type{border-top:0}
.adm-kv span{color:#96a3ad}
.adm-kv strong{font-weight:600;text-align:right;overflow-wrap:anywhere;min-width:0}
.adm-hint{color:#96a3ad;font-size:12px;margin:0}
.adm-ok{background:rgba(39,232,138,.1);border:1px solid rgba(39,232,138,.35);border-radius:12px;padding:10px 12px;font-size:14px;color:#9ff5c8}
.adm-list .h4-item{align-items:flex-start}
.adm-pager{display:flex;gap:8px}
.adm-dur{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.adm .h4-main>.h4-btn{flex:0 0 auto}
.adm-pager .h4-btn{flex:1}
`;

const ERRORS = {
  ADMIN_KEY: ['Ключ — это 64 символа: цифры 0–9 и буквы a–f.', 'The key is 64 characters: digits 0–9 and letters a–f.'],
  ADMIN_OWNER: ['Этот ключ не принадлежит владельцу нужного контракта.', 'This key does not belong to the owner of this contract.'],
  ADMIN_LOCKED: ['Доступ администратора закрыт. Войдите заново.', 'Administrator access is closed. Sign in again.'],
  SESSION_CHANGED: ['Кошелёк заблокирован или сменился. Войдите заново.', 'The wallet was locked or changed. Sign in again.'],
  ADMIN_READ: ['Не удалось прочитать данные из блокчейна. Повторите позже.', 'Could not read blockchain data. Try again later.'],
  ADMIN_CONFIG_INVALID: ['Проверьте значение: нужно число в допустимом диапазоне.', 'Check the value: enter a number in the allowed range.'],
  ADMIN_CONFIG_RELATION: ['Значение конфликтует со связанной настройкой (например, минимум больше максимума).', 'The value conflicts with a related setting (for example minimum above maximum).'],
  ADMIN_CONFIG_UNCHANGED: ['Новое значение совпадает с текущим.', 'The new value equals the current one.'],
  ADMIN_CONFIG_CHANGED: ['Данные в контракте изменились. Проверьте заново.', 'Contract data changed. Check again.'],
  ADMIN_CHANGED: ['Данные в контракте изменились. Проверьте заново.', 'Contract data changed. Check again.'],
  ADMIN_PENDING: ['Результат прошлого действия ещё не известен. Откройте журнал и нажмите «Проверить результаты».', 'A previous action has no result yet. Open the journal and tap “Check results”.'],
  ADMIN_JOURNAL: ['Журнал действий на этом устройстве повреждён — отправка остановлена.', 'The action journal on this device is damaged — sending stopped.'],
  ADMIN_STORAGE: ['Не удалось записать журнал на устройстве. Действие не отправлено.', 'Could not save the journal on this device. Nothing was sent.'],
  ADMIN_SUBMISSION_UNKNOWN: ['Сеть не подтвердила приём. Не повторяйте — проверьте результат в журнале.', 'The network did not confirm receipt. Do not repeat — check the journal.'],
  ADMIN_MESSAGE: ['Срок подписи истёк. Проверьте действие заново.', 'The signature expired. Check the action again.'],
  ADMIN_EVENT: ['Событие с таким номером не найдено.', 'No event with this number.'],
  ADMIN_INVALID: ['Параметры действия не прошли проверку.', 'Action parameters failed validation.'],
  ADMIN_RATE: ['Введите курс числом больше нуля, например 0.5.', 'Enter a rate above zero, for example 0.5.'],
  ADMIN_WALLET: ['Кошелёк с таким именем не найден. Введите имя или адрес 0:…', 'No wallet with this name. Enter a name or a 0:… address.'],
  ADMIN_PAIR: ['Выберите два разных токена.', 'Choose two different tokens.'],
  INVALID_AMOUNT: ['Проверьте сумму.', 'Check the amount.'],
  ADMIN_BAN_INVALID: ['Проверьте кошелёк, срок (1–3650 дней) и причину (до 200 символов).', 'Check the wallet, term (1–3650 days) and reason (up to 200 characters).'],
  ADMIN_BAN_UNCHANGED: ['У этого кошелька нет ограничений — снимать нечего.', 'This wallet has no restriction to remove.'],
  ADMIN_BAN_OWNER: ['Ключ не принадлежит владельцу маркета.', 'The key does not belong to the market owner.'],
  ADMIN_BAN_CHANGED: ['Ограничения кошелька изменились. Проверьте заново.', 'The wallet restriction changed. Check again.'],
  ADMIN_BAN_READ: ['Не удалось прочитать ограничения кошелька.', 'Could not read the wallet restriction.'],
  EXCHANGE_ADMIN_NO_RATE: ['Сначала задайте курс этой пары, потом включайте её.', 'Set a rate for this pair before enabling it.'],
  EXCHANGE_ADMIN_NO_EXCESS: ['Неучтённых токенов на обменнике нет.', 'There are no uncounted tokens on the exchange.'],
  EXCHANGE_ADMIN_OWNER: ['Ключ не принадлежит владельцу обменника.', 'The key does not belong to the exchange owner.'],
  EXCHANGE_ADMIN_CHANGED: ['Настройки обменника изменились. Проверьте заново.', 'Exchange settings changed. Check again.'],
  EXCHANGE_ADMIN_INVALID: ['Проверьте значения: курс больше нуля, максимум не меньше минимума, резерв от 0.000000001 до 1000 VMSHELL.', 'Check the values: rate above zero, maximum not below minimum, reserve from 0.000000001 to 1000 VMSHELL.'],
  EXCHANGE_ADMIN_READ: ['Не удалось прочитать обменник.', 'Could not read the exchange.'],
  WITHDRAW_AMOUNT: ['Проверьте сумму.', 'Check the amount.'],
  WITHDRAW_BALANCE: ['Недостаточно средств (часть VMSHELL остаётся на оплату сети).', 'Insufficient funds (some VMSHELL stays for network fees).'],
  WITHDRAW_ADDRESS: ['Проверьте адрес получателя — нельзя выводить на тот же контракт.', 'Check the recipient — you cannot withdraw to the same contract.'],
  WITHDRAW_RECIPIENT: ['Получатель не найден в сети или не активирован.', 'The recipient was not found or is not active.'],
  WITHDRAW_UNSUPPORTED: ['Этот токен нельзя вывести из выбранного источника.', 'This token cannot be withdrawn from this source.'],
  WITHDRAW_PM_PROTECTED: ['Деньги маркета выводить нельзя: это средства участников.', 'Market funds cannot be withdrawn: they belong to participants.'],
  WITHDRAW_MULTISIG_POLICY: ['Multisig требует нескольких подписей — вывод отсюда невозможен.', 'The Multisig needs several signatures — withdrawal is not possible here.'],
  WITHDRAW_OWNER: ['Ключ не принадлежит владельцу источника средств.', 'The key does not belong to the owner of the source.'],
  WITHDRAW_READ: ['Не удалось прочитать баланс источника.', 'Could not read the source balance.'],
};
const statusName = (code, en) => (en ? ['', 'Open', 'Invitation', 'Result check', 'Dispute', 'Completed', 'Cancelled', 'Frozen']
  : ['', 'Приём ставок', 'Приглашение', 'Проверка результата', 'Спор', 'Завершено', 'Отменено', 'Заморожено'])[Number(code)] || String(code);
const RESULT = {
  not_executed: ['Не исполнилось до истечения срока', 'Not executed before expiry'], pending: ['Результат ещё не известен', 'Result not known yet'],
  rejected: ['Отклонено контрактом', 'Rejected by the contract'], applied: ['Применено', 'Applied'], applied_after_change: ['Применено (после другого изменения)', 'Applied (after another change)'],
  config_applied: ['Настройка изменена', 'Setting changed'], config_applied_after_change: ['Настройка изменена (после другого изменения)', 'Setting changed (after another change)'],
  ban_applied: ['Ограничение применено', 'Restriction applied'], delivered: ['Средства зачислены', 'Funds delivered'],
  admin_decision_applied: ['Решение применено, выплаты идут автоматически', 'Decision applied, payouts run automatically'],
  admin_decision_superseded: ['Контракт применил правило срока', 'The contract applied the deadline rule'], admin_decision_unchanged: ['Новое решение не применено', 'No new decision applied'],
};

export function openAdminUI({service, session, notifications, language = 'ru', onBack, events = null}) {
  const en = language === 'en', t = (ru, eng) => en ? eng : ru, s = adminSettingsText(language);
  const dialog = document.createElement('dialog'), controller = new AbortController(), access = session.actionSignal;
  dialog.className = 'adm-dialog';
  let revision = 0, busy = false, data = null, failed = false, tab = 'overview', search = '', eventsClient = events, walletDirectory = null;
  const $ = id => dialog.querySelector('#adm-' + id);
  const check = v => { controller.signal.throwIfAborted(); if (!dialog.open || v !== revision) throw new DOMException('Aborted', 'AbortError'); };
  const leave = () => { dialog.close(); onBack?.(); };
  const ITEMS = ADMIN_CONFIG_GROUPS.flatMap(visibleItems);

  function message(err) {
    const code = String(err?.message || '');
    if (ERRORS[code]) return ERRORS[code][en ? 1 : 0];
    if (/[А-Яа-яЁё]/.test(code) && code.length < 300) return code;
    return t('Не получилось. Проверьте данные и соединение и повторите.', 'Something went wrong. Check the data and connection and retry.') + (code && code.length < 60 ? ` (${code})` : '');
  }
  function error(err) {
    if (!dialog.open || err?.name === 'AbortError' || controller.signal.aborted) return;
    const node = $('error'); if (!node) return;
    node.hidden = false; node.textContent = message(err); node.scrollIntoView?.({block: 'nearest'});
  }
  const clearError = () => { const n = $('error'); if (n) n.hidden = true; };

  function screen({title = t('Админка', 'Admin'), back = leave, backLabel = t('Настройки', 'Settings'), tabs = false, lock = false, body, bind}) {
    if (!dialog.open) return;
    revision++;
    dialog.innerHTML = `<style>${UI_STYLE}${STYLE}</style><div class="h4 adm">
      <div class="h4-subhead"><button id="adm-back" class="h4-back" type="button">← ${e(backLabel)}</button>${e(title)}${lock ? `<button id="adm-lock" class="h4-icon" type="button" title="${t('Закрыть доступ', 'Close access')}" aria-label="${t('Закрыть доступ', 'Close access')}">🔒</button>` : ''}</div>
      <div class="main-content h4-main">${tabs ? `<div class="adm-tabs" role="tablist">${[['overview', t('Обзор', 'Overview')], ['settings', t('Настройки', 'Settings')], ['actions', t('Действия', 'Actions')]]
        .map(([id, label]) => `<button type="button" role="tab" class="adm-tab${tab === id ? ' on' : ''}" data-adm-tab="${id}">${label}</button>`).join('')}</div>` : ''}
      ${body}<p id="adm-error" class="h4-warn" role="alert" hidden></p></div></div>`;
    $('back').onclick = back;
    if (lock) $('lock').onclick = () => { service.clear(); data = null; walletDirectory = null; gate(); };
    dialog.querySelectorAll('[data-adm-tab]').forEach(b => b.onclick = () => { tab = b.dataset.admTab; show(); });
    bind?.();
  }
  const card = (title, inner, cls = '') => `<section class="h4-card ${cls}">${title ? `<div class="h4-title" style="margin-bottom:8px">${title}</div>` : ''}${inner}</section>`;
  const menu = (id, label, hint = '') => `<button id="adm-${id}" class="h4-menu" type="button"><span style="flex:1;min-width:0">${label}${hint ? `<span class="h4-muted" style="display:block">${hint}</span>` : ''}</span><b>›</b></button>`;
  const loading = () => `<p class="h4-muted" role="status">${s.loading}</p>`;

  // --- Вход
  function gate() {
    screen({body: card(t('Вход администратора', 'Administrator sign-in'), `<p class="adm-hint" style="margin-bottom:12px">${t('Только для владельца маркета. Введите приватный ключ маркета PM5 (64 символа). Ключ не сохраняется и не отправляется в сеть — по нему проверяется, что вы владелец.', 'Market owner only. Enter the PM5 market private key (64 characters). The key is not saved or sent anywhere — it only proves you are the owner.')}</p>
      <form id="adm-access" class="adm-form"><label>${t('Ключ маркета', 'Market key')}<input id="adm-key" type="password" autocomplete="off" spellcheck="false" required minlength="64" maxlength="64"></label>
      <button class="h4-btn primary" id="adm-login">${t('Войти', 'Sign in')}</button></form>`), bind() {
      $('access').onsubmit = async event => {
        event.preventDefault(); if (busy) return; busy = true;
        const v = revision, input = $('key'); let key = input.value.trim(); input.value = ''; $('login').disabled = true; clearError();
        try { await service.unlock(key, {signal: controller.signal}); key = ''; check(v); await load(); }
        catch (err) { error(err); }
        finally { key = ''; busy = false; if (dialog.open && revision === v) $('login').disabled = false; }
      };
      $('key').focus();
    }});
  }

  async function load() {
    if (!data) screen({lock: true, body: loading()});
    const v = revision;
    try { const next = await service.overview({signal: controller.signal}); check(v); data = next; failed = false; show(); }
    catch (err) {
      if (!dialog.open || controller.signal.aborted || err?.name === 'AbortError' || revision !== v) return;
      if (['ADMIN_OWNER', 'ADMIN_LOCKED', 'SESSION_CHANGED'].includes(err.message)) { data = null; gate(); error(err); }
      else if (data) { failed = true; show(); error(err); }
      else { gate(); error(err); }
    }
  }

  function show() { if (tab === 'settings') settingsTab(); else if (tab === 'actions') actionsTab(); else overviewTab(); }

  async function publicEvents(signal) {
    if (!eventsClient) { const {EventsClient} = await import('./core/events-client.js'); eventsClient = new EventsClient(); }
    return (await eventsClient.publicRead({signal})).catalog.events;
  }

  // --- Обзор
  function overviewTab() {
    const st = data.stats;
    screen({tabs: true, lock: true, body: `
      <div class="adm-stats">${[['total_events', t('Событий', 'Events')], ['disputed_count', t('Споров сейчас', 'Open disputes')], ['wallet_count', t('Кошельков', 'Wallets')], ['pn_count', t('Создателей', 'Creators')]]
        .map(([k, label]) => `<div class="adm-stat"><span class="h4-muted">${label}</span><strong translate="no">${e(st[k])}</strong></div>`).join('')}</div>
      ${failed ? `<p class="h4-warn">${s.failedRead}</p>` : ''}
      <section id="adm-attention" class="h4-card">${loading()}</section>
      <div class="adm-section">${t('Данные', 'Data')}</div>
      ${menu('events', t('Все события', 'All events'))}${menu('wallets', t('Кошельки пользователей', 'User wallets'))}${menu('balances', t('Балансы контрактов', 'Contract balances'), t('Маркет, обменник, кошелёк платформы', 'Market, exchange, platform wallet'))}
      ${menu('journal', t('Журнал действий', 'Action journal'), t('Что вы отправляли с этого устройства', 'What you sent from this device'))}
      ${notifications ? menu('alerts', t('Служебные уведомления', 'Service alerts'), t('Новые споры и запас газа', 'New disputes and gas reserve')) : ''}
      <button id="adm-refresh" class="h4-btn" type="button">${t('Обновить', 'Refresh')}</button>`, bind() {
      $('events').onclick = () => eventsList(0);
      $('wallets').onclick = () => walletsList();
      $('balances').onclick = () => balances();
      $('journal').onclick = () => journal();
      if (notifications) $('alerts').onclick = () => alerts();
      $('refresh').onclick = () => { $('refresh').disabled = true; void load(); };
      void attention(revision);
    }});
  }

  async function attention(v) {
    try {
      const list = await publicEvents(controller.signal); check(v);
      const now = Date.now() / 1000, need = list.filter(ev => ev.status === 4 || ev.status === 7), can = list.filter(ev => ev.status === 3 && ev.coolingEnd > now);
      const row = ev => `<div class="h4-item"><div class="h4-item-text"><div>#${e(ev.id)} · ${e(ev.title)}</div><div class="h4-muted">${statusName(ev.status, en)}${ev.status === 4 && ev.disputeExpiresAt ? ' · ' + t('решить до ', 'decide by ') + new Date(ev.disputeExpiresAt * 1000).toLocaleString(en ? 'en-GB' : 'ru-RU') : ''}${ev.status === 3 ? ' · ' + t('до ', 'until ') + new Date(ev.coolingEnd * 1000).toLocaleString(en ? 'en-GB' : 'ru-RU') : ''}</div></div><button type="button" class="h4-btn small primary" data-resolve="${e(ev.id)}">${t('Решить', 'Decide')}</button></div>`;
      const node = $('attention'); const missing = Number(data.stats.disputed_count) - list.filter(ev => ev.status === 4).length;
      node.className = 'h4-card' + (need.length ? ' h4-attn' : '');
      node.innerHTML = `<div class="h4-title" style="margin-bottom:6px">${need.length ? t('Нужно решение', 'Needs a decision') + ' · ' + need.length : t('Споров нет', 'No disputes')}</div>
        ${need.map(row).join('') || `<p class="adm-hint">${t('Всё спокойно: нет событий в споре или заморозке.', 'All quiet: no disputed or frozen events.')}</p>`}
        ${missing > 0 ? `<p class="adm-hint">${t(`Ещё споров: ${missing} — найдите их в «Все события».`, `More disputes: ${missing} — see “All events”.`)}</p>` : ''}
        ${can.length ? `<div class="h4-muted" style="margin:10px 0 2px">${t('Проверка результата — можно вмешаться до конца срока', 'Result check — you can step in before it ends')}</div>${can.map(row).join('')}` : ''}`;
      node.querySelectorAll('[data-resolve]').forEach(b => b.onclick = () => resolution(b.dataset.resolve, overviewTab));
    } catch (err) {
      if (err?.name === 'AbortError' || revision !== v) return;
      const node = $('attention'); if (node) node.innerHTML = `<p class="adm-hint">${t('Не удалось загрузить список событий. Номер события можно ввести в «Действия» → «Решение по событию».', 'Could not load events. Enter the event number in Actions → Event decision.')}</p>`;
    }
  }

  // --- Настройки
  function settingsTab() {
    screen({tabs: true, lock: true, body: `<input id="adm-search" type="search" placeholder="${t('Поиск: название или номер', 'Search: name or number')}" value="${e(search)}" autocomplete="off">
      <div id="adm-settings" style="display:flex;flex-direction:column;gap:8px"></div>
      <p class="adm-hint">${t('Нажмите на настройку, чтобы изменить. Каждое изменение подписывается ключом маркета.', 'Tap a setting to change it. Each change is signed with the market key.')}</p>`, bind() {
      const list = () => { $('settings').innerHTML = adminSettingsHTML(data, language, search); $('settings').querySelectorAll('[data-admin-config]').forEach(b => b.onclick = () => editor(Number(b.dataset.adminConfig))); };
      $('search').oninput = () => { search = $('search').value; list(); };
      list();
    }});
  }

  function editor(key) {
    const item = ITEMS.find(i => i.key === key), raw = data.configs.find(c => c.key === key)?.value;
    const parts = item.type === 'durationDHM' ? secondsToDHM(raw) : null;
    const current = item.type === 'nano' ? formatAdminTokenAmount(raw, item.unitLabel === 'USDC' ? 6 : 9) : raw;
    const input = parts ? `<div class="adm-dur">${Object.entries(parts).map(([k, v]) => `<label>${e(s[k])}<input id="adm-value-${k}" inputmode="numeric" value="${v}" required></label>`).join('')}</div>`
      : item.type === 'bool' ? `<select id="adm-value"><option value="1"${raw === '1' ? ' selected' : ''}>${s.yes}</option><option value="0"${raw === '0' ? ' selected' : ''}>${s.no}</option></select>`
      : `<input id="adm-value" inputmode="${item.type === 'nano' ? 'decimal' : 'numeric'}" value="${e(current)}" required autocomplete="off">`;
    const hint = parts ? s.timingHint : item.type === 'nano' ? s.amountHint(item.unitLabel === 'USDC' ? 6 : 9) : '';
    screen({title: t('Настройка', 'Setting'), backLabel: t('Назад', 'Back'), back: settingsTab, body: card(e(adminConfigLabel(item, language)),
      `<div class="adm-kv"><span>${s.current}</span><strong translate="no">${e(adminValueLabel(item, raw, language))}</strong></div>
       <form id="adm-config" class="adm-form" style="margin-top:10px"><label>${t('Новое значение', 'New value')}${item.unitLabel ? ', ' + e(item.unitLabel) : ''}${parts ? '' : input}</label>${parts ? input : ''}${hint ? `<p class="adm-hint">${e(hint)}</p>` : ''}
       <button class="h4-btn" id="adm-check">${t('Проверить', 'Check')}</button></form><div id="adm-review"></div>`), bind() {
      let edit = 0;
      $('config').oninput = () => { edit++; $('review').innerHTML = ''; clearError(); };
      $('config').onsubmit = async event => {
        event.preventDefault(); if (busy) return; busy = true;
        const v = revision, current = edit; $('check').disabled = true; clearError();
        const value = parts ? Object.fromEntries(Object.keys(parts).map(k => [k, $('value-' + k).value.trim()])) : $('value').value.trim();
        try {
          const q = await service.quote(key, value, {signal: controller.signal}); check(v); if (current !== edit) return;
          if (q.old_value === q.new_value) throw new Error('ADMIN_CONFIG_UNCHANGED');
          $('review').innerHTML = `<div class="adm-kv"><span>${t('Было', 'Before')}</span><strong translate="no">${e(adminValueLabel(item, q.old_value, language))}</strong></div><div class="adm-kv"><span>${t('Станет', 'After')}</span><strong translate="no">${e(adminValueLabel(item, q.new_value, language))}</strong></div><button type="button" class="h4-btn primary" id="adm-apply" style="width:100%;margin-top:8px">${t('Далее — подписать', 'Next — sign')}</button>`;
          $('apply').onclick = () => authorize({kind: 'config', request: {key, value: q.new_value}, reviewed: q}, () => editor(key), {label: adminConfigLabel(item, language), before: adminValueLabel(item, q.old_value, language), after: adminValueLabel(item, q.new_value, language)});
        } catch (err) { if (v === revision && current === edit) { error(err); if (err?.message === 'ADMIN_CONFIG_RELATION') { const hint = relationHint(key); if (hint) $('error').textContent = hint; } } }
        finally { busy = false; if (dialog.open && v === revision) $('check').disabled = false; }
      };
    }});
  }

  // Понятная причина конфликта для порогов и комиссий рангов: с текущими значениями из контракта.
  function relationHint(key) {
    const val = k => { const c = data?.configs?.find(x => x.key === k); return c ? c.value : '?'; };
    const R = {
      24: t(`Порог Серебра должен быть больше 0 и меньше порога Золота (сейчас ${val(25)}).`, `Silver threshold must be above 0 and below Gold (now ${val(25)}).`),
      25: t(`Порог Золота должен быть выше Серебра (сейчас ${val(24)})${val(68) !== '0' ? ` и ниже Даймонда (сейчас ${val(68)})` : ''}. Если снижаете пороги — сначала Серебро.`, `Gold threshold must be above Silver (now ${val(24)})${val(68) !== '0' ? ` and below Diamond (now ${val(68)})` : ''}. When lowering thresholds, change Silver first.`),
      68: t(`Порог Даймонда должен быть выше Золота (сейчас ${val(25)}) и не больше 1000.`, `Diamond threshold must be above Gold (now ${val(25)}) and at most 1000.`),
      65: t(`Комиссия Бронзы не может быть больше Серебра (сейчас ${val(66)}%).`, `Bronze fee cannot exceed Silver (now ${val(66)}%).`),
      66: t(`Комиссия Серебра — от Бронзы (${val(65)}%) до Золота (${val(67)}%).`, `Silver fee must be between Bronze (${val(65)}%) and Gold (${val(67)}%).`),
      67: t(`Комиссия Золота — от Серебра (${val(66)}%) до максимума (${val(6)}%)${val(69) !== '0' ? ` и не больше Даймонда (${val(69)}%)` : ''}.`, `Gold fee must be between Silver (${val(66)}%) and the maximum (${val(6)}%)${val(69) !== '0' ? `, not above Diamond (${val(69)}%)` : ''}.`),
      69: t(`Комиссия Даймонда — от Золота (${val(67)}%) до максимума (${val(6)}%).`, `Diamond fee must be between Gold (${val(67)}%) and the maximum (${val(6)}%).`),
    };
    return R[key] || '';
  }

  // --- Действия
  function actionsTab() {
    screen({tabs: true, lock: true, body: `
      <div class="adm-section">${t('Маркет', 'Market')}</div>
      ${menu('a-resolution', t('Решение по событию', 'Event decision'), t('Спор, проверка результата или заморозка', 'Dispute, result check or freeze'))}
      ${menu('a-ban', t('Ограничение пользователя', 'User restriction'), t('Запрет ставок и создания событий', 'Block betting and creating events'))}
      <div class="adm-section">${t('Деньги', 'Funds')}</div>
      ${menu('a-withdraw', t('Вывод средств', 'Withdraw funds'), t('С кошелька платформы или из обменника', 'From the platform wallet or the exchange'))}
      <div class="adm-section">${t('Обменник', 'Exchange')}</div>
      ${menu('a-rate', t('Курс пары', 'Pair rate'))}${menu('a-limits', t('Лимиты пары', 'Pair limits'), t('Минимальная и максимальная сумма обмена', 'Minimum and maximum exchange amount'))}
      ${menu('a-enabled', t('Включить или выключить пару', 'Enable or disable a pair'))}
      ${menu('a-refill', t('Резерв газа обменника', 'Exchange gas reserve'), t('Автопополнение VMSHELL', 'Automatic VMSHELL refill'))}
      ${menu('a-sync', t('Учесть поступившие токены', 'Count received tokens'), t('Если токены пришли на обменник обычным переводом', 'If tokens reached the exchange by a plain transfer'))}
      <div class="adm-section">${t('История', 'History')}</div>
      ${menu('a-journal', t('Журнал действий', 'Action journal'))}`, bind() {
      $('a-resolution').onclick = () => resolution('', actionsTab);
      $('a-ban').onclick = () => ban();
      $('a-withdraw').onclick = () => withdraw();
      for (const kind of ['rate', 'limits', 'enabled', 'refill', 'sync']) $('a-' + kind).onclick = () => exchange(kind);
      $('a-journal').onclick = () => journal(false, null, actionsTab);
    }});
  }

  // Общая проверка действия: quote → итог → кнопка «Далее — подписать».
  function reviewFlow({formId, build, back, again}) {
    let edit = 0;
    $(formId).oninput = $(formId).onchange = () => { edit++; $('review').innerHTML = ''; clearError(); };
    $(formId).onsubmit = async event => {
      event.preventDefault(); if (busy) return; busy = true;
      const v = revision, current = edit, button = $(formId).querySelector('button:not([type=button])'); if (button) button.disabled = true; clearError();
      try {
        const [kind, request, labels = {}] = await build();
        const selection = await service.actionQuote(kind, request, {signal: controller.signal}); check(v); if (current !== edit) return;
        if (kind === 'exchange' && exchangeUnchanged(selection.request, selection.reviewed?.before)) throw new Error('ADMIN_CONFIG_UNCHANGED');
        $('review').innerHTML = `${adminReviewHTML(selection, language, labels)}<button type="button" class="h4-btn primary" id="adm-apply" style="width:100%">${t('Далее — подписать', 'Next — sign')}</button>`;
        $('apply').onclick = () => authorize(selection, again, null, labels);
        $('review').scrollIntoView?.({block: 'nearest'});
      } catch (err) { if (v === revision && current === edit) error(err); }
      finally { busy = false; if (dialog.open && v === revision && button) button.disabled = false; }
    };
  }

  // Имя кошелька или адрес → {address, name}. Имена берутся из реестра маркета.
  async function resolveWallet(value) {
    value = String(value || '').trim();
    if (!value) throw new Error('ADMIN_WALLET');
    walletDirectory ||= (await service.data('wallets', {signal: controller.signal})).wallets;
    if (/^[0-9a-f]{64}::[0-9a-f]{64}$/i.test(value)) return {address: value.toLowerCase(), name: ''};
    if (isAddress(value)) { const address = value.toLowerCase(); return {address, name: walletDirectory.find(w => w.address === address)?.name || ''}; }
    const found = walletDirectory.find(w => w.name.toLowerCase() === value.toLowerCase());
    if (!found) throw new Error('ADMIN_WALLET');
    return {address: found.address, name: found.name};
  }
  const num = (value, min = 0, max = Number.MAX_SAFE_INTEGER) => {
    const raw = String(value ?? '').trim();
    if (!/^(0|[1-9]\d*)$/.test(raw) || Number(raw) < min || Number(raw) > max) throw new Error('ADMIN_CONFIG_INVALID');
    return Number(raw);
  };
  const amount = (value, decimals) => parseUnits(String(value ?? '').trim().replace(',', '.'), decimals);

  function ban() {
    screen({title: t('Ограничение', 'Restriction'), backLabel: t('Действия', 'Actions'), back: actionsTab, body: card('', `<form id="adm-ban" class="adm-form">
      <label>${t('Кошелёк: имя или адрес', 'Wallet: name or address')}<input id="adm-user" autocomplete="off" spellcheck="false" required></label>
      <div class="adm-choices">
        <label class="adm-choice"><input type="radio" name="mode" value="temporary" checked><span>${t('Временный запрет', 'Temporary ban')}<small>${t('Нельзя ставить, создавать события и торговать позициями', 'No betting, creating events or trading positions')}</small></span></label>
        <label class="adm-choice"><input type="radio" name="mode" value="permanent"><span>${t('Постоянный запрет', 'Permanent ban')}</span></label>
        <label class="adm-choice"><input type="radio" name="mode" value="clear"><span>${t('Снять ограничение', 'Remove restriction')}</span></label></div>
      <label id="adm-days-box">${t('Дней (1–3650)', 'Days (1–3650)')}<input id="adm-days" inputmode="numeric" value="7"></label>
      <label id="adm-reason-box">${t('Причина (обязательно, до 200 символов, видна всем)', 'Reason (required, up to 200 characters, public)')}<input id="adm-reason" maxlength="200" autocomplete="off"></label>
      <p class="adm-hint">${t('Уже причитающиеся выплаты пользователь всё равно получит.', 'The user still receives payouts already owed.')}</p>
      <button class="h4-btn">${t('Проверить', 'Check')}</button></form><div id="adm-review"></div>`), bind() {
      const mode = () => dialog.querySelector('input[name=mode]:checked').value;
      const sync = () => { $('days-box').hidden = mode() !== 'temporary'; $('reason-box').hidden = mode() === 'clear'; };
      dialog.querySelectorAll('input[name=mode]').forEach(r => r.addEventListener('change', sync)); sync();
      reviewFlow({formId: 'ban', again: ban, build: async () => {
        const m = mode(), reason = m === 'clear' ? '' : $('reason').value.trim();
        if (m !== 'clear' && !reason) throw new Error('ADMIN_BAN_INVALID');
        const user = await resolveWallet($('user').value);
        return ['ban', {user: user.address, days: m === 'temporary' ? num($('days').value, 1, 3650) : 0, permanent: m === 'permanent', clear: m === 'clear', reason}, {user: user.name}];
      }});
    }});
  }

  // Решение по событию: шаг 1 — загрузить событие (проверочный запрос «заморозка»), шаг 2 — форма только с нужными полями.
  function resolution(prefill = '', back = actionsTab) {
    screen({title: t('Решение по событию', 'Event decision'), backLabel: t('Назад', 'Back'), back, body: card('', `<form id="adm-find" class="adm-form">
      <label>${t('Номер события', 'Event number')}<input id="adm-event" inputmode="numeric" value="${e(prefill)}" required autocomplete="off"></label>
      <button class="h4-btn">${t('Открыть событие', 'Open event')}</button></form>`) + '<div id="adm-decision"></div>', bind() {
      $('find').onsubmit = async event => {
        event.preventDefault(); if (busy) return; busy = true; const v = revision; clearError(); $('decision').innerHTML = loading();
        try {
          const id = num($('event').value, 1);
          const probe = {event_id: id, refund_all: false, return_deposit: false, confiscate_deposit: false, publication_fault: 0, skip_rating_penalty: true, rating_penalty: 0, pay_winners: false, winner: 0, temp_ban_days: 0, emit_warning: false, permanent_ban: false, freeze_payouts: true, comment: ''};
          const [quote, list] = await Promise.all([service.actionQuote('resolution', probe, {signal: controller.signal}), publicEvents(controller.signal).catch(() => [])]);
          check(v); decisionForm(id, quote.reviewed, list.find(ev => String(ev.id) === String(id)), back);
        } catch (err) { if (v === revision) { $('decision').innerHTML = ''; error(err); } }
        finally { busy = false; }
      };
      if (prefill) $('find').requestSubmit();
    }});
  }

  function decisionForm(id, q, ev, back) {
    const outcome = i => ev?.outcomes?.[i - 1]?.name || t('Исход ', 'Outcome ') + i;
    const winners = [1, 2].filter(i => q.winning_pools[i - 1]);
    const hasDeposit = q.creator_deposit !== '0', hasPublication = q.creator_publication_deposit !== '0' || q.opponent_publication_deposit !== '0';
    const token = TOKENS[q.bet_token];
    const until = q.end ? new Date(q.end * 1000).toLocaleString(en ? 'en-GB' : 'ru-RU') : '';
    $('decision').innerHTML = card(`#${e(id)} · ${e(ev?.title || t('Событие', 'Event'))}`, `
      <div class="adm-kv"><span>${t('Статус', 'Status')}</span><strong>${statusName(q.status, en)}</strong></div>
      ${until ? `<div class="adm-kv"><span>${t('Решить до', 'Decide by')}</span><strong>${e(until)}</strong></div>` : ''}
      <div class="adm-kv"><span>${t('Валюта', 'Currency')}</span><strong>${token}</strong></div>
      ${ev?.winner && ev.winner !== 255 && ev.winner !== 0 ? `<div class="adm-kv"><span>${t('Объявленный результат', 'Announced result')}</span><strong>${e(outcome(ev.winner))}</strong></div>` : ''}
      ${hasDeposit ? `<div class="adm-kv"><span>${t('Залог создателя', 'Creator deposit')}</span><strong>${formatUnits(q.creator_deposit, decimalsOf(q.bet_token))} ${token}</strong></div>` : ''}`) +
      card(t('Решение', 'Decision'), `<form id="adm-resolve" class="adm-form">
      <div class="adm-choices">
        ${winners.length ? `<label class="adm-choice"><input type="radio" name="decision" value="winners" checked><span>${t('Выплатить победителям', 'Pay the winners')}<small>${t('Пул делится между угадавшими', 'The pool is split among correct bets')}</small></span></label>` : ''}
        <label class="adm-choice"><input type="radio" name="decision" value="refund"${winners.length ? '' : ' checked'}><span>${t('Вернуть ставки всем', 'Refund everyone')}<small>${t('Событие отменяется', 'The event is cancelled')}</small></span></label>
        <label class="adm-choice"><input type="radio" name="decision" value="freeze"><span>${t('Заморозить выплаты', 'Freeze payouts')}<small>${t('Пауза, чтобы разобраться; решение можно принять позже', 'A pause to investigate; decide later')}</small></span></label></div>
      <div id="adm-x-winner"><label>${t('Победил исход', 'Winning outcome')}<select id="adm-winner">${winners.map(i => `<option value="${i}"${ev?.winner === i ? ' selected' : ''}>${e(outcome(i))}</option>`).join('')}</select></label>
        ${[1, 2].some(i => !q.winning_pools[i - 1]) ? `<p class="adm-hint">${t('Исход без ставок выбрать нельзя.', 'An outcome without bets cannot win.')}</p>` : ''}</div>
      <div id="adm-x-full" class="adm-form">
        ${hasDeposit ? `<div class="adm-choices"><div class="h4-muted">${t('Залог создателя', 'Creator deposit')}</div>
          <label class="adm-choice"><input type="radio" name="deposit" value="return" checked><span>${t('Вернуть — создатель вёл себя честно', 'Return — the creator was honest')}</span></label>
          <label class="adm-choice"><input type="radio" name="deposit" value="confiscate"><span>${t('Конфисковать — создатель нарушил правила', 'Confiscate — the creator broke the rules')}</span></label></div>` : ''}
        ${hasPublication ? `<label>${t('Кто виноват в публикации частного пари', 'Who is at fault for the private bet publication')}<select id="adm-fault"><option value="0">${t('Никто', 'Nobody')}</option><option value="1">${t('Создатель', 'Creator')}</option><option value="2">${t('Соперник', 'Opponent')}</option><option value="3">${t('Оба', 'Both')}</option></select></label>` : ''}
        <details class="adm-group"><summary>${t('Санкции создателю (необязательно)', 'Creator sanctions (optional)')}</summary><div class="adm-form" style="padding:10px 0 12px">
          <div class="adm-pager">${[[19, t('Лёгкое нарушение', 'Minor violation')], [20, t('Мошенничество', 'Fraud')]].map(([k, label]) => { const v = data?.configs?.find(c => c.key === k)?.value; return v && v !== '0' ? `<button type="button" class="h4-btn small" data-penalty="${e(v)}">${label} −${e(v)}</button>` : ''; }).join('')}</div>
          <label>${t('Снять рейтинга (0 — не снимать)', 'Rating penalty (0 — none)')}<input id="adm-penalty" inputmode="numeric" value="0"></label>
          <label class="adm-check"><input type="checkbox" id="adm-warning">${t('Выдать предупреждение', 'Issue a warning')}</label>
          <label>${t('Запрет на дней (0 — без запрета)', 'Ban for days (0 — none)')}<input id="adm-bandays" inputmode="numeric" value="0"></label>
          <label class="adm-check"><input type="checkbox" id="adm-permanent">${t('Постоянный запрет', 'Permanent ban')}</label></div></details></div>
      <label>${t('Комментарий (до 200 символов, виден всем; обязателен при запрете)', 'Comment (up to 200 characters, public; required with a ban)')}<input id="adm-comment" maxlength="200" autocomplete="off"></label>
      <button class="h4-btn">${t('Проверить', 'Check')}</button></form><div id="adm-review"></div>`);
    dialog.querySelectorAll('[data-penalty]').forEach(b => b.onclick = () => { $('penalty').value = b.dataset.penalty; $('resolve').dispatchEvent(new Event('input')); });
    const decision = () => dialog.querySelector('input[name=decision]:checked').value;
    const sync = () => { $('x-winner').hidden = decision() !== 'winners'; $('x-full').hidden = decision() === 'freeze'; };
    dialog.querySelectorAll('input[name=decision]').forEach(r => r.addEventListener('change', sync)); sync();
    reviewFlow({formId: 'resolve', again: () => resolution(String(id), back), build: async () => {
      const d = decision(), freeze = d === 'freeze', dep = dialog.querySelector('input[name=deposit]:checked')?.value;
      const penalty = freeze ? 0 : num($('penalty').value, 0, 1000000), days = freeze ? 0 : num($('bandays').value, 0, 3650), permanent = !freeze && $('permanent').checked;
      return ['resolution', {event_id: id, refund_all: d === 'refund', pay_winners: d === 'winners', freeze_payouts: freeze,
        winner: d === 'winners' ? Number($('winner').value) : 0,
        return_deposit: !freeze && hasDeposit && dep === 'return', confiscate_deposit: !freeze && hasDeposit && dep === 'confiscate',
        publication_fault: !freeze && hasPublication ? Number($('fault').value) : 0,
        skip_rating_penalty: penalty === 0, rating_penalty: penalty, temp_ban_days: permanent ? 0 : days, permanent_ban: permanent,
        emit_warning: !freeze && $('warning').checked, comment: $('comment').value.trim()}];
    }});
  }

  function withdraw() {
    screen({title: t('Вывод средств', 'Withdraw'), backLabel: t('Действия', 'Actions'), back: actionsTab, body: card('', `<form id="adm-withdraw" class="adm-form">
      <div class="adm-choices">
        <label class="adm-choice"><input type="radio" name="source" value="msig" checked><span>${t('Кошелёк платформы (Multisig)', 'Platform wallet (Multisig)')}<small>${t('Сюда приходят комиссии. Подпись — ключом этого кошелька', 'Fees arrive here. Signed with this wallet key')}</small></span></label>
        <label class="adm-choice"><input type="radio" name="source" value="exchange"><span>${t('Обменник', 'Exchange')}<small>${t('Резерв для обмена. Подпись — ключом владельца обменника', 'Exchange reserve. Signed with the exchange owner key')}</small></span></label></div>
      <label>${t('Токен', 'Token')}<select id="adm-token"></select></label>
      <label>${t('Сумма', 'Amount')}<input id="adm-amount" inputmode="decimal" required autocomplete="off"></label>
      <p id="adm-available" class="adm-hint"></p>
      <label>${t('Получатель: имя кошелька #4ALL, адрес 0:… или адрес официального кошелька (…::…)', 'Recipient: #4ALL wallet name, 0:… address or official wallet address (…::…)')}<input id="adm-dest" required autocomplete="off" spellcheck="false"></label>
      <p class="adm-hint">${t('Деньги маркета (ставки и залоги участников) вывести нельзя.', 'Market funds (participants’ bets and deposits) cannot be withdrawn.')}</p>
      <button class="h4-btn">${t('Проверить', 'Check')}</button></form><div id="adm-review"></div>`), bind() {
      let rows = null;
      const source = () => dialog.querySelector('input[name=source]:checked').value;
      const available = () => {
        const row = rows?.find(r => r.name === source()), token = $('token').value;
        $('available').textContent = row ? t('На балансе: ', 'Balance: ') + formatUnits(row.balances[token.toLowerCase()], decimalsOf(token)) + ' ' + token : '';
      };
      const tokens = () => {
        const list = source() === 'exchange' ? ['NACKL', 'SHELL', 'USDC'] : ['NACKL', 'SHELL', 'USDC', 'VMSHELL'], keep = $('token').value;
        $('token').innerHTML = list.map(x => `<option${x === keep ? ' selected' : ''}>${x}</option>`).join(''); available();
      };
      dialog.querySelectorAll('input[name=source]').forEach(r => r.addEventListener('change', tokens));
      $('token').addEventListener('change', available); tokens();
      const v = revision;
      service.data('balances', {signal: controller.signal}).then(out => { if (revision === v) { rows = out.rows; available(); } }).catch(() => {});
      reviewFlow({formId: 'withdraw', again: withdraw, build: async () => {
        const token = $('token').value;
        const dest = await resolveWallet($('dest').value);
        return ['withdraw', {source: source(), token, amount: amount($('amount').value, decimalsOf(token)), dest: dest.address}, {dest: dest.name}];
      }});
    }});
  }

  function exchange(kind) {
    const tokenSelect = (id, label, value) => `<label>${label}<select id="adm-${id}">${Object.entries(TOKENS).map(([k, n]) => `<option value="${k}"${Number(k) === value ? ' selected' : ''}>${n}</option>`).join('')}</select></label>`;
    const pair = ['rate', 'limits', 'enabled'].includes(kind) ? `<div class="adm-stats">${tokenSelect('from', t('Отдают', 'Give'), 1)}${tokenSelect('to', t('Получают', 'Get'), 2)}</div>` : '';
    let fields = '';
    if (kind === 'rate') fields = `<label><span>${t('Курс: за 1', 'Rate: for 1')} <b id="adm-from-name">NACKL</b> ${t('получают', 'you get')} <b id="adm-to-name">SHELL</b></span><input id="adm-rate" inputmode="decimal" required autocomplete="off" placeholder="0.5"></label>`;
    if (kind === 'limits') fields = `<label>${t('Минимум за один обмен', 'Minimum per exchange')} (<span class="adm-unit">NACKL</span>)<input id="adm-min" inputmode="decimal" value="0" required></label><label>${t('Максимум за один обмен, 0 — без лимита', 'Maximum per exchange, 0 — no limit')} (<span class="adm-unit">NACKL</span>)<input id="adm-max" inputmode="decimal" value="0" required></label>`;
    if (kind === 'enabled') fields = `<div class="adm-choices"><label class="adm-choice"><input type="radio" name="enabled" value="1" checked><span>${t('Включить пару', 'Enable pair')}</span></label><label class="adm-choice"><input type="radio" name="enabled" value="0"><span>${t('Выключить пару', 'Disable pair')}</span></label></div>`;
    if (kind === 'refill') fields = `<p class="adm-hint">${t('Когда газа (VMSHELL) у обменника меньше порога, он сам пополняется на указанную сумму. Значения от 0.000000001 до 1000.', 'When the exchange gas (VMSHELL) drops below the threshold, it refills itself by the amount. Values 0.000000001 to 1000.')}</p><label>${t('Порог, VMSHELL', 'Threshold, VMSHELL')}<input id="adm-threshold" inputmode="decimal" required></label><label>${t('Сумма пополнения, VMSHELL', 'Refill amount, VMSHELL')}<input id="adm-refill" inputmode="decimal" required></label>`;
    if (kind === 'sync') fields = `<p class="adm-hint">${t('Если токены пришли на обменник обычным переводом, он их не видит. Это действие добавит их в резерв для обмена.', 'Tokens sent to the exchange by a plain transfer are not counted. This adds them to the exchange reserve.')}</p>${tokenSelect('token', t('Токен', 'Token'), 1)}`;
    screen({title: (EXCHANGE_TITLE[kind])[en ? 1 : 0], backLabel: t('Действия', 'Actions'), back: actionsTab, body: card('', `<form id="adm-exchange" class="adm-form">${pair}${fields}
      <p class="adm-hint">${t('Подпись — ключом владельца обменника. Текущее значение покажется после проверки.', 'Signed with the exchange owner key. The current value is shown after checking.')}</p>
      <button class="h4-btn">${t('Проверить', 'Check')}</button></form><div id="adm-review"></div>`), bind() {
      const names = () => {
        if (!$('from')) return;
        const from = TOKENS[$('from').value], to = TOKENS[$('to').value];
        if ($('from-name')) { $('from-name').textContent = from; $('to-name').textContent = to; }
        dialog.querySelectorAll('.adm-unit').forEach(n => n.textContent = from);
      };
      if ($('from')) { $('from').addEventListener('change', names); $('to').addEventListener('change', names); names(); }
      reviewFlow({formId: 'exchange', again: () => exchange(kind), build: async () => {
        const request = {kind};
        if (pair) { request.from = Number($('from').value); request.to = Number($('to').value); if (request.from === request.to) throw new Error('ADMIN_PAIR'); }
        if (kind === 'rate') Object.assign(request, rateToFraction($('rate').value, request.from, request.to));
        if (kind === 'limits') { request.min = amount($('min').value, decimalsOf(request.from)); request.max = amount($('max').value, decimalsOf(request.from)); }
        if (kind === 'enabled') request.enabled = dialog.querySelector('input[name=enabled]:checked').value === '1';
        if (kind === 'refill') { request.threshold = amount($('threshold').value, 9); request.amount = amount($('refill').value, 9); }
        if (kind === 'sync') request.token = Number($('token').value);
        return ['exchange', request];
      }});
    }});
  }

  function keyHint(selection) {
    if (selection.kind === 'exchange' || selection.kind === 'withdraw' && selection.request.source === 'exchange') return t('Ключ владельца обменника', 'Exchange owner key');
    if (selection.kind === 'withdraw') return t('Ключ кошелька платформы (Multisig)', 'Platform wallet (Multisig) key');
    return t('Ключ маркета (тот же, что при входе)', 'Market key (same as at sign-in)');
  }

  function authorize(selection, again, config = null, labels = {}) {
    const frozen = structuredClone(selection);
    const review = config ? card(t('Изменение настройки', 'Setting change'), `<div class="adm-kv"><span>${t('Настройка', 'Setting')}</span><strong>${e(config.label)}</strong></div><div class="adm-kv"><span>${t('Было', 'Before')}</span><strong>${e(config.before)}</strong></div><div class="adm-kv"><span>${t('Станет', 'After')}</span><strong>${e(config.after)}</strong></div>`) : adminReviewHTML(frozen, language, labels);
    screen({title: t('Подпись', 'Sign'), backLabel: t('Отмена', 'Cancel'), back: again, body: `${review}${card('', `<form id="adm-sign" class="adm-form">
      <label>${keyHint(frozen)}<input type="password" id="adm-sign-key" autocomplete="off" spellcheck="false" minlength="64" maxlength="64" required></label>
      <p class="adm-hint">${t('Ключ используется только для подписи на этом устройстве и сразу стирается. Действие бесплатное.', 'The key is used only to sign on this device and is erased right away. The action is free.')}</p>
      <button class="h4-btn primary" id="adm-send">${t('Подписать и отправить', 'Sign and send')}</button></form>`)}`, bind() {
      $('sign').onsubmit = async event => {
        event.preventDefault(); if (busy) return; busy = true;
        let key = $('sign-key').value.trim(); $('sign-key').value = ''; const v = revision; $('send').disabled = true; clearError();
        try {
          const result = await service.execute(frozen, key, {signal: controller.signal, onAuthorized: () => screen({title: t('Отправка', 'Sending'), backLabel: t('Действия', 'Actions'), back: actionsTab, body: `<p class="h4-muted" role="status">${t('Отправляем и ждём подтверждения в блокчейне…', 'Sending and waiting for blockchain confirmation…')}</p>`})});
          key = '';
          if (dialog.open && !controller.signal.aborted) { if (frozen.kind === 'config') data = null; await journal(false, result); if (frozen.kind === 'config') void refreshData(); }
        } catch (err) {
          if (dialog.open && !controller.signal.aborted) { if (revision !== v) { await journal(); error(err); } else error(err); }
        } finally { key = ''; busy = false; if (dialog.open && v === revision && $('send')) $('send').disabled = false; }
      };
      $('sign-key').focus();
    }});
  }

  async function refreshData() { try { data = await service.overview({signal: controller.signal}); } catch {} }

  async function journal(recheck = false, result = null, back = overviewTab) {
    const goBack = () => data ? back() : load();
    screen({title: t('Журнал действий', 'Action journal'), backLabel: t('Назад', 'Back'), back: goBack, body: loading()});
    const v = revision;
    try {
      const state = await service[recheck ? 'recheckOperations' : 'operations']({signal: controller.signal}); check(v);
      const label = state => (RESULT[state] || [state, state])[en ? 1 : 0];
      const detail = row => {
        if (row.kind === 'config' && row.details?.key !== undefined) { const item = ITEMS.find(i => i.key === row.details.key); return item ? `${adminConfigLabel(item, language)}: ${adminValueLabel(item, row.details.old_value, language)} → ${adminValueLabel(item, row.details.new_value, language)}` : '#' + row.details.key; }
        if (row.kind === 'resolution' && row.details?.event_id) return t('Событие #', 'Event #') + row.details.event_id;
        if (row.kind === 'exchange' && row.details?.request?.kind) return (EXCHANGE_TITLE[row.details.request.kind] || ['', ''])[en ? 1 : 0];
        return '';
      };
      screen({title: t('Журнал действий', 'Action journal'), backLabel: t('Назад', 'Back'), back: goBack, body: `
        ${result ? `<div class="${['pending', 'rejected', 'not_executed'].includes(result.outcome?.state) ? 'h4-warn' : 'adm-ok'}" role="status">${e(label(result.outcome?.state))}</div>` : ''}
        ${result?.node ? `<p class="h4-warn">${t('Сеть ответила при отправке: ', 'The network replied on sending: ')}${e(result.node)}</p>` : ''}
        ${state.blocked ? `<p class="h4-warn">${t('Сообщение пока не найдено в сети. Если оно дошло, результат появится здесь сам. Если не дошло, нода позволяет доказать это только через 5 минут после отправки. До этого новые действия заблокированы, чтобы не отправить дважды. Журнал проверяет сам каждые 15 секунд.', 'The message is not found on the network yet. If it arrived, the result appears here by itself. If not, the node can prove it only 5 minutes after sending. Until then new actions are blocked to avoid sending twice. The journal re-checks every 15 seconds.')}</p>` : ''}
        <section class="h4-card adm-list">${state.entries.slice().sort((a, b) => b.time_ms - a.time_ms).map(row => `<div class="h4-item"><div class="h4-item-text"><div><strong>${e((KIND_TITLE[row.kind] || [row.kind, row.kind])[en ? 1 : 0])}</strong></div>
          ${detail(row) ? `<div class="h4-muted">${e(detail(row))}</div>` : ''}<div class="h4-muted">${new Date(row.time_ms).toLocaleString(en ? 'en-GB' : 'ru-RU')}</div></div><span class="h4-tag${['pending', 'rejected', 'not_executed'].includes(row.outcome.state) ? ' closed' : ''}">${e(label(row.outcome.state))}</span></div>`).join('') || `<p class="adm-hint">${t('Действий пока нет.', 'No actions yet.')}</p>`}</section>
        <button id="adm-recheck" class="h4-btn" type="button">${t('Проверить результаты', 'Check results')}</button>`, bind() {
          $('recheck').onclick = () => journal(true, null, back);
          if (state.blocked) { const mine = revision; setTimeout(() => { if (dialog.open && revision === mine) journal(true, null, back); }, 15000); }
        }});
    } catch (err) { if (revision === v) { screen({title: t('Журнал действий', 'Action journal'), backLabel: t('Назад', 'Back'), back: goBack, body: ''}); error(err); } }
  }

  // --- Данные
  async function eventsList(page) {
    screen({title: t('Все события', 'All events'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: loading()});
    const v = revision;
    try {
      const out = await service.data('events', {page, signal: controller.signal}); check(v);
      screen({title: t('Все события', 'All events'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: `<section class="h4-card adm-list">${out.events.map(ev => {
        const status = Number(ev.meta.status), token = TOKENS[ev.token];
        return `<div class="h4-item"><div class="h4-item-text"><div>#${e(ev.id)} · ${e(ev.text.title)}</div><div class="h4-muted">${statusName(status, en)} · ${t('пул', 'pool')} ${formatUnits(String(ev.meta.totalPool), decimalsOf(ev.token))} ${token}</div><div class="h4-muted">${t('создатель', 'creator')} ${e(shortAddr(ev.meta.creator))}</div></div>${[3, 4, 7].includes(status) ? `<button type="button" class="h4-btn small primary" data-resolve="${e(ev.id)}">${t('Решить', 'Decide')}</button>` : ''}</div>`;
      }).join('') || `<p class="adm-hint">${t('Событий нет.', 'No events.')}</p>`}</section>
        <div class="adm-pager">${page > 0 ? `<button id="adm-newer" class="h4-btn" type="button">← ${t('Новее', 'Newer')}</button>` : ''}${out.hasMore ? `<button id="adm-older" class="h4-btn" type="button">${t('Старше', 'Older')} →</button>` : ''}</div>`, bind() {
        dialog.querySelectorAll('[data-resolve]').forEach(b => b.onclick = () => resolution(b.dataset.resolve, () => eventsList(page)));
        if ($('newer')) $('newer').onclick = () => eventsList(page - 1);
        if ($('older')) $('older').onclick = () => eventsList(page + 1);
      }});
    } catch (err) { if (revision === v) { screen({title: t('Все события', 'All events'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: `<button id="adm-retry" class="h4-btn" type="button">${t('Повторить', 'Retry')}</button>`, bind() { $('retry').onclick = () => eventsList(page); }}); error(err); } }
  }

  async function walletsList() {
    screen({title: t('Кошельки', 'Wallets'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: loading()});
    const v = revision;
    try {
      walletDirectory = (await service.data('wallets', {signal: controller.signal})).wallets; check(v);
      screen({title: t('Кошельки', 'Wallets') + ' · ' + walletDirectory.length, backLabel: t('Обзор', 'Overview'), back: overviewTab, body: `<input id="adm-wsearch" type="search" placeholder="${t('Имя или адрес', 'Name or address')}" autocomplete="off"><section id="adm-wlist" class="h4-card adm-list"></section>`, bind() {
        const render = () => { const q = $('wsearch').value.trim().toLowerCase(); $('wlist').innerHTML = walletDirectory.filter(w => (w.name + ' ' + w.address).toLowerCase().includes(q)).slice(0, 200)
          .map(w => `<div class="h4-item"><div class="h4-item-text"><div>${e(w.name)}</div><div class="h4-muted" translate="no" style="overflow-wrap:anywhere">${e(w.address)}</div></div></div>`).join('') || `<p class="adm-hint">${s.empty}</p>`; };
        $('wsearch').oninput = render; render();
      }});
    } catch (err) { if (revision === v) { screen({title: t('Кошельки', 'Wallets'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: ''}); error(err); } }
  }

  const CONTRACT = {pm: ['Маркет (PM5)', 'Market (PM5)', 'Ставки и залоги участников'], exchange: ['Обменник', 'Exchange', 'Резерв для обмена'], msig: ['Кошелёк платформы (Multisig)', 'Platform wallet (Multisig)', 'Комиссии платформы'], dappConfig: ['Газ приложения (DappConfig)', 'App gas (DappConfig)', 'Оплачивает газ пользователей']};
  async function balances() {
    screen({title: t('Балансы', 'Balances'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: loading()});
    const v = revision;
    try {
      const out = await service.data('balances', {signal: controller.signal}); check(v);
      screen({title: t('Балансы', 'Balances'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: out.rows.map(row => card(e((CONTRACT[row.name] || [row.name, row.name])[en ? 1 : 0]),
        `${!en && CONTRACT[row.name] ? `<p class="adm-hint" style="margin:-4px 0 6px">${CONTRACT[row.name][2]}</p>` : ''}${['nackl', 'shell', 'usdc', 'vmshell'].map(tk => `<div class="adm-kv"><span>${tk.toUpperCase()}</span><strong translate="no">${formatUnits(row.balances[tk], tk === 'usdc' ? 6 : 9)}</strong></div>`).join('')}
        <p class="h4-muted" translate="no" style="overflow-wrap:anywhere;margin:6px 0">${e(row.address)}</p><button type="button" class="h4-btn small" data-history="${e(row.address)}">${t('История операций', 'Transaction history')}</button>`)).join(''), bind() {
        dialog.querySelectorAll('[data-history]').forEach(b => b.onclick = () => history(b.dataset.history));
      }});
    } catch (err) { if (revision === v) { screen({title: t('Балансы', 'Balances'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: `<button id="adm-retry" class="h4-btn" type="button">${t('Повторить', 'Retry')}</button>`, bind() { $('retry').onclick = balances; }}); error(err); } }
  }

  async function history(account, before = null) {
    screen({title: t('История', 'History'), backLabel: t('Балансы', 'Balances'), back: balances, body: loading()});
    const v = revision;
    try {
      const out = await service.accountHistory(account, before, {signal: controller.signal}); check(v);
      screen({title: t('История', 'History'), backLabel: t('Балансы', 'Balances'), back: balances, body: `<section class="h4-card adm-list">${(out.transactions || []).map(row => `<div class="h4-item"><div class="h4-item-text"><div>${['nackl', 'shell', 'usdc', 'vmshell'].filter(tk => row[tk]).map(tk => `<span class="${String(row[tk]).startsWith('-') ? 'h4-minus' : 'h4-plus'}">${e(row[tk])} ${tk.toUpperCase()}</span>`).join(' · ') || '—'}</div>
        <div class="h4-muted">${new Date(row.timestamp * 1000).toLocaleString(en ? 'en-GB' : 'ru-RU')}${row.counterparty ? ' · ' + e(shortAddr(row.counterparty)) : ''}</div></div></div>`).join('') || `<p class="adm-hint">${t('Операций нет.', 'No transactions.')}</p>`}</section>
        ${out.before ? `<button id="adm-older" class="h4-btn" type="button">${t('Старше', 'Older')} →</button>` : ''}`, bind() { if ($('older')) $('older').onclick = () => history(account, out.before); }});
    } catch (err) { if (revision === v) { screen({title: t('История', 'History'), backLabel: t('Балансы', 'Balances'), back: balances, body: ''}); error(err); } }
  }

  // --- Служебные уведомления
  async function alerts() {
    screen({title: t('Служебные уведомления', 'Service alerts'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: loading()});
    const v = revision;
    try {
      const threshold = await notifications.adminThreshold(); check(v);
      const push = typeof notifications.enrollAdminPush === 'function';
      screen({title: t('Служебные уведомления', 'Service alerts'), backLabel: t('Обзор', 'Overview'), back: overviewTab, body: card(t('Что отслеживается', 'What is monitored'), `<p class="adm-hint">${t('Новые споры и низкий запас газа приложения. Пока админка открыта, проверка идёт на этом устройстве. Чтобы получать уведомления при закрытом сайте, подключите этот браузер на 30 дней.', 'New disputes and low app gas. While the admin is open, checks run on this device. To get alerts with the site closed, authorize this browser for 30 days.')}</p>`) +
        card(t('Порог запаса газа', 'Gas reserve threshold'), `<form id="adm-thr" class="adm-form"><label>${t('Предупредить, если газа меньше, SHELL', 'Warn when gas is below, SHELL')}<input id="adm-threshold" inputmode="decimal" value="${e(threshold)}" required></label><button class="h4-btn">${t('Сохранить', 'Save')}</button></form>`) +
        (push ? card(t('Уведомления при закрытом сайте', 'Alerts with the site closed'), `<div id="adm-push-box" class="adm-form"><button id="adm-push-on" class="h4-btn" type="button">${t('Подключить этот браузер', 'Authorize this browser')}</button><button id="adm-push-off" class="h4-btn" type="button">${t('Отключить', 'Revoke')}</button></div>`) : '') +
        '<p id="adm-status" class="adm-ok" role="status" hidden></p>', bind() {
        const ok = text => { const n = $('status'); n.hidden = false; n.textContent = text; };
        $('thr').onsubmit = async event => { event.preventDefault(); clearError(); try { if (!service.unlocked) throw new Error('ADMIN_LOCKED'); await notifications.setAdminThreshold($('threshold').value.trim()); ok(t('Порог сохранён.', 'Threshold saved.')); } catch (err) { error(err); } };
        if (!push) return;
        $('push-on').onclick = () => {
          $('push-box').innerHTML = `<form id="adm-push" class="adm-form"><label>${t('Ключ маркета', 'Market key')}<input id="adm-push-key" type="password" autocomplete="off" spellcheck="false" required minlength="64" maxlength="64"></label><button class="h4-btn primary">${t('Подключить на 30 дней', 'Authorize for 30 days')}</button></form>`;
          $('push').onsubmit = async event => { event.preventDefault(); let key = $('push-key').value.trim(); $('push-key').value = ''; clearError();
            try { await notifications.enrollAdminPush(key); key = ''; ok(t('Уведомления для этого браузера подключены.', 'Alerts authorized for this browser.')); } catch (err) { error(err); } finally { key = ''; } };
        };
        $('push-off').onclick = async () => { clearError(); try { await notifications.revokeAdminPush(); ok(t('Уведомления отключены.', 'Alerts revoked.')); } catch (err) { error(err); } };
      }});
    } catch (err) { if (revision === v) { overviewTab(); error(err); } }
  }

  const lock = () => { service.clear(); dialog.close(); };
  access.addEventListener('abort', lock, {once: true});
  dialog.addEventListener('cancel', event => { event.preventDefault(); $('back')?.click(); });
  dialog.onclose = () => {
    controller.abort(); access.removeEventListener('abort', lock);
    dialog.querySelectorAll('input[type=password]').forEach(n => n.value = '');
    if (!events) eventsClient?.close?.();
    data = null; walletDirectory = null; dialog.remove();
  };
  document.body.append(dialog);
  dialog.showModal();
  if (service.unlocked) void load(); else gate();
  return dialog;
}
