// Presentation only. The caller keeps the original error for send/journal guards.
// Exact aliases support the current string-based Rust commands without guessing
// that a network failure means a rejection, a refund or an unexecuted payment.
const marketActionErrorPairs = [
  ["Неверный пароль или повреждены данные кошелька", "Incorrect password or damaged wallet data."],
  ["Кошелёк не найден", "Create or restore a wallet first."],
  ["Кошелёк не настроен", "Finish setting up the wallet first."],
  ["Недопустимое приглашение.", "Invalid invitation. Reopen it from the invitation list."],
  ["Отклонить может только приглашённый, пока пари ещё ожидает ответа.", "Only the invited wallet can decline a bet that is still awaiting a reply."],
  ["Приглашение недоступно, истекло или адресовано другому кошельку.", "This invitation is unavailable, expired or addressed to another wallet."],
  ["Не удалось проверить ставку или исход приглашения.", "Cannot verify the invitation's stake or outcome. Reopen it."],
  ["Принятие пари превышает допустимый размер пула.", "Accepting this bet would exceed the pool's size limit."],
  ["Не удалось проверить комиссию частного пула.", "Cannot verify the private pool fee. Reopen the invitation."],
  ["Не удалось проверить кошелёк.", "Cannot verify the wallet. Refresh it and try again."],
  ["Не удалось проверить название исхода.", "Cannot verify the outcome name. Reopen the invitation."],
  ["Условия изменились. Откройте подтверждение заново.", "Conditions changed. Reopen the confirmation."],
  ["Сумма или валюта приглашения изменилась. Откройте приглашение заново перед оплатой.", "Invitation amount or currency changed. Reopen the invitation before paying."],
  ["Сумма принятия пари должна быть больше нуля", "The stake required to accept this bet must be greater than zero."],
  ["Недопустимая позиция.", "Invalid position. Refresh the position list."],
  ["Продавать можно только свою неоплаченную позицию публичного пула.", "You can only sell your own unclaimed position in a public pool."],
  ["Предложение изменилось. Обновите список позиций.", "The listing changed. Refresh the position list."],
  ["Создание и изменение цены доступны только до срока открытого события.", "You can list a position or change its price only while the event is open and before its deadline."],
  ["Цена, продавец или состояние предложения изменились.", "The listing's price, seller or state changed. Reopen it."],
  ["Неизвестная комиссия продажи.", "Unknown sale commission"],
  ["Не удалось проверить получателя сбора.", "Cannot verify the listing fee recipient. Reopen the listing."],
  ["Не удалось проверить получателя комиссии продажи.", "Cannot verify sale commission recipient"],
  ["Условия предложения изменились. Откройте его заново.", "Listing conditions changed. Reopen it."],
  ["Неверная цена", "Invalid price. Enter a positive price with the token's precision."],
  ["Неверный сбор", "Cannot verify the listing fee. Reopen the listing."],
  ["Предложение недоступно, изменилось, истекло или не может быть куплено этим кошельком.", "Listing is unavailable, changed, expired or cannot be bought by this wallet"],
  ["Предложение изменилось. Откройте покупку заново и проверьте цену, валюту, продавца и комиссию.", "Listing changed. Reopen the purchase and review its price, currency, seller and commission."],
  ["Баланс кошелька недоступен", "Wallet balance is unavailable. Refresh the wallet."],
  ["Валюта оплаты недоступна", "Payment currency is unavailable. Reopen the action."],
  ["Точный баланс валюты недоступен. Обновите кошелёк.", "Exact token balance is unavailable. Refresh the wallet."],
  ["Недостаточно токенов для оплаты действия.", "Insufficient tokens to pay for this action."],
  ["Временно недоступен технический резерв сети. Попробуйте позже.", "The wallet's network reserve is temporarily unavailable. Try again later."],
  ["Создание предложения отклонено. Сетевая комиссия могла списаться.", "Listing creation was rejected. Network fees may still apply."],
  ["Изменение предложения отклонено. Сетевая комиссия могла списаться.", "The listing change was rejected. Network fees may still apply."],
  ["Отказ от приглашения не выполнен. Сетевая комиссия могла списаться.", "The invitation was not declined. Network fees may still apply."],
  // Messages created by these four windows and their shared balance reader.
  ["Не удалось проверить условия предложения. Обновите список.", "Cannot verify listing conditions. Refresh the list."],
  ["Введите пароль кошелька", "Enter wallet password"],
  ["Введите положительную цену с допустимым числом знаков после запятой.", "Enter a positive price with the token's precision."],
  ["Не удалось проверить доступный баланс. Откройте приглашение заново.", "Unable to verify available balance. Reopen the invitation."],
  ["Недостаточно токенов для принятия пари.", "Insufficient tokens to accept this bet."],
  ["Валюта оплаты неизвестна.", "Unknown payment currency."],
  ["Не удалось проверить сумму оплаты.", "Cannot verify the payment amount."],
  ["Точный баланс недоступен. Обновите кошелёк и откройте действие заново.", "Exact balance is unavailable. Refresh the wallet and reopen the action."],
  // Event action confirmations and their local amount/terms checks.
  ["Не удалось проверить валюту события. Обновите карточку.", "Cannot verify the event currency. Refresh the event."],
  ["Не удалось проверить лимиты ставки. Обновите карточку.", "Cannot verify stake limits. Refresh the event."],
  ["Не удалось проверить комиссию пула. Обновите карточку.", "Cannot verify pool fees. Refresh the event."],
  ["Не удалось проверить доступный баланс. Обновите карточку.", "Cannot verify the available balance. Refresh the event."],
  ["Введите положительную сумму с допустимым числом знаков после точки", "Enter a positive amount with the token's precision."],
  ["Приём ставок закрыт или событие изменилось. Обновите карточку.", "Betting is closed or the event changed. Refresh the event."],
  ["Обновите доступную выплату.", "Refresh the available payout before confirming."],
  ["Обновите событие перед продолжением расчёта.", "Refresh the event before continuing settlement."],
  ["Условия расчёта изменились. Откройте подтверждение заново.", "Settlement conditions changed. Reopen the confirmation."],
  ["Условия завершения изменились. Обновите карточку.", "Finalization conditions changed. Refresh the event."],
  ["Обновите событие перед возвратом.", "Refresh the event before requesting refunds."],
  ["Условия возврата изменились. Обновите карточку.", "Refund conditions changed. Refresh the event."],
  ["Не удалось проверить залог публикации. Обновите пари.", "Cannot verify the publication deposit. Refresh the bet."],
  ["Обновите пари и выберите исход заново.", "Refresh the bet and select an outcome again."],
  ["Обновите событие и условия отмены.", "Refresh the event and its cancellation conditions."],
  ["Обновите событие и выберите исход заново.", "Refresh the event and select an outcome again."],
  ["Откройте подтверждение спора заново.", "Reopen the dispute confirmation."],
  ["Приём ставок на выбранный исход закрыт.", "Betting on this outcome is closed."],
  ["Для этого кошелька ставка в публичный пул недоступна.", "This wallet cannot place a stake in the public pool."],
  ["Сумма ставки вне лимитов события. Обновите карточку.", "The stake amount is outside the event limits. Refresh the event."],
  ["Недостаточно токенов для этой ставки.", "Insufficient tokens for this stake."],
  ["Срок открытия спора завершён или событие недоступно.", "The dispute deadline has passed or the event is unavailable."],
  ["Для открытия спора нужна текущая позиция в событии.", "A currently owned position in this event is required to open a dispute."],
  ["Отмена отклонена. Сетевая комиссия могла списаться.", "Cancellation was rejected. Network fees may still apply."],
  ["Объявление результата отклонено. Сетевая комиссия могла списаться.", "The result announcement was rejected. Network fees may still apply."],
  ["Действие с результатом пари отклонено. Сетевая комиссия могла списаться.", "The private result action was rejected. Network fees may still apply."],
  ["Возврат по истечении срока отклонён. Сетевая комиссия могла списаться.", "The expired-event refund request was rejected. Network fees may still apply."],
  ["Завершение отклонено. Сетевая комиссия могла списаться.", "Finalization was rejected. Network fees may still apply."],
  ["Расчёт отклонён. Сетевая комиссия могла списаться.", "Settlement rejected. Network fees may apply."],
  ["Выплата отклонена. Сетевая комиссия могла списаться.", "Claim rejected. Network fees may still apply."],
  ["Спор отклонён. Сетевая комиссия могла списаться.", "Dispute rejected. Network fees may still apply."],
  // Creation review, exact payment and opponent lookup.
  ["Не удалось проверить условия создания. Повторите проверку.", "Could not verify creation conditions. Check them again."],
  ["Не удалось проверить условия создания. Обновите форму.", "Could not verify creation conditions. Refresh the form."],
  ["Условия создания ещё не проверены.", "Creation conditions have not been verified yet."],
  ["Введите положительную ставку с допустимым числом знаков после точки.", "Enter a positive stake with the token’s precision."],
  ["Ставка частного пари вне лимитов.", "The private stake is outside the allowed limits."],
  ["Ставка частного пари вне текущих лимитов.", "The private stake is outside the current limits."],
  ["Общая сумма создания превышает допустимый предел.", "The total creation payment exceeds the allowed limit."],
  ["Не удалось проверить доступный баланс. Повторите проверку.", "Could not verify the available balance. Check it again."],
  ["Недостаточно токенов для создания события или пари.", "Insufficient tokens to create the event or private bet."],
  ["Сумма не покрывает сбор создания пари.", "The payment does not cover the private creation fee."],
  ["Переполнение суммы создания.", "The creation payment exceeds the allowed limit."],
  ["Залог или сбор изменились. Заново проверьте условия создания.", "Collateral or the creation fee changed. Review creation conditions again."],
  ["Условия создания изменились. Закройте подтверждение и заново проверьте форму.", "Creation conditions changed. Close the confirmation and review the form again."],
  ["Срок события истёк.", "The event deadline has passed."],
  ["Сроки события вне текущих лимитов. Обновите форму.", "Event deadlines are outside the current limits. Refresh the form."],
  ["Для частного пари нужно ровно 2 исхода", "A private bet requires exactly 2 outcomes."],
  ["Недопустимый адрес оппонента частного пари.", "Invalid opponent wallet address."],
  ["Комиссия создателя частного пари должна быть выключена.", "Private bets cannot charge a creator fee."],
  ["Получатель не найден. Проверьте адрес или wallet name.", "Opponent not found. Check the address or wallet name."],
  ["Введите адрес или wallet name", "Enter a wallet address or wallet name."],
  ["Введите адрес или wallet name (3-20 символов: буквы, цифры, _ или -)", "Enter an address or wallet name (3–20 characters: letters, numbers, _ or -)."],
  ["Wallet name не найден. Введите адрес кошелька.", "Wallet name not found. Enter the wallet address."],
];
const marketActionErrorAliases = new Map(marketActionErrorPairs.flatMap(pair => pair.map(message => [message, pair])));

