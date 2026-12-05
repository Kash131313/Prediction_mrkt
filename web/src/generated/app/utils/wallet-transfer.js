



export function walletTransferText(locale) {
  return String(locale).startsWith('ru') ? {
    title:'Перевод',back:'Назад',refresh:'Обновить баланс',token:'Валюта',single:'Один получатель',batch:'Несколько',recipient:'Адрес или имя кошелька',recipients:'До 100 адресов или имён — через пробел или с новой строки',amount:'Сумма',each:'Сумма каждому',available:'Доступно',max:'МАКС',precision:'NACKL и SHELL: до 9 знаков после точки; USDC: до 6. Запятая также означает дробную часть.',warning:'Проверьте адреса. Перевод необратим.',next:'Отправить',checking:'Проверяем условия…',review:'Проверьте перевод',total:'Всего',reserve:'Оценка сетевого резерва',reserveHint:'Сетевые расходы рассчитываются автоматически.',delivery:'Отправка запроса ещё не означает зачисление получателю.',password:'Пароль кошелька',sign:'Отправить',cancel:'Отмена',sending:'Отправляем запрос…',loading:'Читаем баланс…',ready:'',preview:'Предпросмотр: вымышленные данные. Отправка отключена.',submitted:'Запрос отправлен. Зачисление ещё не проверено. Посмотрите историю; не повторяйте перевод до выяснения результата.',unknown:'Результат отправки неизвестен. Запрос мог попасть в сеть. Не повторяйте перевод; сначала проверьте историю.',readError:'Не удалось проверить баланс или сетевой резерв. Обновите данные.',inactive:'Кошелёк не активен или заморожен. Отправка недоступна.',amountError:'Введите положительную сумму без округления: до 9 дробных знаков для NACKL/SHELL, до 6 для USDC.',addressError:'Проверьте адрес: нужен адрес нашей сети или имя кошелька. Нулевой адрес недопустим.',nameError:'Имя кошелька не найдено в приложении #4ALL. Для отправки укажите полный адрес получателя в сети Acki Nacki.',self:'Нельзя переводить на свой адрес.',duplicate:'Один получатель указан несколько раз, возможно под разными именами.',count:'Укажите от 1 до 100 получателей.',balanceError:'Недостаточно средств для всей суммы перевода.',reserveError:'Отправка временно недоступна. Попробуйте позже.',changed:'Условия изменились. Проверьте перевод заново.',walletChanged:'Активный кошелёк изменился. Вернитесь на главный экран кошелька.',expired:'Подтверждение устарело. Проверьте перевод заново.',passwordError:'Пароль не подошёл или ключ не удалось прочитать. Ничего не отправлено.',passwordRequired:'Введите пароль кошелька.',scanAddressError:'QR должен содержать один полный адрес кошелька нашей сети. Ссылки, имена и несколько адресов не подходят.',scan:'Сканировать QR',scanHint:'Наведите камеру на QR-код адреса',scanError:'Не удалось прочитать QR-код. Введите адрес вручную.',pull:'↓ Тяните вниз для обновления',release:'↑ Отпустите для обновления'
  } : {
    title:'Transfer',back:'Back',refresh:'Refresh balance',token:'Currency',single:'One recipient',batch:'Multiple',recipient:'Wallet address or name',recipients:'Up to 100 addresses or names, separated by spaces or new lines',amount:'Amount',each:'Amount per recipient',available:'Available',max:'MAX',precision:'NACKL and SHELL: up to 9 decimal places; USDC: up to 6. A comma also means a decimal point.',warning:'Check the addresses. Transfers are irreversible.',next:'Review transfer',checking:'Checking conditions…',review:'Review your transfer',total:'Total',reserve:'Estimated network reserve',reserveHint:'Network costs are calculated automatically.',delivery:'Submitting a request does not confirm delivery to the recipient.',password:'Wallet password',sign:'Send',cancel:'Cancel',sending:'Submitting request…',loading:'Reading balance…',ready:'',preview:'Preview: sample data. Sending is disabled.',submitted:'Request submitted. Delivery has not been verified yet. Check history; do not repeat the transfer until its result is known.',unknown:'Submission result is unknown. The request may have reached the network. Do not repeat the transfer; check history first.',readError:'Could not verify the balance or network reserve. Refresh the data.',inactive:'The wallet is inactive or frozen. Sending is unavailable.',amountError:'Enter an exact positive amount: up to 9 decimal places for NACKL/SHELL, up to 6 for USDC.',addressError:'Check the address: use an address on our network or a wallet name. A zero address is not allowed.',nameError:'Wallet name not found in #4ALL. Enter the recipient’s full Acki Nacki address to send.',self:'You cannot transfer to your own address.',duplicate:'A recipient occurs more than once, possibly under different names.',count:'Enter between 1 and 100 recipients.',balanceError:'Insufficient funds for the full transfer amount.',reserveError:'Sending is temporarily unavailable. Try again later.',changed:'Conditions changed. Review the transfer again.',walletChanged:'The active wallet changed. Return to the wallet overview.',expired:'The review expired. Review the transfer again.',passwordError:'The password was rejected or the key could not be read. Nothing was submitted.',passwordRequired:'Enter your wallet password.',scanAddressError:'The QR must contain one complete wallet address on our network. Links, names and multiple addresses are not accepted.',scan:'Scan QR',scanHint:'Point the camera at the address QR code',scanError:'Could not read the QR code. Enter the address manually.',pull:'↓ Pull down to refresh',release:'↑ Release to refresh'
  };
}


// Sender identity stays bound to #4ALL. A recipient is any nonzero Acki Nacki
// account; the transfer ABI encodes its 0:account address, not an app registry.










// The installed scanner returns a permission string, not {camera: ...}.


// Router receives cleanup synchronously, before any asynchronous wallet read.

