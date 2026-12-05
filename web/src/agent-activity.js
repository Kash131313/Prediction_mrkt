// Журнал действий ИИ-агентов (12.11.2026): превращает записи сервера в понятные строки.
// Никакой логики доступа здесь нет — только тексты. Секретов в записях сервера нет.
const TOKENS = { NACKL: 9, SHELL: 9, USDC: 6, VMSHELL: 9 };
const TOKEN_BY_ID = { 1: 'NACKL', 2: 'SHELL', 3: 'USDC' };

export function amountText(nano, token) {
  const decimals = TOKENS[token] ?? 9;
  try {
    const value = BigInt(nano), base = 10n ** BigInt(decimals), whole = value / base, rest = String(value % base).padStart(decimals, '0').replace(/0+$/, '');
    return `${whole}${rest ? '.' + rest : ''}`;
  } catch { return String(nano); }
}
const short = a => typeof a === 'string' && a.length > 18 ? a.slice(0, 8) + '…' + a.slice(-4) : String(a ?? '');

// Кому: имя, как его написал агент, и адрес из расчёта — чтобы владелец видел оба.
function recipients(entry) {
  const named = [].concat(entry.brief?.recipients ?? []).filter(Boolean), resolved = entry.review?.recipients ?? [];
  if (!named.length && !resolved.length) return '';
  const list = (resolved.length ? resolved : named).slice(0, 3).map((address, i) => {
    const name = named.length === resolved.length ? named[i] : '';
    return name && name !== address ? `${name} (${short(address)})` : short(address);
  });
  const extra = (resolved.length || named.length) - list.length;
  return list.join(', ') + (extra > 0 ? ` и ещё ${extra}` : '');
}

const READS = {
  'wallet.overview': ['Посмотрел баланс', 'Viewed the balance'], 'wallet.history': ['Посмотрел историю кошелька', 'Viewed wallet history'],
  'wallet.operations': ['Посмотрел операции кошелька', 'Viewed wallet operations'], 'wallet.recheck': ['Проверил статус операции', 'Rechecked an operation'],
  'wallet.upgradeStatus': ['Проверил обновление кошелька', 'Checked the wallet update'], 'wallet.recheckUpgrade': ['Проверил обновление кошелька', 'Checked the wallet update'],
  'market.personal': ['Посмотрел свои ставки и события', 'Viewed own bets and events'], 'market.offers': ['Посмотрел вторичный рынок', 'Viewed the secondary market'],
  'market.trades': ['Посмотрел сделки', 'Viewed trades'], 'market.settlement': ['Посмотрел расчёт выплат', 'Viewed settlement'], 'market.operations': ['Посмотрел операции маркета', 'Viewed market operations'],
  'market.recheck': ['Проверил статус операции маркета', 'Rechecked a market operation'], 'market.catalog': ['Искал события', 'Searched events'], 'market.profile': ['Посмотрел профиль и ранг', 'Viewed a profile and rank'],
  'exchange.rates': ['Посмотрел курсы обмена', 'Viewed exchange rates'], 'exchange.operations': ['Посмотрел операции обмена', 'Viewed exchange operations'], 'exchange.recheck': ['Проверил статус обмена', 'Rechecked an exchange'],
  'notifications.history': ['Прочитал ленту уведомлений', 'Read the notification feed'], 'notifications.settings': ['Посмотрел настройки уведомлений', 'Viewed notification settings'],
  'community.state': ['Посмотрел свои лайки и избранное', 'Viewed own likes and favorites'],
};
const MARKET_ACTIONS = {
  'bet-options': ['условия ставки', 'bet options'], bet: ['ставка', 'bet'], accept: ['принять приглашение', 'accept invitation'], reject: ['отказаться от приглашения', 'reject invitation'],
  'create-options': ['условия создания события', 'creation options'], create: ['создание события', 'create event'], 'create-private': ['создание частного пари', 'create private bet'],
  'resolve-options': ['условия объявления результата', 'resolve options'], resolve: ['объявление результата', 'announce result'], cancel: ['отмена события', 'cancel event'], publish: ['публикация пари', 'publish bet'],
  'private-result-options': ['условия результата пари', 'private result options'], 'private-propose': ['предложить результат пари', 'propose private result'], 'private-confirm': ['подтвердить результат пари', 'confirm private result'],
  'private-dispute': ['оспорить результат пари', 'dispute private result'], dispute: ['спор', 'dispute'], finalize: ['завершение события', 'finalize event'], timeout: ['возврат по просрочке', 'timeout refund'],
  settle: ['продолжение выплат', 'continue settlement'], 'claim-options': ['условия выплаты', 'claim options'], claim: ['получение выплаты', 'claim payout'], 'listing-create': ['выставить позицию на продажу', 'list a position'],
  'listing-edit': ['изменить цену позиции', 'edit a listing'], 'listing-cancel': ['снять позицию с продажи', 'cancel a listing'], purchase: ['купить позицию', 'buy a position'],
};
const OUTCOME_ERRORS = {
  AGENT_EXECUTION_UNCERTAIN: ['результат неизвестен — проверьте операции в кошельке', 'result unknown — check wallet operations'],
  AGENT_EXECUTION_FAILED: ['не удалось выполнить', 'failed'], AGENT_REVIEW: ['расчёт не найден или уже использован', 'quote not found or already used'],
  AGENT_CANCELLED: ['вы отказали', 'you declined'], APP_LOCKED: ['кошелёк был заблокирован', 'wallet was locked'], COMMUNITY_LIKE_CLOSED: ['ставки по событию закрыты', 'betting is closed'],
};

