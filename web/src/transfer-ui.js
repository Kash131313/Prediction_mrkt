import { TRANSFER_TOKENS, displayAmount } from './core/transfer-model.js';
import { formatUnits } from './core/bytes.js';

const messages = {
  ru: {
    title: 'Перевод', history: 'История операций', close: 'Закрыть', back: 'Кошелёк', batch: 'Несколько получателей', recipients: 'Получатель: имя или адрес',
    recipientHint: 'Для нескольких получателей используйте пробелы, новые строки, запятые или точки с запятой. До 100 получателей.',
    token: 'Токен', amount: 'Сумма каждому получателю', review: 'Проверить перевод', preparing: 'Проверяем баланс и комиссию…',
    total: 'Всего', each: 'Каждому', reserve: 'Необходимый сетевой резерв', reserveHint: 'Резерв указан в VMSHELL. Это оценка, итоговая комиссия определяется сетью.',
    confirm: 'Подтвердить перевод', password: 'Пароль кошелька', sending: 'Подготавливаем и отправляем перевод…',
    saved: 'Запрос сохранён. Проверяем его исполнение.', check: 'Проверить состояние', checking: 'Проверяем состояние…', new: 'Новый перевод', edit: 'Изменить данные',
    empty: 'Сохранённых операций пока нет.', id: 'Идентификатор операции', source: 'Исполнение отправителем',
    execution: { true: 'Подтверждено', false: 'Не исполнено', unknown: 'Ожидаем подтверждение' },
    outcomes: { pending: 'Ожидаем подтверждение', delivered: 'Зачислено получателям', rejected: 'Перевод не выполнен', partial: 'Выполнено частично' },
    progress: { pending: 'Ожидаем зачисление', credited: 'Зачислено', not_sent: 'Не отправлено' },
    pending: 'Предыдущая операция ещё проверяется. Для действия маркета откройте «Операции маркета» в профиле. Не повторяйте отправку.',
    unknown: 'Окончательный результат ещё не подтверждён. Используйте проверку состояния; повторная отправка не запускается.',
    errors: {
      TRANSFER_RECIPIENT: 'Проверьте имя или полный адрес получателя.', TRANSFER_NAME_NOT_REGISTERED: 'Это имя не найдено в реестре. Если у получателя есть кошелёк вне #4ALL, укажите его полный адрес.',
      TRANSFER_COUNT: 'Для обычного перевода нужен один получатель. Для пакетного — от 1 до 100.', TRANSFER_DUPLICATE: 'Один адрес указан несколько раз.', TRANSFER_SELF: 'Нельзя переводить самому себе.',
      INVALID_AMOUNT: 'Введите положительную сумму без лишних знаков. Для NACKL/SHELL — до 9 знаков после точки, USDC — до 6.', TRANSFER_AMOUNT: 'Проверьте сумму и общий итог.',
      TRANSFER_BALANCE: 'Недостаточно выбранного токена.', TRANSFER_RESERVE: 'Недостаточно VMSHELL для сетевой комиссии.', TRANSFER_PENDING: 'Сначала проверьте предыдущую операцию: в истории кошелька или в «Операциях маркета» профиля.',
      TRANSFER_EXPIRED: 'Расчёт устарел. Подготовьте перевод заново.', TRANSFER_CHANGED: 'Сетевой резерв увеличился. Подготовьте перевод заново и проверьте новые условия.',
      WALLET_DECRYPT_FAILED: 'Неверный пароль или повреждена локальная копия.', OPERATION_RECORD_INVALID: 'Запись истории не прошла проверку. Новые отправки заблокированы.',
      generic: 'Не удалось завершить проверку. Последние подтверждённые данные сохранены. Повторите проверку состояния.',
    },
  },
  en: {
    title: 'Transfer', history: 'Operation history', close: 'Close', back: 'Wallet', batch: 'Multiple recipients', recipients: 'Recipient: name or address',
    recipientHint: 'Separate recipients with spaces, newlines, commas or semicolons. Up to 100 recipients.',
    token: 'Token', amount: 'Amount per recipient', review: 'Review transfer', preparing: 'Checking balance and network reserve…',
    total: 'Total', each: 'Each recipient', reserve: 'Required network reserve', reserveHint: 'Reserve is in VMSHELL. This is an estimate; the network determines the final fee.',
    confirm: 'Confirm transfer', password: 'Wallet password', sending: 'Preparing and submitting transfer…', saved: 'Request saved. Checking execution.',
    check: 'Check state', checking: 'Checking state…', new: 'New transfer', edit: 'Edit details', empty: 'No saved operations yet.', id: 'Operation ID', source: 'Sender execution',
    execution: { true: 'Confirmed', false: 'Not executed', unknown: 'Awaiting confirmation' },
    outcomes: { pending: 'Awaiting confirmation', delivered: 'Credited to recipients', rejected: 'Transfer not executed', partial: 'Partially completed' },
    progress: { pending: 'Awaiting credit', credited: 'Credited', not_sent: 'Not sent' },
    pending: 'A previous operation is still being checked. For market actions, open Market operations in your profile. Do not repeat the submission.',
    unknown: 'The final result is not confirmed yet. Check its state; no duplicate transfer is sent.',
    errors: {
      TRANSFER_RECIPIENT: 'Check the recipient name or complete address.', TRANSFER_NAME_NOT_REGISTERED: 'Name not found. For a wallet outside #4ALL, enter its complete address.',
      TRANSFER_COUNT: 'A regular transfer needs one recipient. A batch supports 1–100.', TRANSFER_DUPLICATE: 'The same address appears more than once.', TRANSFER_SELF: 'Cannot transfer to yourself.',
      INVALID_AMOUNT: 'Enter a positive decimal amount: up to 9 decimal places for NACKL/SHELL, 6 for USDC.', TRANSFER_AMOUNT: 'Check the amount and total.',
      TRANSFER_BALANCE: 'Insufficient token balance.', TRANSFER_RESERVE: 'Insufficient VMSHELL for the network reserve.', TRANSFER_PENDING: 'Check the previous operation in wallet history or Market operations in your profile.',
      TRANSFER_EXPIRED: 'Review expired. Prepare the transfer again.', TRANSFER_CHANGED: 'The required reserve increased. Prepare and review the new conditions.',
      WALLET_DECRYPT_FAILED: 'Incorrect password or damaged local copy.', OPERATION_RECORD_INVALID: 'History validation failed. New submissions are blocked.',
      generic: 'Could not complete verification. Previously confirmed data is preserved. Check the operation state again.',
    },
  },
};
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