export function marketActionErrorText(error, locale, fallback) {
  const ru = locale === "ru";
  const raw = typeof error === "string" ? error : typeof error?.message === "string" ? error.message : "";
  if(raw==='MARKET_SOURCE_URL')return ru?'Укажите корректную ссылку источника с http:// или https://.':'Enter a valid source link starting with http:// or https://.';
  if(raw==='MARKET_BAN_UNAVAILABLE')return ru?'Не удалось проверить ограничения маркета. Обновите экран; новые действия пока недоступны.':'Could not verify market restrictions. Refresh the screen; new actions are unavailable.';
  if(raw==='MARKET_BAN_PARTICIPATION')return ru?'Действует бан маркета: новые события, ставки и торговые действия запрещены.':'A market ban prevents new events, bets and trading actions.';
  if(raw==='MARKET_BAN_LEGACY')return ru?'Действующий контракт также ограничивает ручные выплаты и выходы при бане. Просмотр и продолжение автоматического расчёта доступны.':'The current contract also restricts manual payouts and exits during a ban. Viewing and automatic settlement continuation remain available.';
  if (raw === "WALLET_TRANSFER_PENDING") return ru
    ? "Завершаем предыдущий перевод. Результат обновится автоматически."
    : "Completing the previous transfer. The result will update automatically.";
  if (typeof error === "string" && error.startsWith("[CREATE_PENDING]")) return ru
    ? "Результат операции пока неизвестен. Проверяем автоматически. Не повторяйте действие."
    : "The operation's result is still unknown. Checking automatically. Do not repeat the action.";
  if (typeof error === "string" && error.startsWith("[BET_REFUNDED]")) return ru
    ? "Действие не выполнено. Возврат токенов оплаты подтверждён; сетевая комиссия учитывается отдельно."
    : "The action was not completed. Return of the payment tokens is confirmed; network fees are separate.";
  const pair = marketActionErrorAliases.get(raw);
  if (pair) return pair[ru ? 0 : 1];
  // Keep exact formatted amounts as strings: no float conversion or free-form
  // backend interpolation. Only the three known currencies and decimal units.
  const money = "([0-9]{1,39}(?:\\.[0-9]{1,9})? (?:NACKL|SHELL|USDC))";
  const balance = raw.match(new RegExp(`^Insufficient balance\\. Required: ${money}; available: ${money}\\.$`))
    || raw.match(new RegExp(`^Недостаточно средств\\. Нужно: ${money}; доступно: ${money}\\.$`));
  if (balance) return ru ? `Недостаточно средств. Нужно: ${balance[1]}; доступно: ${balance[2]}.`
    : `Insufficient balance. Required: ${balance[1]}; available: ${balance[2]}.`;
  const minimum = raw.match(new RegExp(`^Минимальная ставка — ${money}$`));
  if (minimum) return ru ? raw : `Minimum stake: ${minimum[1]}`;
  const maximum = raw.match(new RegExp(`^Максимальная ставка — ${money}$`));
  if (maximum) return ru ? raw : `Maximum stake: ${maximum[1]}`;
  const available = raw.match(new RegExp(`^Сумма превышает доступный баланс \\(${money}\\)$`));
  if (available) return ru ? raw : `The amount exceeds the available balance (${available[1]})`;
  // Do not expose arbitrary SDK/RPC text or infer an outcome from an Error object.
  return fallback;
}