// Одна строка журнала: { title, details, status, money }.
export function describeEntry(entry, en = false) {
  const t = (ru, eng) => (en ? eng : ru), op = entry.operation, b = entry.brief || {}, r = entry.review || {};
  const token = b.token || r.token || r.quote?.from_token || r.intent?.from || '';
  let title = READS[op]?.[en ? 1 : 0], details = '';
  const execute = /\.(execute|executeBatch|executeUpgrade)$/.test(op), prepare = /\.(prepare|prepareBatch|prepareUpgrade)$/.test(op);
  if (!title && op.startsWith('transfer.')) {
    const sum = r.totalNano ? `${amountText(r.totalNano, token)} ${token}` : b.amount ? `${b.amount} ${token}` : '', to = recipients(entry);
    title = execute ? t('ПЕРЕВОД', 'TRANSFER') : prepare ? t('Подготовил перевод (деньги не ушли)', 'Prepared a transfer (nothing sent)') : op;
    details = [sum, to && '→ ' + to].filter(Boolean).join(' ');
  } else if (!title && op.startsWith('exchange.')) {
    const q = r.quote, from = q?.from_token || r.intent?.from || b.from || '', to = q?.to_token || r.intent?.to || b.to || '';
    const give = q ? amountText(q.amount_in_nano, from) : r.intent?.amount || b.amount || '', get = q ? amountText(q.amount_out_nano, to) : '';
    title = execute ? t('ОБМЕН', 'EXCHANGE') : prepare ? t('Подготовил обмен (деньги не ушли)', 'Prepared an exchange (nothing sent)') : op;
    details = `${give} ${from} → ${get ? get + ' ' : ''}${to}`.trim();
  } else if (!title && op.startsWith('market.')) {
    const action = b.action || r.action, name = MARKET_ACTIONS[action]?.[en ? 1 : 0] || action || '', event = b.eventId ?? r.eventId, sel = b.selection || {};
    title = execute ? t('МАРКЕТ', 'MARKET') : prepare ? t('Подготовил действие в маркете (деньги не ушли)', 'Prepared a market action (nothing sent)') : op;
    const stake = sel.amountNano ? `${amountText(sel.amountNano, TOKEN_BY_ID[sel.tokenId] || token)} ${TOKEN_BY_ID[sel.tokenId] || token}` : '';
    details = [name, event && event !== '0' ? `#${event}` : '', stake, r.title && `«${r.title}»`].filter(Boolean).join(' · ');
  } else if (!title && op === 'community.like') { title = t('Поставил лайк', 'Liked an event'); details = `#${b.eventId ?? ''}`; }
  else if (!title && op === 'community.follow') { title = b.follow === false ? t('Убрал автора из избранного', 'Removed a creator from favorites') : t('Добавил автора в избранное', 'Added a creator to favorites'); details = short(b.creator); }
  else if (!title && op === 'market.reminder') title = t('Включил напоминание о сроке события', 'Set an event reminder');
  else if (!title && op === 'notifications.updateSettings') title = t('Изменил настройки уведомлений', 'Changed notification settings');
  else if (!title && /^notifications\.(read|delete)$/.test(op)) { title = op.endsWith('read') ? t('Отметил уведомления прочитанными', 'Marked notifications read') : t('Удалил уведомления', 'Deleted notifications'); details = b.idsCount ? String(b.idsCount) : ''; }
  else if (!title && op.startsWith('wallet.')) title = execute ? t('ОБНОВЛЕНИЕ КОДА КОШЕЛЬКА', 'WALLET CODE UPDATE') : t('Подготовил обновление кошелька', 'Prepared a wallet update');
  else if (!title && op.startsWith('admin.')) { title = execute ? t('ДЕЙСТВИЕ АДМИНИСТРАТОРА', 'ADMIN ACTION') : t('Админка: чтение или подготовка', 'Admin: read or prepare'); details = b.kind || ''; }
  title ||= op;
  let status, ok = false;
  if (entry.outcome === 'ok') { status = t('выполнено', 'done'); ok = true; }
  else if (entry.outcome) { const known = OUTCOME_ERRORS[entry.outcome]?.[en ? 1 : 0]; status = t('ошибка: ', 'error: ') + (known || entry.outcome); }
  else if (entry.state === 'queued') status = t('ждёт выполнения', 'waiting');
  else if (entry.state === 'running') status = t('выполняется', 'running');
  else if (entry.state === 'revoked') status = t('отменено (подключение отозвано)', 'cancelled (connection revoked)');
  else status = entry.state;
  return { title, details, status, ok, money: !!entry.money };
}

export function logTime(ms, en = false) {
  return new Intl.DateTimeFormat(en ? 'en-GB' : 'ru-RU', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date(ms));
}
