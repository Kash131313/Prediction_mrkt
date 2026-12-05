export const EXCHANGE_TOKENS = ['NACKL','SHELL','USDC'];
const LIMIT = (1n << 128n) - 1n;
export function exchangeUnits(value) {
  if (typeof value !== 'string' || !/^(0|[1-9]\d{0,38})$/.test(value) || BigInt(value) > LIMIT) throw Error('EXCHANGE_READ');
  return BigInt(value);
}
export function exchangeAmount(value, token) {
  if (!EXCHANGE_TOKENS.includes(token)) throw Error('EXCHANGE_PAIR');
  const decimals = token === 'USDC' ? 6 : 9;
  const text = String(value).trim().replace(',', '.');
  if (!text) return '0';
  if (text.length > 50 || !new RegExp(`^\\d+(?:\\.\\d{0,${decimals}})?$`).test(text)) throw Error('EXCHANGE_AMOUNT');
  const [whole, frac = ''] = text.split('.');
  const n = BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, '0'));
  if (n > LIMIT) throw Error('EXCHANGE_AMOUNT');
  return n.toString();
}
export function exchangeFormat(value, token) {
  const n = exchangeUnits(value), decimals = token === 'USDC' ? 6 : 9, scale = 10n ** BigInt(decimals);
  const frac = (n % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${n / scale}${frac ? '.' + frac : ''}`;
}
export function exchangeRate(q) {
  const num=exchangeUnits(q.rate_num),den=exchangeUnits(q.rate_den);
  if(!num||!den||!EXCHANGE_TOKENS.includes(q.from_token)||!EXCHANGE_TOKENS.includes(q.to_token))throw Error('EXCHANGE_READ');
  const n=num*10n**BigInt(q.from_token==='USDC'?6:9),d=den*10n**BigInt(q.to_token==='USDC'?6:9);
  const scaled=n*1000000000n/d,frac=(scaled%1000000000n).toString().padStart(9,'0').replace(/0+$/,'');
  const value=scaled===0n?'< 0.000000001':`${n*1000000000n%d?'≈ ':''}${scaled/1000000000n}${frac?'.'+frac:''}`;
  return `1 ${q.from_token} = ${value} ${q.to_token}`;
}
export function exchangeQuote(q, wallet, form, now = Date.now()) {
  if (!q || q.wallet !== wallet || q.from_token !== form.from || q.to_token !== form.to || q.amount_in_nano !== form.amount
      || !EXCHANGE_TOKENS.includes(form.from) || !EXCHANGE_TOKENS.includes(form.to) || form.from === form.to
      || !Number.isSafeInteger(q.expires_at) || q.expires_at * 1000 <= now || q.expires_at * 1000 - now > 120000) throw Error('EXCHANGE_READ');
  const keys = ['amount_in_nano','amount_out_nano','rate_num','rate_den','min_amount_nano','max_amount_nano','max_amount_in_nano','available_amount_out_nano','wallet_amount_nano','vmshell_nano','vault_value_nano','reserve_vmshell_nano'];
  const v = Object.fromEntries(keys.map(key => [key, exchangeUnits(q[key])]));
  if (!v.amount_in_nano || !v.amount_out_nano || !v.rate_num || !v.rate_den || !v.vault_value_nano
      || v.amount_in_nano * v.rate_num / v.rate_den !== v.amount_out_nano
      || v.amount_in_nano < v.min_amount_nano || v.max_amount_nano && v.amount_in_nano > v.max_amount_nano
      || v.amount_in_nano > v.max_amount_in_nano || v.amount_in_nano > v.wallet_amount_nano
      || v.amount_out_nano > v.available_amount_out_nano || v.reserve_vmshell_nano <= v.vault_value_nano
      || v.vmshell_nano <= v.reserve_vmshell_nano) throw Error('EXCHANGE_READ');
  return q;
}
// Display estimates do not authorize payment. A sendable native Quote is separate.
export function exchangePreview(p, wallet, form, now = Date.now()) {
  if (!p || p.wallet !== wallet || p.from_token !== form.from || p.to_token !== form.to || p.amount_in_nano !== form.amount
      || !EXCHANGE_TOKENS.includes(form.from) || !EXCHANGE_TOKENS.includes(form.to) || form.from === form.to
      || typeof p.enabled !== 'boolean' || typeof p.paused !== 'boolean') throw Error('EXCHANGE_READ');
  const keys = ['amount_in_nano','amount_out_nano','rate_num','rate_den','min_amount_nano','max_amount_nano','max_amount_in_nano','available_amount_out_nano','wallet_amount_nano'];
  const v = Object.fromEntries(keys.map(key => [key, exchangeUnits(p[key])]));
  if (v.amount_out_nano !== (v.rate_den ? v.amount_in_nano * v.rate_num / v.rate_den : 0n)) throw Error('EXCHANGE_READ');
  const reason = p.paused ? 'EXCHANGE_PAUSED' : !p.enabled || !v.rate_num || !v.rate_den ? 'EXCHANGE_DISABLED'
    : !v.amount_in_nano ? 'EXCHANGE_EMPTY' : v.amount_in_nano < v.min_amount_nano ? 'EXCHANGE_MINIMUM'
    : v.max_amount_nano && v.amount_in_nano > v.max_amount_nano ? 'EXCHANGE_LIMIT'
    : v.amount_in_nano > v.max_amount_in_nano || v.amount_out_nano > v.available_amount_out_nano ? 'EXCHANGE_LIQUIDITY'
    : !v.amount_out_nano ? 'EXCHANGE_TOO_SMALL' : v.amount_in_nano > v.wallet_amount_nano ? 'EXCHANGE_BALANCE' : null;
  if (p.reason !== reason && !(reason === null && p.reason === 'EXCHANGE_GAS')) throw Error('EXCHANGE_READ');
  if (p.reason === null) {
    exchangeQuote(p.quote,wallet,form,now);
    for (const key of keys) if (p.quote[key] !== p[key]) throw Error('EXCHANGE_READ');
  } else if (p.quote !== null) throw Error('EXCHANGE_READ');
  return p;
}
export function exchangeMaximum(p) {
  let max = exchangeUnits(p.max_amount_in_nano), balance = exchangeUnits(p.wallet_amount_nano);
  max = max < balance ? max : balance;
  const num = exchangeUnits(p.rate_num), den = exchangeUnits(p.rate_den);
  return !p.enabled || p.paused || !num || !den || max < exchangeUnits(p.min_amount_nano) || max * num / den === 0n ? '0' : max.toString();
}
export function exchangePreviewText(p, locale) {
  const t = exchangeCopy(locale), ru = String(locale).startsWith('ru');
  const amount = (v,token) => `${exchangeFormat(v,token)} ${token}`;
  switch(p.reason) {
    case 'EXCHANGE_EMPTY': return '';
    case 'EXCHANGE_MINIMUM': return `${ru?'Минимальная сумма обмена':'Minimum swap amount'}: ${amount(p.min_amount_nano,p.from_token)}.`;
    case 'EXCHANGE_LIMIT': return `${ru?'Максимальная сумма для этого направления':'Maximum amount for this direction'}: ${amount(p.max_amount_nano,p.from_token)}.`;
    case 'EXCHANGE_LIQUIDITY': return `${ru?'В обменнике доступно':'Available in the exchange'} ${amount(p.available_amount_out_nano,p.to_token)}. ${ru?'Можно обменять до':'You can swap up to'} ${amount(exchangeMaximum(p),p.from_token)}.`;
    case 'EXCHANGE_TOO_SMALL': {
      const num = exchangeUnits(p.rate_num), den = exchangeUnits(p.rate_den);
      const minimum = (den + num - 1n) / num;
      return `${ru?'Минимальная сумма по этому курсу':'Minimum amount at this rate'}: ${amount(minimum.toString(),p.from_token)}.`;
    }
    default: return p.reason ? t.errors[p.reason] : '';
  }
}
export function exchangeState(s, wallet) {
  if (s?.preview === true) throw Error('EXCHANGE_PREVIEW');
  if (!s || !Array.isArray(s.entries) || s.entries.length > 256 || typeof s.blocked !== 'boolean'
      || typeof s.other_pending !== 'boolean' || typeof s.unidentified !== 'boolean') throw Error('EXCHANGE_JOURNAL');
  const ids = new Set();
  for (const e of s.entries) {
    if (!e || !/^[0-9a-f]{64}$/.test(e.message_id) || ids.has(e.message_id) || e.quote?.wallet !== wallet
        || !['pending','delivered','refunded','rejected'].includes(e.outcome)
        || !/^[0-9a-f]{64}$/.test(e.body_hash) || !/^[0-9a-f]{64}$/.test(e.signer) || e.signer==='0'.repeat(64)
        || !Number.isSafeInteger(e.created_at) || e.created_at<=0 || !Number.isSafeInteger(e.expires_at) || e.expires_at<=0 || e.expires_at>4294967295) throw Error('EXCHANGE_JOURNAL');
    ids.add(e.message_id);
    exchangeQuote(e.quote, wallet, {from:e.quote.from_token,to:e.quote.to_token,amount:e.quote.amount_in_nano}, e.quote.expires_at * 1000 - 1);
    if (['delivered','refunded'].includes(e.outcome)) {
      if (!/^[0-9a-f]{64}$/.test(e.receipt_id) || e.receipt_id === e.message_id) throw Error('EXCHANGE_JOURNAL');
      const n = exchangeUnits(e.received_nano);
      if (e.outcome === 'refunded' ? n !== exchangeUnits(e.quote.amount_in_nano) : n < exchangeUnits(e.quote.amount_out_nano)) throw Error('EXCHANGE_JOURNAL');
    } else if (e.receipt_id != null || e.received_nano != null) throw Error('EXCHANGE_JOURNAL');
  }
  if ((s.other_pending || s.unidentified || s.entries.some(e => e.outcome === 'pending')) && !s.blocked) throw Error('EXCHANGE_JOURNAL');
  return s;
}
export function exchangeCopy(locale) {
  const ru = String(locale).startsWith('ru');
  const pair = (r,e) => ru ? r : e;
  return {
    back:pair('Назад','Back'), title:pair('Обменник','Exchange'), from:pair('Отдаёте','You pay'), to:pair('Получаете','You receive'),
    amount:pair('Сумма','Amount'), review:pair('Обменять','Swap'),
    password:pair('Пароль кошелька','Wallet password'),
    confirm:pair('Обменять','Swap'), cancel:pair('Отмена','Cancel'), history:pair('История обменов','Swap history'),
    loading:pair('Обновляем условия…','Refreshing conditions…'), empty:'', none:pair('Обменов пока нет.','No swaps yet.'),
    minimum:pair('Минимум к получению','Minimum received'), balance:pair('Ваш баланс','Your balance'), liquidity:pair('Доступно в обменнике','Available in the exchange'),
    limits:pair('Сумма обмена: от','Swap amount: from'), unlimited:pair('без ограничения пары','no pair limit'), available:pair('Можно обменять до','You can swap up to'),
    rate:pair('Курс','Rate'), ratesLoading:pair('Загружаем курсы…','Loading rates…'),
    ratesStale:pair('Не удалось обновить курсы. Показаны последние полученные значения.','Could not refresh rates. Showing the last received values.'),
    preparing:pair('Подготавливаем обмен…','Preparing the swap…'), biometricError:pair('Не удалось подтвердить действие биометрией. Повторите попытку.','Could not confirm with biometrics. Try again.'),
    BIOMETRIC_PASSWORD_MISSING:pair('Биометрия включена, но защищённый доступ к паролю не настроен. Проверьте настройки биометрии.','Biometrics are enabled but secure password access is not configured. Check biometric settings.'),
    BIOMETRIC_SETTINGS:pair('Не удалось проверить настройки биометрии. Повторите действие.','Could not check biometric settings. Try again.'),
    until:pair('Подтвердите до','Confirm before'), unknown:pair('Проверяем результат обмена…','Checking the swap result…'),
    otherPending:pair('Ожидаем завершения предыдущей операции кошелька…','Waiting for the previous wallet operation…'),
    unidentified:pair('Не удалось определить результат прошлой операции. Новый обмен пока недоступен.','The previous operation could not be identified. New swaps are unavailable for now.'),
    pending:pair('Ожидает подтверждения','Awaiting confirmation'), delivered:pair('Получение подтверждено','Receipt confirmed'), refunded:pair('Обмен отклонён; возврат подтверждён','Swap rejected; refund confirmed'), rejected:pair('Не отправлен из кошелька','Not sent from your wallet'),
    errors: {
      EXCHANGE_PREVIEW:pair('Предпросмотр: реальные обмены отключены.','Preview: real swaps are disabled.'),
      EXCHANGE_READ:pair('Не удалось загрузить условия. Повторяем автоматически…','Could not load conditions. Retrying automatically…'),
      EXCHANGE_AMOUNT:pair('Введите положительную сумму: до 9 знаков для NACKL/SHELL и до 6 для USDC.','Enter a positive amount: up to 9 decimals for NACKL/SHELL and 6 for USDC.'),
      EXCHANGE_PAIR:pair('Выберите разные токены.','Choose different tokens.'),
      EXCHANGE_UNAVAILABLE:pair('Обмен временно недоступен. Условия обновляются автоматически.','Swapping is temporarily unavailable. Conditions refresh automatically.'),
      EXCHANGE_PAUSED:pair('Обменник временно приостановлен.','The exchange is temporarily paused.'),
      EXCHANGE_DISABLED:pair('Это направление обмена временно недоступно.','This swap direction is temporarily unavailable.'),
      EXCHANGE_MINIMUM:pair('Сумма меньше минимальной для этого направления.','The amount is below the minimum for this direction.'),
      EXCHANGE_LIMIT:pair('Сумма превышает лимит этого направления.','The amount exceeds the limit for this direction.'),
      EXCHANGE_LIQUIDITY:pair('В обменнике недостаточно выбранного токена. Уменьшите сумму.','The exchange has insufficient liquidity in this token. Reduce the amount.'),
      EXCHANGE_TOO_SMALL:pair('Сумма слишком мала по текущему курсу.','The amount is too small at the current rate.'),
      EXCHANGE_EMPTY:'',
      EXCHANGE_BALANCE:pair('Не хватает выбранного токена в кошельке.','Insufficient wallet token balance.'),
      EXCHANGE_GAS:pair('Обмен временно недоступен. Попробуйте позже.','Swapping is temporarily unavailable. Try again later.'),
      EXCHANGE_WALLET:pair('Кошелёк изменился или его владелец не подтверждён. Откройте раздел заново.','The wallet changed or ownership could not be verified. Reopen this section.'),
      EXCHANGE_PASSWORD:pair('Неверный пароль кошелька.','Incorrect wallet password.'),
      EXCHANGE_EXPIRED:pair('Срок расчёта истёк. Дождитесь обновления условий и нажмите «Обменять» снова.','The quote expired. Wait for refreshed conditions and press Swap again.'),
      EXCHANGE_CHANGED:pair('Курс, лимиты или расходы изменились. Проверьте новые условия.','The rate, limits or expenses changed. Review the new conditions.'),
      EXCHANGE_PENDING:pair('Проверяем предыдущую операцию…','Checking the previous operation…'),
      EXCHANGE_JOURNAL:pair('Журнал недоступен или повреждён. Новые оплаты заблокированы; сохранённые данные не удаляются.','The operation journal is unavailable or damaged. New payments are blocked; saved data is preserved.'),
      EXCHANGE_ACCESS:pair('Не удалось загрузить условия доступа. Повторяем автоматически…','Could not load access conditions. Retrying automatically…'),
      EXCHANGE_BANNED:pair('Обмен недоступен, пока действует блокировка. Историю и результат прошлых операций можно проверить.','Swapping is unavailable while restricted. You can check history and previous results.'),
      APP_LOCKED:pair('Приложение заблокировано.','The app is locked.'),
    },
  };
}
