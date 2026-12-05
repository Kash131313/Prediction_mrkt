import {walletTransferText} from './wallet-transfer.js';



export function walletFlowText(locale) {
  return String(locale).startsWith('ru') ? {
    title:'Отправить',batch:'Пакетный перевод',recipient:'Получатель',recipients:'Получатели',next:'Продолжить',
    token:'Выберите токен',amount:'Введите сумму',each:'Сумма каждому',authorize:'Отправка перевода',
    found:'Кошелёк найден',addressReady:'Адрес получателя указан',notFound:'Имя кошелька не найдено в приложении #4ALL',checking:'Ищем получателя…',unavailable:'Не удалось связаться с сетью. Попробуйте ещё раз.',
    empty:'Введите имя или адрес',batchHint:'Одинаковая сумма каждому получателю. Разделяйте имена или адреса пробелом, новой строкой, запятой или точкой с запятой.',
    paste:'Вставить',network:'Сеть Acki Nacki',from:'Откуда',to:'Кому',
    total:'Сумма перевода',sending:'Отправляем',done:'Готово',date:'Дата и время',details:'Подробности',id:'Номер операции',
    sent:'Отправлено в сеть',delivered:'Перевод выполнен',rejected:'Перевод не выполнен',partial:'Перевод выполнен частично',
    unknown:'Проверяем результат',slow:'Не удалось подтвердить перевод за 30 секунд. Проверка продолжается в фоне. Можно вернуться назад.',pending:'Статус обновится автоматически. Можно закрыть этот экран.',newTransfer:'Новый перевод',
    waiting:'Предыдущая операция ещё обрабатывается. Статус обновится автоматически.',retry:'Повторить поиск',clear:'Очистить',
  } : {
    title:'Send',batch:'Batch transfer',recipient:'Recipient',recipients:'Recipients',next:'Continue',
    token:'Select token',amount:'Enter amount',each:'Amount per recipient',authorize:'Send transfer',
    found:'Wallet found',addressReady:'Recipient address entered',notFound:'Wallet name not found in #4ALL',checking:'Looking for recipient…',unavailable:'Could not reach the network. Try again.',
    empty:'Enter a name or address',batchHint:'The same amount goes to each recipient. Separate names or addresses with spaces, new lines, commas or semicolons.',
    paste:'Paste',network:'Acki Nacki network',from:'From',to:'To',
    total:'Transfer amount',sending:'Sending',done:'Done',date:'Date and time',details:'Details',id:'Operation ID',
    sent:'Sent to the network',delivered:'Transfer completed',rejected:'Transfer not executed',partial:'Transfer partly completed',
    unknown:'Checking the result',slow:'Could not confirm the transfer within 30 seconds. Checking continues in the background. You can go back.',pending:'The status updates automatically. You can close this screen.',newTransfer:'New transfer',
    waiting:'The previous operation is still processing. The status updates automatically.',retry:'Search again',clear:'Clear',
  };
}