export function openTransferUI({ service, session, language, mode = 'transfer', onBack }) {
  const s = messages[language] || messages.ru, controller = new AbortController(), sessionSignal = session.actionSignal;
  const dialog = document.createElement('dialog'); dialog.className = 'wallet-dialog transfer-dialog';
  let revision = 0, busy = false, checking = false, current = null, review, draft = { recipients: '', amount: '', token: 'NACKL', batchMode: false };
  let checkTimer, automaticChecks = 0;
  const button = (id, label, primary = false) => `<button type="button" id="${id}" class="${primary ? 'primary' : ''}">${escape(label)}</button>`;
  function frame(title, body, bind) {
    if (!dialog.open) return;
    dialog.innerHTML = `<div class="wallet-heading"><h2>${escape(title)}</h2>${button('transfer-close', '×')}</div>${body}<p id="transfer-error" class="error" role="alert" hidden></p>`;
    dialog.querySelector('#transfer-close').setAttribute('aria-label', s.close);
    dialog.querySelector('#transfer-close').onclick = () => dialog.close(); bind?.();
  }
  function checkpoint(version) { controller.signal.throwIfAborted(); if (version !== revision || !dialog.open) throw new Error('SESSION_CHANGED'); }
  function error(err) {
    if (!dialog.open || controller.signal.aborted || err.name === 'AbortError' || err.message === 'SESSION_CHANGED') return;
    const element = dialog.querySelector('#transfer-error'); element.hidden = false; element.textContent = s.errors[err.message] || s.errors.generic;
  }
  function back() { dialog.close(); onBack?.(); }
  function stopAutomaticCheck() { clearTimeout(checkTimer); checkTimer = undefined; }
  function scheduleAutomaticCheck() {
    stopAutomaticCheck();
    if (!dialog.open || checking || current?.entry.outcome !== 'pending' || automaticChecks >= 12) return;
    const version = revision, id = current.entry.message_id;
    checkTimer = setTimeout(() => {
      if (!dialog.open || version !== revision || current?.entry.message_id !== id) return;
      if (document.hidden) { scheduleAutomaticCheck(); return; }
      automaticChecks++; void checkCurrent(true);
    }, 5000);
  }
  async function run(task) {
    if (busy) return; busy = true; const version = revision;
    const buttons = [...dialog.querySelectorAll('button')].filter(b => b.id !== 'transfer-close'); buttons.forEach(b => { b.disabled = true; });
    try { await task(() => checkpoint(version)); } catch (err) { if (version === revision) error(err); }
    finally { if (version === revision) { busy = false; buttons.forEach(b => { if (b.isConnected) b.disabled = false; }); } }
  }
  function transferForm() {
    stopAutomaticCheck(); automaticChecks = 0;
    revision++; busy = false; current = null; review = null; checking = false;
    frame(s.title, `<form id="transfer-form" autocomplete="off"><label>${s.recipients}<textarea id="transfer-recipients" rows="3" maxlength="15000" required autocomplete="off" autocapitalize="off" spellcheck="false">${escape(draft.recipients)}</textarea></label>
      <label class="checkbox"><input id="transfer-batch" type="checkbox" ${draft.batchMode ? 'checked' : ''}>${s.batch}</label><p class="small muted">${s.recipientHint}</p>
      <label>${s.token}<span class="token-select"><img id="transfer-token-icon" src="${TRANSFER_TOKENS[draft.token].icon}" alt=""><select id="transfer-token">${Object.values(TRANSFER_TOKENS).map(t => `<option value="${t.name}" ${t.name === draft.token ? 'selected' : ''}>${t.name}</option>`).join('')}</select></span></label>
      <label>${s.amount}<input id="transfer-amount" inputmode="decimal" type="text" maxlength="100" value="${escape(draft.amount)}" required></label><button type="submit" class="primary">${s.review}</button></form>
      <div class="wallet-actions">${button('transfer-scan',language==='en'?'Scan QR':'Сканировать QR')}${button('transfer-history', s.history)}${button('transfer-back', s.back)}</div>`, () => {
      dialog.querySelector('#transfer-scan').onclick=async()=>{const version=revision;const {scanWalletQr}=await import('./qr-ui.js');if(version!==revision||!dialog.open||controller.signal.aborted)return;scanWalletQr({language,signal:controller.signal,onCode:recipient=>{if(version!==revision||!dialog.open)return;const field=dialog.querySelector('#transfer-recipients');field.value=dialog.querySelector('#transfer-batch').checked&&field.value.trim()?field.value.trim()+'\n'+recipient:recipient;}});};
      dialog.querySelector('#transfer-back').onclick = back;
      dialog.querySelector('#transfer-history').onclick = () => void history();
      dialog.querySelector('#transfer-token').onchange = event => { dialog.querySelector('#transfer-token-icon').src = TRANSFER_TOKENS[event.target.value].icon; };
      dialog.querySelector('#transfer-form').onsubmit = event => {
        event.preventDefault();
        draft = { recipients: dialog.querySelector('#transfer-recipients').value, token: dialog.querySelector('#transfer-token').value,
          amount: dialog.querySelector('#transfer-amount').value.trim().replace(',', '.'), batchMode: dialog.querySelector('#transfer-batch').checked };
        void run(async check => {
          const status = document.createElement('p'); status.role = 'status'; status.textContent = s.preparing; dialog.append(status);
          try { review = await service.prepare(draft, { signal: controller.signal }); check(); reviewFrame(); }
          finally { status.remove(); }
        });
      };
    });
  }
  function reviewText() {
    const token = TRANSFER_TOKENS[review.token];
    return `<div class="token"><img src="${token.icon}" alt="">${token.name}</div><dl><dt>${s.each}</dt><dd>${escape(displayAmount(review.amountEachNano, review.token))} ${token.name}</dd>
      <dt>${s.total}</dt><dd><strong>${escape(displayAmount(review.totalNano, review.token))} ${token.name}</strong></dd>
      <dt>${s.reserve}</dt><dd>${escape(formatUnits(review.reserveNano))} VMSHELL</dd></dl><p class="small muted">${s.reserveHint}</p>
      <ol class="transfer-recipients">${review.recipientRefs.map(ref => `<li><span translate="no">${escape(ref.value)}</span>${ref.value !== ref.address ? `<div class="small muted" translate="no">${escape(ref.address)}</div>` : ''}</li>`).join('')}</ol>`;
  }
  function reviewFrame() {
    frame(s.title, reviewText() + `<div class="wallet-actions">${button('transfer-confirm', s.confirm, true)}${button('transfer-edit', s.edit)}</div>`, () => {
      dialog.querySelector('#transfer-edit').onclick = transferForm;
      dialog.querySelector('#transfer-confirm').onclick = authorization;
    });
  }
  function authorization() {
    if (busy) return;
    frame(s.confirm, reviewText() + `<form id="transfer-authorize"><label>${s.password}<input id="transfer-password" type="password" autocomplete="current-password" maxlength="256" required></label><button class="primary" type="submit">${s.confirm}</button></form>`, () => {
      dialog.querySelector('#transfer-password').focus();
      dialog.querySelector('#transfer-authorize').onsubmit = event => {
        event.preventDefault();
        void run(async check => {
          let password = dialog.querySelector('#transfer-password').value; dialog.querySelector('#transfer-password').value = '';
          let authorized = false;
          try {
            const result = await service.submit(review, password, { signal: controller.signal,
              onAuthorized: () => { check(); authorized = true; frame(s.title, `<p role="status">${s.sending}</p>`); },
              onReserved: record => { check(); current = record; operationFrame(); },
            });
            check();
            // A manual/automatic receipt check can finish before the POST
            // reply. Its newer proof must never be replaced by the initial row.
            if (current?.entry.message_id !== result.record.entry.message_id) current = result.record;
            operationFrame(); if (current.entry.outcome === 'pending') void checkCurrent();
          } catch (err) {
            check();
            if (authorized && !current) frame(s.title, `<div class="wallet-actions">${button('transfer-restart', s.edit)}${button('transfer-history', s.history)}</div>`, () => {
              dialog.querySelector('#transfer-restart').onclick = transferForm; dialog.querySelector('#transfer-history').onclick = () => void history();
            });
            throw err;
          } finally { password = ''; }
        });
      };
    });
  }
  function operationFrame() {
    const entry = current.entry, token = TRANSFER_TOKENS[entry.token];
    frame(s.outcomes[entry.outcome], `<div class="token"><img src="${token.icon}" alt="">${token.name}</div>
      <p>${s.each}: ${escape(displayAmount(entry.amount_each_nano, entry.token))} ${token.name}</p>
      <p class="small muted">${s.id}</p><p class="wallet-address" translate="no">${entry.message_id}</p>
      <p>${s.source}: ${s.execution[entry.execution === null ? 'unknown' : String(entry.execution)]}</p>
      <ol class="transfer-recipients">${entry.progress.map(p => `<li><span translate="no">${p.address}</span><div class="small muted">${s.progress[p.status]}</div></li>`).join('')}</ol>
      ${entry.outcome === 'pending' ? `<p class="small muted">${s.unknown}</p>` : ''}<div class="wallet-actions">
      ${entry.outcome === 'pending' ? button('transfer-check', checking ? s.checking : s.check) : ''}${button('transfer-history', s.history)}${button('transfer-new', s.new)}${button('transfer-back', s.back)}</div>`, () => {
      const check = dialog.querySelector('#transfer-check'); if (check) { check.disabled = checking; check.onclick = () => void checkCurrent(); }
      dialog.querySelector('#transfer-history').onclick = () => void history();
      dialog.querySelector('#transfer-new').disabled = entry.execution === null;
      dialog.querySelector('#transfer-new').onclick = transferForm; dialog.querySelector('#transfer-back').onclick = back;
    });
    scheduleAutomaticCheck();
  }
  async function checkCurrent(automatic = false) {
    if (checking || !current || !dialog.open) return;
    stopAutomaticCheck(); if (!automatic) automaticChecks = 0;
    const version = revision, id = current.entry.message_id; checking = true; operationFrame();
    try { const result = await service.recheck(id, { signal: controller.signal }); checkpoint(version); if (current?.entry.message_id === id) current = result; }
    catch (err) { if (version === revision) { checking = false; operationFrame(); error(err); return; } }
    finally { if (version === revision) checking = false; }
    if (version === revision && dialog.open && current?.entry.message_id === id) operationFrame();
  }
  async function history() {
    stopAutomaticCheck(); automaticChecks = 0;
    const version = ++revision; busy = false; checking = false; current = null; review = null;
    frame(s.history, `<p role="status">${s.checking}</p>`);
    try {
      const state = await service.state(); checkpoint(version);let saved={records:[],stale:false},historyFailed=false;if(typeof service.savedHistory==='function')try{saved=await service.savedHistory({signal:controller.signal});}catch{checkpoint(version);historyFailed=true;}checkpoint(version);const archivedIds=new Set(saved.records.map(r=>r.id)),operations=state.records.filter(r=>r.entry.outcome==='pending'||!r.entry.progress.every(p=>p.message_id&&archivedIds.has(p.message_id)));
      frame(s.history, `${state.blocked ? `<p class="small muted">${s.pending}</p>` : ''}<div class="wallet-actions">${button('transfer-new', s.new)}${button('transfer-back', s.back)}</div>
        <div class="transfer-history">${operations.map((record, i) => `<button type="button" class="transfer-history-row" data-operation="${i}"><strong>${s.outcomes[record.entry.outcome]}</strong>
          <span class="token"><img src="${TRANSFER_TOKENS[record.entry.token].icon}" alt="">${escape(displayAmount(record.entry.amount_each_nano, record.entry.token))} ${record.entry.token} × ${record.entry.recipients.length}</span>
          <span class="small muted">${escape(new Date(record.entry.created_at * 1000).toLocaleString(language))}</span></button>`).join('')}</div><div class="transfer-history">${saved.records.map(row=>`<article class="transfer-history-row"><strong>${row.is_incoming?(language==='en'?'Incoming transfer':'Входящий перевод'):(language==='en'?'Outgoing transfer':'Исходящий перевод')}</strong>${Object.values(TRANSFER_TOKENS).filter(token=>row[token.name.toLowerCase()]).map(token=>`<span class="token"><img src="${token.icon}" alt="">${escape(row[token.name.toLowerCase()])} ${token.name}</span>`).join('')}${row.vmshell?`<span class="small muted">${escape(row.vmshell)} VMSHELL</span>`:''}<span>${escape(row.counterparty)}</span><span class="small muted">${escape(new Date(row.timestamp*1000).toLocaleString(language))} · ${row.delivery_status==='credited'?(language==='en'?'Credited':'Зачислено'):(language==='en'?'Sent':'Отправлено')}</span></article>`).join('')}</div>${!operations.length&&!saved.records.length ? `<p>${s.empty}</p>` : ''}${historyFailed||saved.stale?`<p class="error" role="status">${language==='en'?'Could not refresh history. Existing records are preserved.':'Не удалось обновить историю. Сохранённые записи остаются доступными.'}</p>`:''}`, () => {
        dialog.querySelector('#transfer-new').disabled = state.blocked;
        dialog.querySelector('#transfer-new').onclick = transferForm; dialog.querySelector('#transfer-back').onclick = back;
        dialog.querySelectorAll('[data-operation]').forEach(button => { button.onclick = () => { revision++; busy = false; checking = false; current = operations[Number(button.dataset.operation)]; operationFrame(); }; });
      });
    } catch (err) { if (version === revision) error(err); }
  }
  function dispose() {
    stopAutomaticCheck();
    revision++; controller.abort(); dialog.querySelectorAll('input,textarea').forEach(input => { input.value = ''; });
    dialog.replaceChildren(); dialog.remove(); sessionSignal.removeEventListener('abort', dispose); window.removeEventListener('pagehide', dispose);
  }
  dialog.onclose = dispose; sessionSignal.addEventListener('abort', dispose, { once: true }); window.addEventListener('pagehide', dispose);
  document.body.append(dialog); dialog.showModal();
  if (mode === 'history') void history(); else transferForm();
}
