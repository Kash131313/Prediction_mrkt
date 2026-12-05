import {SECONDARY_ACTIONS} from './core/secondary-action-model.js';
import {secondaryText,secondaryReviewHTML} from './secondary-action-ui.js';
import { positionClaimText } from './position-claim-ui.js';
import { settlementBatchText } from './settlement-batch-ui.js';
import { completionText, completionOutcome } from './completion-ui.js';
import { disputeText } from './dispute-ui.js';
import { privateResultText } from './private-result-ui.js';
import { cancellationText } from './cancellation-ui.js';
import { resolutionText } from './resolution-ui.js';
import { creationText, privateCreationText, creationFormHTML, readCreationForm, creationReviewHTML } from './event-creation-ui.js';
import { creationDraft } from './core/event-creation.js';
import { TOKENS } from './core/market.js';
import { marketPayment } from './core/market-action-model.js';
import { formatUnits, parseUnits } from './core/bytes.js';

const text = {
  ru: { betTitle: 'Ставка на событие', betConfirm: 'Сделать ставку', choose: 'Выберите исход', enterAmount: 'Сумма ставки', next: 'Проверить ставку', edit: 'Изменить ставку', limits: 'Лимиты ставки', unlimited: 'без верхнего лимита', balance: 'Ваш баланс', creator: 'Комиссия создателя при расчёте', betDescription: 'Ставка поступит в публичный пул выбранного исхода.', betAccepted: 'Ставка принята', acceptTitle: 'Принятие приглашения', acceptConfirm: 'Принять приглашение', amount: 'Ваша ставка', outcome: 'Ваш исход', platform: 'Комиссия платформы при расчёте', deadline: 'Приём до', position: 'Позиция', accepted: 'Приглашение принято', refunded: 'Ставка возвращена', acceptedHint: 'Позиция создана.', refundedHint: 'Ставка не принята. Деньги зачислены обратно в кошелёк.', acceptDescription: 'Вы вносите такую же ставку, как создатель пари. Дополнительная комиссия создания события не взимается.', conditions: 'Условия', source: 'Источник', title: 'Отказ от приглашения', history: 'Операции маркета', close: 'Закрыть', back: 'Назад', confirm: 'Подтвердить отказ',
    description: 'Приглашение будет отклонено, частное событие отменено. Токены ставки не списываются.', reserve: 'Минимальный сетевой резерв',
    reserveHint: 'Резерв нужен для сетевой комиссии. Это не сумма списания: итоговую комиссию определяет сеть.',
    password: 'Пароль кошелька', authorize: 'Подтвердить', cancel: 'Отмена', preparing: 'Проверяем условия и баланс…', sending: 'Подготавливаем запрос…',
    pending: 'Ожидаем подтверждение', declined: 'Приглашение отклонено', rejected: 'Отказ не выполнен',
    pendingHint: 'Проверяем сохранённый запрос. Повторная отправка не запускается.', declinedHint: 'Частное событие отменено.', feeHint: 'Сетевая комиссия могла списаться.',
    check: 'Проверить состояние', checking: 'Проверяем состояние…', id: 'Идентификатор запроса', event: 'Событие', empty: 'Сохранённых операций маркета пока нет.',
    blocked: 'Предыдущая операция ещё проверяется. Новое действие будет доступно после подтверждения результата.',
    errors: { PRIVATE_CREATION_FORM:'Проверьте соперника, исход и положительную сумму ставки.', PRIVATE_OPPONENT_DAPP:'Адрес относится к другому DApp. Его идентификатор не изменён.', PRIVATE_OPPONENT_SELF:'Нельзя создать пари с самим собой.', PRIVATE_OPPONENT_NOT_FOUND:'Это имя не найдено. Проверьте имя или укажите настоящий адрес кошелька.', TRANSFER_RECIPIENT:'Проверьте имя или адрес соперника.', CREATION_FORM: 'Проверьте поля и оба разных исхода.', CREATION_TEXT: 'Тексты должны быть на английском и в пределах разрешённой длины.', CREATION_SOURCE: 'Укажите полную ссылку http:// или https:// без пробелов и пароля.', CREATION_TIME: 'Проверьте даты UTC и разрешённые сроки события.', CREATION_BLOCKED: 'Создание недоступно по рейтингу или ограничениям кошелька.', CREATION_ACTIVE_LIMIT: 'Достигнут лимит активных событий.', CREATION_TERMS: 'Не удалось проверить условия создания.', INVALID_AMOUNT: 'Введите точную положительную сумму без округления.', BET_UNAVAILABLE: 'Приём ставок закрыт или недоступен этому кошельку.', BET_LIMIT: 'Сумма вне лимитов события.', INVALID_BET_TERMS: 'Не удалось проверить условия ставки.', BET_POOL_OVERFLOW: 'Ставка превышает допустимый размер пула.', MARKET_BALANCE: 'Недостаточно токенов для ставки.', INVALID_INVITATION_TERMS: 'Не удалось проверить условия приглашения. Обновите событие.', INVITATION_UNAVAILABLE: 'Приглашение уже принято, отменено или адресовано другому кошельку.', MARKET_PENDING: 'Сначала проверьте предыдущую операцию. Переводы находятся в истории кошелька.',
      MARKET_RESERVE: 'Для сетевой комиссии требуется не менее 0.01 VMSHELL.', MARKET_REVIEW_EXPIRED: 'Подтверждение устарело. Откройте действие заново.',
      MARKET_REVIEW_CHANGED: 'Условия изменились. Откройте действие заново.', WALLET_DECRYPT_FAILED: 'Неверный пароль или повреждена локальная копия.',
      generic: 'Не удалось завершить проверку. Проверьте состояние сохранённого запроса позже.' } },
  en: { betTitle: 'Bet on event', betConfirm: 'Place bet', choose: 'Choose outcome', enterAmount: 'Stake amount', next: 'Review bet', edit: 'Edit bet', limits: 'Stake limits', unlimited: 'no upper limit', balance: 'Your balance', creator: 'Creator fee on settlement', betDescription: 'Your stake goes into the public pool of the selected outcome.', betAccepted: 'Bet accepted', acceptTitle: 'Accept invitation', acceptConfirm: 'Accept invitation', amount: 'Your stake', outcome: 'Your outcome', platform: 'Platform fee on settlement', deadline: 'Deadline', position: 'Position', accepted: 'Invitation accepted', refunded: 'Stake refunded', acceptedHint: 'Your position was created.', refundedHint: 'The stake was not accepted. The funds were credited back to your wallet.', acceptDescription: 'You match the creator’s stake. No additional event creation fee is charged.', conditions: 'Conditions', source: 'Source', title: 'Decline invitation', history: 'Market operations', close: 'Close', back: 'Back', confirm: 'Confirm decline',
    description: 'This invitation will be declined and the private event cancelled. No stake tokens are spent.', reserve: 'Minimum network reserve',
    reserveHint: 'The reserve covers network fees. It is not a charge: the network determines the final fee.',
    password: 'Wallet password', authorize: 'Confirm', cancel: 'Cancel', preparing: 'Checking conditions and balance…', sending: 'Preparing request…',
    pending: 'Awaiting confirmation', declined: 'Invitation declined', rejected: 'Decline not executed',
    pendingHint: 'Checking the saved request. No duplicate request is sent.', declinedHint: 'The private event was cancelled.', feeHint: 'A network fee may have been charged.',
    check: 'Check state', checking: 'Checking state…', id: 'Request ID', event: 'Event', empty: 'No saved market operations yet.',
    blocked: 'A previous operation is still being checked. A new action needs its confirmed result.',
    errors: { PRIVATE_CREATION_FORM:'Check the opponent, outcome and positive stake.', PRIVATE_OPPONENT_DAPP:'The address belongs to another DApp. Its ID was not changed.', PRIVATE_OPPONENT_SELF:'You cannot invite your own wallet.', PRIVATE_OPPONENT_NOT_FOUND:'Name not found. Check it or provide the actual wallet address.', TRANSFER_RECIPIENT:'Check the opponent name or address.', CREATION_FORM: 'Check all fields and two different outcomes.', CREATION_TEXT: 'Use English text within the allowed lengths.', CREATION_SOURCE: 'Use a full http(s) URL without spaces or credentials.', CREATION_TIME: 'Check UTC dates and permitted event duration.', CREATION_BLOCKED: 'Creation is restricted by rating or wallet policy.', CREATION_ACTIVE_LIMIT: 'Active event limit reached.', CREATION_TERMS: 'Could not verify creation terms.', INVALID_AMOUNT: 'Enter an exact positive amount without rounding.', BET_UNAVAILABLE: 'Betting is closed or unavailable to this wallet.', BET_LIMIT: 'Stake is outside the event limits.', INVALID_BET_TERMS: 'Could not verify bet terms.', BET_POOL_OVERFLOW: 'The stake exceeds pool capacity.', MARKET_BALANCE: 'Insufficient tokens for this stake.', INVALID_INVITATION_TERMS: 'Could not verify invitation terms. Refresh the event.', INVITATION_UNAVAILABLE: 'The invitation was already accepted, cancelled, or belongs to another wallet.', MARKET_PENDING: 'Check the previous operation first. Transfers are in wallet history.',
      MARKET_RESERVE: 'At least 0.01 VMSHELL is required for the network reserve.', MARKET_REVIEW_EXPIRED: 'Review expired. Open the action again.',
      MARKET_REVIEW_CHANGED: 'Conditions changed. Open the action again.', WALLET_DECRYPT_FAILED: 'Incorrect password or damaged local copy.',
      generic: 'Could not complete verification. Check the saved request again later.' } },
};
const escape = value => String(value).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const publicationText = {
  ru:{title:'Публикация частного пари',confirm:'Согласиться на публикацию',amount:'Ваш залог публикации',description:'Для публикации нужно согласие обеих сторон с отдельным залогом каждой. После второго согласия пари станет доступно для публичных ставок.',otherYes:'Другая сторона уже согласилась.',otherNo:'Ожидается согласие другой стороны.',approved:'Ваше согласие на публикацию принято',published:'Пари опубликовано',refunded:'Залог публикации возвращён',rejected:'Запрос публикации не отправлен',approvedHint:'Ваш залог внесён. Второе согласие проверяется при обновлении события.',publishedHint:'Обе стороны согласились. Пари стало публичным.',refundedHint:'Публикация этим запросом не выполнена. Весь внесённый залог зачислен обратно в кошелёк.'},
  en:{title:'Publish private bet',confirm:'Agree to publication',amount:'Your publication deposit',description:'Both participants must consent and pay a separate deposit. The second approval opens the bet to public stakes.',otherYes:'The other participant has approved.',otherNo:'Awaiting the other participant’s approval.',approved:'Your publication approval was accepted',published:'Bet published',refunded:'Publication deposit refunded',rejected:'Publication request not sent',approvedHint:'Your deposit was paid. Refresh the event to check the other participant’s consent.',publishedHint:'Both participants approved. The bet is now public.',refundedHint:'This request did not publish the bet. The full deposit was credited back to your wallet.'},
};
export function openMarketAction({ service, session, language, eventId, mode = 'review', action = 'reject', positionId, onDone }) {
  const s = text[language] || text.ru, access = session.actionSignal, controller = new AbortController();
  if (!session.identity || access.aborted) throw new Error('SESSION_CHANGED');
  const dialog = document.createElement('dialog'); dialog.className = 'wallet-dialog transfer-dialog market-action-dialog';
  let review, options, selection=positionId?{betId:positionId}:undefined, draft, current, busy = false, checking = false, revision = 0, timer, checks = 0, disposed = false;
  const button = (id, label, primary = false) => `<button type="button" id="market-action-${id}" class="${primary ? 'primary' : ''}">${escape(label)}</button>`;
  const ct = creationText[language] || creationText.ru, pt=privateCreationText[language]||privateCreationText.ru, creating=['create','create-private'].includes(action), privateMode=action==='create-private';
  const trading=SECONDARY_ACTIONS.includes(action),sst=secondaryText[language]||secondaryText.ru;
  const claiming=action==='claim',clt=positionClaimText[language]||positionClaimText.ru;
  const settling=action==='settle',st=settlementBatchText[language]||settlementBatchText.ru;
  const completing=['finalize','timeout'].includes(action),ft=completionText[language]||completionText.ru;
  const disputing=['dispute','private-dispute'].includes(action),dt=disputeText[language]||disputeText.ru;
  const proposing=action==='private-propose',confirming=action==='private-confirm',privateResult=proposing||confirming,prt=privateResultText[language]||privateResultText.ru;
  const cat=cancellationText[language]||cancellationText.ru;
  const rt=resolutionText[language]||resolutionText.ru;
  const pub=publicationText[language]||publicationText.ru;
  const title = trading?sst[action]:claiming?clt.title:settling?st.title:completing?(action==='finalize'?ft.finalizeTitle:ft.timeoutTitle):disputing?dt.title:privateResult?(confirming?prt.confirmTitle:prt.proposalTitle):action==='cancel'?cat.title:action==='resolve'?rt.title:action==='publish'?pub.title:creating ? privateMode?pt.title:ct.title : action === 'bet' ? s.betTitle : action === 'accept' ? s.acceptTitle : s.title;
  const outcomeLabel = record => record.kind==='secondary_trade'?sst[record.entry.outcome]:record.kind==='position_claim'&&record.entry.outcome!=='pending'?clt[record.entry.outcome]:record.kind==='settlement_batch'&&record.entry.outcome!=='pending'?st[record.entry.outcome]:['event_finalization','event_timeout'].includes(record.kind)&&record.entry.outcome!=='pending'?completionOutcome(record,ft):record.kind==='event_dispute'&&record.entry.outcome!=='pending'?dt[record.entry.outcome]:record.kind==='private_result'&&record.entry.outcome!=='pending'?prt[record.entry.outcome]:record.kind==='event_cancellation'&&record.entry.outcome!=='pending'?cat[record.entry.outcome]:record.kind==='public_resolution'&&record.entry.outcome!=='pending'?(record.entry.resolution.refund_mode===6?rt.noMarket:rt[record.entry.outcome]):record.kind==='private_publication'&&record.entry.outcome!=='pending'?(record.entry.outcome==='approved'?(record.entry.publication.published?pub.published:pub.approved):pub[record.entry.outcome]):record.entry.outcome === 'created' ? record.kind==='private_event_creation'?pt.created:ct.created : ['public_event_creation','private_event_creation'].includes(record.kind) && ['refunded','rejected'].includes(record.entry.outcome) ? (record.entry.outcome==='refunded' ? language==='en'?'Funds refunded':'Средства возвращены' : language==='en'?'Creation not executed':'Создание не выполнено') : record.kind === 'public_bet' && record.entry.outcome === 'accepted' ? s.betAccepted : marketPayment(record.entry) && record.entry.outcome === 'rejected'
    ? (language === 'en' ? 'Stake not sent' : 'Ставка не отправлена') : s[record.entry.outcome];
  const find = id => dialog.querySelector('#market-action-' + id);
  function stop() { clearTimeout(timer); timer = undefined; }
  function checkpoint(version = revision) { controller.signal.throwIfAborted(); if (version !== revision || !dialog.open) throw new Error('SESSION_CHANGED'); }
  function frame(title, body, bind) {
    if (!dialog.open || disposed) return;
    dialog.innerHTML = `<div class="wallet-heading"><h2>${escape(title)}</h2>${button('close', '×')}</div>${body}<p id="market-action-error" class="error" role="alert" hidden></p>`;
    find('close').setAttribute('aria-label', s.close); find('close').onclick = () => dialog.close(); bind?.();
  }
  function error(err) { if (disposed || err.name === 'AbortError' || err.message === 'SESSION_CHANGED') return;
    const pubErrors=language==='en'?{PUBLICATION_UNAVAILABLE:'Publication is unavailable, already approved, or the deadline passed.',PUBLICATION_ZERO_DEPOSIT:'Zero-deposit publication is unavailable: the contract cannot prove the first approval.',PUBLICATION_TERMS:'Could not verify the publication deposit.'}:{PUBLICATION_UNAVAILABLE:'Публикация недоступна, согласие уже дано или срок истёк.',PUBLICATION_ZERO_DEPOSIT:'Публикация с нулевым залогом недоступна: контракт не позволяет проверить первое согласие.',PUBLICATION_TERMS:'Не удалось проверить залог публикации.'};
    const node = find('error'); if (node) { node.hidden = false; node.textContent = (err.message==='CLAIM_UNAVAILABLE'?clt.unavailable:null) || (err.message==='SETTLEMENT_UNAVAILABLE'?st.unavailable:null) || (err.message==='COMPLETION_UNAVAILABLE'?ft.unavailable:null) || (err.message==='DISPUTE_UNAVAILABLE'?dt.unavailable:null) || prt.errors[err.message] || cat.errors[err.message] || rt.errors[err.message] || pubErrors[err.message] || s.errors[err.message] || s.errors.generic;
      if(err.message==='BET_LIMIT'&&err.limits&&TOKENS[err.limits.tokenId]) {const t=TOKENS[err.limits.tokenId];try{node.textContent+=` ${language==='en'?'Limits':'Лимиты'}: ${formatUnits(err.limits.minNano,t.decimals)} — ${err.limits.maxNano==='0'?(language==='en'?'no upper limit':'без верхнего лимита'):formatUnits(err.limits.maxNano,t.decimals)} ${t.name}.`;}catch{}} } }
  function paymentText(quote) {
    const token = TOKENS[quote.tokenId];
    return `<div class="token"><img src="${token.icon}" alt="">${token.name}</div><dl>
      <dt>${action==='publish'?pub.amount:s.amount}</dt><dd translate="no"><strong>${formatUnits(quote.amountNano, token.decimals)} ${token.name}</strong></dd>
      ${action==='publish'?`<dt>${language==='en'?'Other participant':'Другая сторона'}</dt><dd>${quote.otherApproved?pub.otherYes:pub.otherNo}</dd>`:`<dt>${s.outcome}</dt><dd class="original">${escape(quote.outcomeName)}</dd><dt>${s.platform}</dt><dd>${quote.platformPercent}%</dd>`}
      ${action === 'bet' ? `<dt>${s.creator}</dt><dd>${quote.creatorPercent}%</dd>` : ''}<dt>${s.deadline}</dt><dd>${escape(new Date(quote.bettingDeadline * 1000).toLocaleString(language))}</dd></dl>
      <details><summary>${s.conditions}</summary><p class="original">${escape(quote.conditions)}</p><p>${s.source}</p><p class="original">${escape(quote.source)}</p></details>`;
  }
  function reviewFrame() {
    frame(action==='cancel'?(review.expectedMode===4?cat.invite:cat.empty):title, `${creating ? creationReviewHTML(language, review) : `${review.title?`<h3 class="original">${escape(review.title)}</h3>`:''}<p>${s.event}: #${review.eventId}</p>${action==='cancel'?'':`<p>${trading?(action==='purchase'?sst.purchaseDescription:sst.description):claiming?clt.description:settling?st.description:completing?(action==='finalize'?ft.finalizeDescription:ft.timeoutDescription):disputing?dt.description:privateResult?(confirming?prt.confirmDescription:prt.description):action==='resolve'?rt.description:action==='publish'?pub.description:action === 'bet' ? s.betDescription : action === 'accept' ? s.acceptDescription : s.description}</p>`}
      ${trading?secondaryReviewHTML(review,language):''}
      ${claiming?`<p>${clt.position}: #${escape(review.betId)}</p><p class="token"><img src="${TOKENS[review.tokenId].icon}" alt=""><strong translate="no">${formatUnits(review.amountNano,TOKENS[review.tokenId].decimals)} ${TOKENS[review.tokenId].name}</strong></p>`:''}
      ${settling?`<p>${st.progress}: <span translate="no">${escape(review.startIndex)} / ${escape(review.total)}</span></p><p>${st.size}: ${review.batchSize}</p>`:''}
      ${completing?`<p>${ft.end}: ${escape(new Date(review.end*1000).toLocaleString(language))}</p>${action==='finalize'?`<p>${ft.outcome}: <strong class="original">${escape(review.outcomeName)}</strong></p>`:`<p>${ft['mode'+review.expectedMode]}</p>`}`:''}
      ${disputing?`<p>${dt.outcome}: <strong class="original">${escape(review.outcomeName)}</strong></p><p>${dt.end}: ${escape(new Date(review.end*1000).toLocaleString(language))}</p>`:''}
      ${action==='resolve'||privateResult?`<p>${s.outcome}: <strong class="original">${escape(review.outcomeName)}</strong></p><p>${rt.deadline}: ${escape(new Date(review.resolveBy*1000).toLocaleString(language))}</p><details><summary>${s.conditions}</summary><p class="original">${escape(review.conditions)}</p><p class="original">${escape(review.source)}</p></details>`:''}
      ${['accept', 'bet','publish'].includes(action) ? paymentText(review) : ''}`}
      <p>${s.reserve}: <strong translate="no">${formatUnits(review.reserveNano)} VMSHELL</strong></p>${action==='cancel'?'':`<p class="small muted">${s.reserveHint}</p>`}
      <div class="wallet-actions">${button('confirm', trading?sst.confirm:claiming?clt.confirm:settling?st.confirm:completing?ft.confirm:disputing?dt.confirm:privateResult?(confirming?prt.confirm:prt.proposalConfirm):action==='cancel'?cat.confirm:action==='resolve'?rt.confirm:action==='publish'?pub.confirm:creating ? privateMode?pt.confirm:ct.confirm : action === 'bet' ? s.betConfirm : action === 'accept' ? s.acceptConfirm : s.confirm, true)}${trading&&['listing-create','listing-edit'].includes(action)?button('edit',sst['listing-edit']):creating ? button('edit', privateMode?pt.edit:ct.edit) : action === 'resolve'||proposing ? button('edit', rt.edit) : action === 'bet' ? button('edit', s.edit) : ''}${button('history', s.history)}</div>`, () => {
      if (find('edit')) find('edit').onclick = trading?secondaryForm:creating ? createForm : action==='resolve'||proposing?resolutionForm:betForm;
      find('confirm').onclick = passwordFrame; find('history').onclick = () => void history();
    });
  }
  function passwordFrame() {
    frame(title, `<form id="market-action-form" autocomplete="off"><label for="market-action-password">${s.password}</label>
      <input id="market-action-password" type="password" maxlength="1000" autocomplete="off" required>
      <div class="wallet-actions"><button class="primary" type="submit">${s.authorize}</button>${button('cancel', s.cancel)}</div></form>`, () => {
      find('cancel').onclick = reviewFrame; find('password').focus();
      find('form').onsubmit = event => {
        event.preventDefault(); if (busy) return; busy = true; const version = revision;
        let password = find('password').value; find('password').value = '';
        dialog.querySelectorAll('button:not(#market-action-close),input').forEach(node => { node.disabled = true; });
        void (async () => {
          let authorized = false;
          try {
            const result = await service.submit(review, password, { signal: controller.signal,
              onAuthorized: () => { checkpoint(version); authorized = true; password = ''; frame(title, `<p role="status">${s.sending}</p>`); },
              onReserved: record => { checkpoint(version); current = record; operationFrame(); void checkCurrent(); } });
            checkpoint(version);
            // An automatic receipt can beat the HTTP acknowledgement.
            if (current?.entry.message_id !== result.record.entry.message_id) current = result.record;
            operationFrame();
          } catch (err) {
            if (!disposed && version === revision) {
              if (authorized && !current) frame(title, `<div class="wallet-actions">${button('history', s.history)}${button('close-review', s.close)}</div>`, () => {
                find('history').onclick = () => void history(); find('close-review').onclick = () => dialog.close();
              });
              error(err);
            }
          } finally { password = ''; if (version === revision) { busy = false; dialog.querySelectorAll('input,button').forEach(node => { node.disabled = false; }); } }
        })();
      };
    });
  }
  function schedule() {
    stop(); if (!dialog.open || checking || current?.entry.outcome !== 'pending' || checks >= 12) return;
    timer = setTimeout(() => { if (document.hidden) { schedule(); return; } checks++; void checkCurrent(); }, 5000);
  }
  function operationFrame() {
    const e = current.entry, a = marketPayment(e), token = a && TOKENS[a.token_id], b=e.creation?.private_bet;
    frame(outcomeLabel(current), `<p>${s.event}: ${e.creation ? e.creation.created_event_id ? '#'+e.creation.created_event_id : '—' : '#'+e.event_id}</p>
      ${a ? `<p class="token"><img src="${token.icon}" alt=""><span class="original" translate="no">${formatUnits(a.amount_nano, token.decimals)} ${token.name}</span></p>${a.bet_id ? `<p>${s.position}: #${a.bet_id}</p>` : ''}` : ''}${b?.bet_id?`<p>${s.position}: #${b.bet_id}</p><p class="original">${pt.actual}: ${formatUnits(b.actual_stake_nano,token.decimals)} ${token.name}</p>${b.actual_stake_nano!==b.stake_nano?`<p class="error">${pt.changed}</p><p class="original">${pt.expected}: ${formatUnits(b.stake_nano,token.decimals)} ${token.name}</p><p class="original">${pt.actualFee}: ${formatUnits((BigInt(a.amount_nano)-BigInt(b.actual_stake_nano)).toString(),token.decimals)} ${token.name}</p>`:''}`:''}${e.secondary?secondaryReviewHTML({tokenId:e.secondary.token_id,betId:e.secondary.bet_id,action:e.secondary.action==='purchase'?'purchase':'listing-'+e.secondary.action,priceNano:e.secondary.price_nano,amountNano:e.secondary.action==='purchase'?e.secondary.price_nano:e.secondary.fee_nano,salePercent:e.secondary.sale_percent},language):''}${e.claim?`<p>${clt.position}: #${escape(e.claim.bet_id)}</p><p>${clt.amount}: <span translate="no">${formatUnits(e.claim.amount_nano,TOKENS[e.claim.token_id].decimals)} ${TOKENS[e.claim.token_id].name}</span></p>`:''}${e.settlement?`<p>${st.progress}: <span translate="no">${escape(e.settlement.next_index||e.settlement.start_index)} / ${escape(e.settlement.total)}</span></p>`:''}${e.private_result?`<p>${prt.outcome}: #${e.private_result.winner}</p>`:''}${(e.resolution||e.private_result)?.cooling_end?`<p>${rt.cooling}: ${escape(new Date((e.resolution||e.private_result).cooling_end*1000).toLocaleString(language))}</p>`:''}<p class="small muted">${s.id}</p><p class="wallet-address" translate="no">${e.message_id}</p>
      <p class="small muted">${e.outcome === 'pending' ? s.pendingHint : e.secondary ? sst[e.outcome+'Hint'] : e.claim ? clt[e.outcome+'Hint'] : e.settlement ? st[e.outcome+'Hint'] : e.finalization||e.timeout ? ft[e.outcome+'Hint'] : e.dispute ? dt[e.outcome+'Hint'] : e.private_result ? prt[e.outcome+'Hint'] : e.cancellation ? cat[e.outcome+'Hint'] : e.resolution ? e.resolution.refund_mode===6?rt.noMarketHint:rt[e.outcome+'Hint'] : e.publication&&e.outcome==='approved'?(e.publication.published?pub.publishedHint:pub.approvedHint):e.publication&&e.outcome==='refunded'?pub.refundedHint:e.outcome === 'declined' ? s.declinedHint : ['accepted', 'created'].includes(e.outcome) ? (e.outcome === 'created' ? e.creation?.private_bet ? pt.created : ct.created : s.acceptedHint) : e.outcome === 'refunded' ? (e.creation ? language==='en'?'All funds for this creation were credited back to your wallet.':'Все средства за это создание зачислены обратно в кошелёк.' : s.refundedHint) : s.feeHint}</p><div class="wallet-actions">
      ${e.outcome === 'pending' ? button('check', checking ? s.checking : s.check) : ''}${button('history', s.history)}${button('done', s.close)}</div>`, () => {
      if (find('check')) { find('check').disabled = checking; find('check').onclick = () => { checks = 0; void checkCurrent(); }; }
      find('history').onclick = () => void history(); find('done').onclick = () => dialog.close();
    }); schedule();
  }
  async function checkCurrent() {
    if (checking || disposed || !current) return;
    stop(); checking = true; const version = revision, id = current.entry.message_id; operationFrame();
    try { const record = await service.recheck(id, { signal: controller.signal }); checkpoint(version); if (current?.entry.message_id === id) current = record; }
    catch (err) { if (!disposed && version === revision) { checking = false; operationFrame(); error(err); return; } }
    finally { if (version === revision) checking = false; }
    if (!disposed && version === revision) operationFrame();
  }
  async function history() {
    stop(); checks = 0; const version = ++revision; busy = false; checking = false; current = null;
    frame(s.history, `<p role="status">${s.checking}</p>`);
    try {
      const state = await service.state(); checkpoint(version);
      frame(s.history, `${state.blocked ? `<p class="small muted">${s.blocked}</p>` : ''}${state.batch?button('stop-creation-batch',language==='en'?'Stop remaining events':'Остановить оставшиеся события'):''}<div class="transfer-history">${state.records.map((r, i) =>
        `<button type="button" class="transfer-history-row" data-market-operation="${i}"><strong>${outcomeLabel(r)}</strong><span>${r.kind==='secondary_trade'?sst[r.entry.secondary.action==='purchase'?'purchase':'listing-'+r.entry.secondary.action]:r.kind==='position_claim'?clt.title:r.kind==='settlement_batch'?st.title:r.kind==='event_finalization'?ft.finalizeTitle:r.kind==='event_timeout'?ft.timeoutTitle:r.kind==='event_dispute'?dt.title:r.kind==='private_result'?(r.entry.private_result.confirm?prt.confirmTitle:prt.proposalTitle):r.kind==='event_cancellation'?(r.entry.cancellation.expected_mode===4?cat.invite:cat.empty):r.kind==='public_resolution'?rt.title:r.kind==='private_publication'?pub.title:r.kind === 'private_event_creation' ? pt.title : r.kind === 'public_event_creation' ? ct.title : r.kind === 'public_bet' ? s.betTitle : r.kind === 'invitation_acceptance' ? s.acceptTitle : s.title}</span><span>${s.event}: ${r.entry.creation ? r.entry.creation.created_event_id ? '#'+r.entry.creation.created_event_id : '—' : '#'+r.entry.event_id}</span>
        <span class="small muted">${escape(new Date(r.entry.created_at * 1000).toLocaleString(language))}</span></button>`).join('')}</div>${!state.records.length ? `<p>${s.empty}</p>` : ''}`);
      dialog.querySelectorAll('[data-market-operation]').forEach(node => { node.onclick = () => { revision++; current = state.records[Number(node.dataset.marketOperation)]; operationFrame(); }; });
      find('stop-creation-batch')?.addEventListener('click',()=>{void service.cancelCreationBatch(state.batch.id).then(()=>history()).catch(error);});
    } catch (err) { if (!disposed && version === revision) error(err); }
  }
  function createForm() {
    frame(title,creationFormHTML(language,draft,privateMode)+button('history',s.history),()=>{
      find('history').onclick=()=>void history();
      dialog.querySelector('#creation-form').onsubmit=event=>{
        event.preventDefault();if(busy)return;
        try{draft=creationDraft(readCreationForm(dialog,privateMode));}catch(err){error(err);return;}
        busy=true;const version=revision;
        dialog.querySelectorAll('input,textarea,select,button:not(#market-action-close)').forEach(n=>{n.disabled=true;});
        void service.prepare('0',{action:privateMode?'create-private':'create',selection:{tokenId:draft.tokenId,wantsFee:draft.wantsFee,draft},signal:controller.signal}).then(result=>{
          checkpoint(version);review=result;reviewFrame();
        }).catch(err=>{if(!disposed&&version===revision)error(err);}).finally(()=>{if(version===revision){busy=false;dialog.querySelectorAll('input,textarea,select,button').forEach(n=>{n.disabled=false;});}});
      };
    });
  }
  function resolutionForm() {
    frame(title,`<h3 class="original">${escape(options.title)}</h3><form id="market-action-resolution-form"><label for="market-action-winner">${rt.choose}</label>
      <select id="market-action-winner">${options.outcomes.map(o=>`<option value="${o.index}" ${selection?.winner===o.index?'selected':''}>${escape(o.name)}</option>`).join('')}</select>
      <div class="wallet-actions"><button type="submit" class="primary">${rt.review}</button>${button('history',s.history)}</div></form>`,()=>{
      find('history').onclick=()=>void history();
      find('resolution-form').onsubmit=event=>{
        event.preventDefault();if(busy)return;selection={winner:Number(find('winner').value)};busy=true;const version=revision;
        dialog.querySelectorAll('select,button:not(#market-action-close)').forEach(n=>{n.disabled=true;});
        void service.prepare(eventId,{action:proposing?'private-propose':'resolve',selection,signal:controller.signal}).then(result=>{checkpoint(version);review=result;reviewFrame();})
          .catch(err=>{if(!disposed&&version===revision)error(err);}).finally(()=>{if(version===revision){busy=false;dialog.querySelectorAll('select,button').forEach(n=>{n.disabled=false;});}});
      };
    });
  }
  function betForm() {
    const token = TOKENS[options.tokenId];
    frame(title, `<h3 class="original">${escape(options.title)}</h3><p class="token"><img src="${token.icon}" alt="">${token.name}</p>
      <p class="original">${s.balance}: ${formatUnits(options.balanceNano, token.decimals)} ${token.name}</p>
      <p class="original">${s.limits}: ${formatUnits(options.minNano, token.decimals)} — ${options.maxNano === '0' ? s.unlimited : formatUnits(options.maxNano, token.decimals)} ${token.name}</p>
      <form id="market-action-bet-form"><label for="market-action-outcome">${s.choose}</label><select id="market-action-outcome">${options.outcomes.map(o => `<option value="${o.index}" ${selection?.outcomeIndex === o.index ? 'selected' : ''}>${escape(o.name)}</option>`).join('')}</select>
      <label for="market-action-amount">${s.enterAmount} (${token.name})</label><input id="market-action-amount" inputmode="decimal" type="text" maxlength="100" autocomplete="off" value="${selection ? formatUnits(selection.amountNano, token.decimals) : ''}" required>
      <div class="wallet-actions"><button class="primary" type="submit">${s.next}</button>${button('history', s.history)}</div></form>`, () => {
      find('history').onclick = () => void history();
      find('bet-form').onsubmit = event => {
        event.preventDefault(); if (busy) return;
        try { selection = { tokenId: options.tokenId, outcomeIndex: Number(find('outcome').value), amountNano: parseUnits(find('amount').value.trim().replace(',', '.'), token.decimals) }; }
        catch (err) { error(err); return; }
        busy = true; const version = revision;
        dialog.querySelectorAll('input,select,button:not(#market-action-close)').forEach(n => { n.disabled = true; });
        void service.prepare(eventId, { action: 'bet', selection, signal: controller.signal }).then(result => {
          checkpoint(version); review = result; reviewFrame();
        }).catch(err => { if (!disposed && version === revision) error(err); }).finally(() => {
          if (version === revision) { busy = false; dialog.querySelectorAll('input,select,button').forEach(n => { n.disabled = false; }); }
        });
      };
    });
  }
  function secondaryForm(){
    const token=TOKENS[options.tokenId];frame(title,`<form id="market-action-secondary"><label for="market-action-price">${sst.price}, ${token.name}</label><input id="market-action-price" inputmode="decimal" value="${escape(selection?.priceNano?formatUnits(selection.priceNano,token.decimals):options.currentPriceNano!=='0'?formatUnits(options.currentPriceNano,token.decimals):'')}" required><button class="primary" type="submit">${sst.next}</button></form>`,()=>{
      find('secondary').onsubmit=event=>{event.preventDefault();try{selection={betId:positionId,priceNano:parseUnits(find('price').value,token.decimals)};const version=revision;frame(title,`<p role="status">${s.preparing}</p>`);void service.prepare(eventId,{action,selection,signal:controller.signal}).then(q=>{checkpoint(version);review=q;reviewFrame();}).catch(error);}catch(err){error(err);}};
    });
  }
  async function prepare() {
    const version = revision; frame(title, `<p role="status">${s.preparing}</p>`);
    try { const result = await service.prepare(eventId, { signal: controller.signal, selection:trading?{...selection,options:true}:claiming?selection:undefined, action: proposing?'private-result-options':action === 'resolve'?'resolve-options':action === 'bet' ? 'bet-options' : action }); checkpoint(version);
      if(trading&&['listing-create','listing-edit'].includes(action)){options=result;secondaryForm();}else if(action==='resolve'||proposing){options=result;resolutionForm();}else if (action === 'bet') { options = result; betForm(); } else { review = result; reviewFrame(); } }
    catch (err) { if (!disposed) { frame(title, button('history', s.history), () => { find('history').onclick = () => void history(); }); error(err); } }
  }
  function dispose() {
    if (disposed) return; disposed = true; revision++; stop(); controller.abort();
    dialog.querySelectorAll('input').forEach(node => { node.value = ''; }); dialog.replaceChildren(); dialog.remove();
    access.removeEventListener('abort', dispose); window.removeEventListener('pagehide', dispose); onDone?.();
  }
  dialog.onclose = dispose; access.addEventListener('abort', dispose, { once: true }); window.addEventListener('pagehide', dispose);
  document.body.append(dialog); dialog.showModal(); if (mode === 'history') void history(); else if(creating) createForm(); else void prepare();
}