export function walletTransferHtml(locale,batch=false) {
  const c=walletFlowText(locale),t=walletTransferText(locale);
  return `<div class="screen-nav"><button id="flowBack" class="back-btn">← ${t.back}</button><span id="flowStep" class="wallet-step-count"></span></div>
    <div class="wallet-content wallet-flow-content">
      <h2 class="form-title" id="flowTitle">${batch?c.batch:c.title}</h2>
      <section id="flowRecipient" class="wallet-flow-step">
        <label class="wallet-field-label" for="${batch?'inpBatchRecipients':'inpRecipient'}">${batch?c.recipients:c.recipient}</label>
        <div id="singleRecipientBlock" style="display:${batch?'none':'block'}"><div class="wallet-input-tools"><input id="inpRecipient" class="form-input" placeholder="${c.empty}" autocomplete="off" autocapitalize="off" spellcheck="false"><button id="flowClear" class="wallet-icon-button" aria-label="${c.clear}">×</button></div></div>
        <div id="batchRecipientBlock" style="display:${batch?'block':'none'}"><textarea id="inpBatchRecipients" class="form-input" rows="5" placeholder="${c.empty}" autocomplete="off" autocapitalize="off" spellcheck="false"></textarea><p class="wallet-muted">${c.batchHint}</p></div>
        <p id="flowRecipientStatus" class="wallet-live-status" role="status" aria-live="polite"></p>
        <div class="wallet-inline-actions"><button id="flowPaste" class="btn-secondary">${c.paste}</button><button id="btnScanRecipient" class="btn-secondary" style="display:${batch?'none':'block'}">QR</button></div>

        <button id="flowRecipientNext" class="btn-primary wallet-flow-next" disabled>${c.next}</button>
      </section>
      <section id="flowToken" class="wallet-flow-step" style="display:none"><p class="wallet-field-label">${c.token}</p>
        ${['NACKL','SHELL','USDC'].map((token,i)=>`<button class="wallet-token-card ${i===0?'selected':''}" data-token="${token}" aria-pressed="${i===0}"><img class="wallet-token-logo" src="/tokens/${token.toLowerCase()}.${token==='USDC'?'svg':'png'}" alt=""><strong>${token}</strong><span id="flowBalance${token}" class="wallet-token-balance">—</span></button>`).join('')}
        <p class="wallet-muted">${c.network}</p><button id="flowTokenNext" class="btn-primary wallet-flow-next">${c.next}</button>
      </section>
      <section id="flowAmount" class="wallet-flow-step" style="display:none"><label class="wallet-field-label" id="amountLabel" for="inpAmount">${batch?c.each:t.amount}</label>
        <div class="wallet-amount-card"><span id="flowAmountToken">NACKL</span><input id="inpAmount" class="wallet-amount-input" inputmode="decimal" placeholder="0" autocomplete="off" aria-labelledby="amountLabel"></div>
        <div class="wallet-available-row"><span>${t.available}: <span id="availableBalance">—</span></span><button id="btnMax" class="wallet-text-button">${t.max}</button></div>
        <p id="batchTotalRow" class="wallet-muted" style="display:none"></p><p class="wallet-muted">${c.network}</p>
        <button id="flowAmountNext" class="btn-primary wallet-flow-next" disabled>${c.next}</button>
      </section>
      <section id="flowAuthorize" class="wallet-flow-step" style="display:none"><div class="wallet-summary" id="flowSummary"></div>
        <p id="flowSendAvailability" class="wallet-muted" role="status"></p><p id="errConfirm" class="form-error" role="alert"></p><button id="btnSend" class="btn-primary wallet-flow-next" disabled>${t.sign}</button>
      </section>
      <section id="flowResult" class="wallet-flow-step" style="display:none"><div id="flowResultIcon" class="wallet-result-icon" aria-hidden="true">↗</div><h2 id="flowResultTitle">${c.sending}</h2><div id="flowResultAmount" class="wallet-result-amount"></div><p id="transferStatus" role="status" aria-live="polite"></p><div id="flowResultDetails" class="wallet-summary"></div><p id="flowResultHint" class="wallet-muted">${c.pending}</p><details><summary>${c.details}</summary><p id="flowResultRecipients" class="wallet-full-address"></p><p id="flowResultId" class="wallet-full-address"></p></details>
        <button id="flowDone" class="btn-primary wallet-flow-next">${c.done}</button><button id="btnNewTransfer" class="btn-secondary" style="display:none;width:100%">${c.newTransfer}</button>
      </section>
      <p id="errTransfer" class="form-error" role="alert"></p>
      <div class="wallet-internal-controls" aria-hidden="true" style="display:none">        <label for="inpPassword" class="wallet-field-label">${t.password}</label><div class="password-field-wrap"><input id="inpPassword" class="form-input" type="password" data-password-biometric="off" autocomplete="current-password" placeholder="${t.password}"><button id="togglePassword" class="pwd-toggle" aria-label="${t.password}">👁</button></div>
<button id="btnBack"></button><button id="btnTransferRefresh"></button><button id="btnModeSingle"></button><button id="btnModeBatch"></button><div id="confirmDetails"></div><div id="sendProgress"></div><div id="transferOperationsTitle"></div><div id="transferOperations"></div></div>
    </div><div id="qrOverlay" class="wallet-qr-overlay" style="display:none"><p>${t.scanHint}</p><button id="btnCancelQr" class="btn-secondary">${t.cancel}</button></div>`;
}

// Warm the name registry once, then resolve a batch with bounded concurrency.
// Editing the list stops starting old lookups; literal addresses need no RPC.


// Screen steps own presentation only; the transfer engine retains exact amounts,
// wallet binding, durable receipts and the one explicit signing action.

