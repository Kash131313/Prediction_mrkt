


export function walletReceiveText(locale) {
  return String(locale).startsWith('ru') ? {
    back: 'Назад', title: 'Получить', loading: 'Проверяем кошелёк…',
    network: 'Сеть Acki Nacki', tokens: 'NACKL · SHELL · USDC',
    hint: 'Попросите отправителя использовать этот адрес в сети Acki Nacki. Одинаковое название валюты в другой сети не означает, что её можно отправить сюда.',
    address: 'Ваш адрес', ready: '',
    copy: 'Копировать адрес', copied: 'Адрес скопирован', copyError: 'Не удалось скопировать. Попробуйте ещё раз.',
    readError: 'Не удалось проверить кошелёк. QR и копирование недоступны; повторите проверку.',
    noWallet: 'На устройстве нет кошелька. Вернитесь назад, чтобы создать или восстановить его.',
    changed: 'Активный кошелёк изменился. Вернитесь на главный экран кошелька.',
    inactive: 'Кошелёк ещё не активирован. Сначала активируйте его в разделе «Кошелёк» — это бесплатно. Не отправляйте деньги на этот адрес до активации.',
    frozen: 'Кошелёк заморожен. Сначала нужно восстановить его контракт; QR и копирование для пополнения недоступны.',
    preview: 'Предпросмотр: вымышленные данные. Этот адрес нельзя использовать для пополнения.',
    qrLoading: 'Готовим QR…', qrError: 'Не удалось создать QR. Можно скопировать полный адрес.',
    pull:'↓ Тяните вниз для обновления', release:'↑ Отпустите для обновления', qrLabel: 'QR полного адреса кошелька',
  } : {
    back: 'Back', title: 'Receive funds', loading: 'Checking wallet…',
    network: 'Acki Nacki network', tokens: 'NACKL · SHELL · USDC',
    hint: 'Ask the sender to use this address on the Acki Nacki network. A currency with the same name on another network cannot automatically be sent here.',
    address: 'Your address', ready: '',
    copy: 'Copy address', copied: 'Address copied', copyError: 'Could not copy. Try again.',
    readError: 'Could not verify the wallet. QR and copying are unavailable; retry the check.',
    noWallet: 'There is no wallet on this device. Go back to create or restore one.',
    changed: 'The active wallet changed. Return to the wallet overview.',
    inactive: 'The wallet is not activated yet. Activate it in Wallet first — it is free. Do not send funds to this address before activation.',
    frozen: 'The wallet is frozen. Its contract must be restored first; QR and copying for deposits are unavailable.',
    preview: 'Preview: sample data only. Do not use this address to receive funds.',
    qrLoading: 'Preparing QR…', qrError: 'Could not create the QR code. You can copy the full address.',
    pull:'↓ Pull down to refresh', release:'↑ Release to refresh', qrLabel: 'QR code of the full wallet address',
  };
}

export function walletReceiveHtml(locale) {
  const c = walletReceiveText(locale);
  return `<div class="screen-nav"><button id="receiveBack" class="back-btn">← ${c.back}</button></div>
    <div id="receivePullIndicator" role="status" style="display:none;text-align:center;padding:8px;font-size:13px"></div>
    <div class="wallet-content wallet-receive-content">
      <h2 class="form-title">${c.title}</h2><p class="wallet-muted">${c.network} · ${c.tokens}</p>
      <p class="wallet-receive-hint">${c.hint}</p><p id="receiveStatus" role="status" class="wallet-muted">${c.loading}</p>
      <div class="wallet-receive-card"><div id="receiveQrHost" style="display:none"></div><p id="receiveQrStatus" role="status" style="display:none"></p><strong id="receiveName"></strong><p class="wallet-address-label">${c.address}</p><div class="wallet-full-address" id="receiveAddress">—</div></div>
      <button id="receiveCopy" class="btn-primary wallet-flow-next" disabled>${c.copy}</button>
      <p id="receiveCopyStatus" role="status" style="display:none"></p>
    </div>`;
}


