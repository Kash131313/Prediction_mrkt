import { shortAmount, balanceAmount } from '../../../ui-kit.js';
import { createWalletActionAuth } from './wallet-action-auth.js';
// User exchange: exact units, immutable review, durable native operation state.
export const EXCHANGE_TOKENS = ['NACKL','SHELL','USDC'];
const LIMIT = (1n << 128n) - 1n;
// Serialize ownership changes: a delayed start/stop from a departed screen must
// finish before the next screen starts its stream.
export function createExchangeStream(invoke) {
  let owner = null, queue = Promise.resolve();
  return live => {
    const ticket = {}; owner = ticket;
    queue = queue.then(async () => {if (owner === ticket && live()) await invoke('start_exchange_sse');}).catch(() => {});
    return () => {
      if (owner !== ticket) return;
      owner = null;
      queue = queue.then(() => invoke('stop_exchange_sse')).catch(() => {});
    };
  };
}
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
export function installExchange({root, invoke, wallet, locale, onExit = () => {}, historyRenderer=null}) {
  const n=id=>root.querySelector('#'+id),t=exchangeCopy(locale);
  const auth=createWalletActionAuth({el:root,getLocale:()=>locale});
  let alive=true,generation=0,timer,expiryTimer,pollTimer,current=null,state=null,sending=false,authorizing=false,activeRead=null;
  let unresolved=false,formKey=null,needsRecheck=true,recovery=null,activeId=null,resetAfter=null,resetFingerprint=null;
  let ratesRead=null,ratesTime=0,haveRates=false,lastPreview=null;
  const live=()=>alive&&root.isConnected;
  async function readBounded(command,args){let deadline;try{return await Promise.race([invoke(command,args),new Promise((_,reject)=>{deadline=setTimeout(()=>reject(Error('EXCHANGE_READ')),30000);})]);}finally{clearTimeout(deadline);}}
  const form=()=>({from:n('exchangeFrom').value,to:n('exchangeTo').value,amount:exchangeAmount(n('exchangeAmount').value,n('exchangeFrom').value)});
  const fingerprint=()=>JSON.stringify(form());
  const errorText=e=>String(e?.message||e)==='EXCHANGE_EMPTY'?'':t.errors[String(e?.message||e)] || t[String(e?.message||e)] || t.errors.EXCHANGE_READ;
  function invalidate(clear=false){
    generation++;clearTimeout(timer);clearTimeout(expiryTimer);current=null;n('btnDoExchange').disabled=true;
    if(clear){n('exchangeResult').textContent=t.loading;n('exchangeCosts').textContent='';}
    if(!sending)auth.cancel();
  }
  // Обмен обновляется по сигналу кошелька (exchange_activity) и запасной проверкой раз в 30 с (было 20 с), 13.11.2026.
  function schedulePoll(delay=30000){
    clearTimeout(pollTimer);
    if(live())pollTimer=setTimeout(()=>{if(!live())return;if(activeRead||sending||authorizing||document.hidden){schedulePoll(1500);return;}return refresh(true);},delay);
  }
  async function refreshRates(){
    if(!live()||ratesRead||Date.now()-ratesTime<20000)return;
    const task=(async()=>{
      if(!haveRates)n('exchangeRatesStatus').textContent=t.ratesLoading;
      try{
        const values=await invoke('get_exchange_rates');
        if(!live())return;
        if(!Array.isArray(values)||values.length!==6)throw Error('EXCHANGE_READ');
        const seen=new Set();
        for(const p of values){
          const key=p.from_token+':'+p.to_token;
          if(!EXCHANGE_TOKENS.includes(p.from_token)||!EXCHANGE_TOKENS.includes(p.to_token)||p.from_token===p.to_token||seen.has(key)||typeof p.enabled!=='boolean')throw Error('EXCHANGE_READ');
          seen.add(key);exchangeUnits(p.rate_num);exchangeUnits(p.rate_den);
        }
        n('exchangeRates').replaceChildren();
        for(const p of values){
          const row=document.createElement('p');
          const label=document.createElement('span');label.className='exchange-rate-text';
          label.textContent=p.enabled&&p.rate_num!=='0'&&p.rate_den!=='0'?exchangeRate(p):`${p.from_token} → ${p.to_token}: ${t.errors.EXCHANGE_DISABLED}`;
          const icon=document.createElement('img');icon.className='exchange-rate-icon';
          icon.src='/tokens/'+p.from_token.toLowerCase()+(p.from_token==='USDC'?'.svg':'.png');icon.alt='';
          row.appendChild(icon);row.appendChild(label);n('exchangeRates').append(row);
        }
        haveRates=true;ratesTime=Date.now();n('exchangeRatesStatus').textContent='';
      }catch{if(live())n('exchangeRatesStatus').textContent=haveRates?t.ratesStale:t.errors.EXCHANGE_READ;}
    })();ratesRead=task;try{await task;}finally{if(ratesRead===task)ratesRead=null;}
  }
  function drawState(){
    const box=n('exchangeHistory');if(!historyRenderer)box.replaceChildren();n('exchangeHistorySection').hidden=historyRenderer?false:!state?.entries.length;
    const active=state?.entries.find(e=>e.message_id===activeId);
    const notice=n('exchangeOperationStatus');
    notice.textContent=state?.unidentified?t.unidentified:state?.blocked?(state.other_pending?t.otherPending:t.unknown):active?t[active.outcome]:'';
    notice.hidden=!notice.textContent;
    if(historyRenderer){historyRenderer(state?.entries||[]);return;}
    for(const e of [...(state?.entries||[])].reverse()){
      const p=document.createElement('p');p.style.overflowWrap='anywhere';const q=e.quote;
      p.textContent=`${exchangeFormat(q.amount_in_nano,q.from_token)} ${q.from_token} → ${exchangeFormat(q.amount_out_nano,q.to_token)} ${q.to_token}\n${t[e.outcome]}${e.received_nano?': '+exchangeFormat(e.received_nano,e.outcome==='refunded'?q.from_token:q.to_token)+' '+(e.outcome==='refunded'?q.from_token:q.to_token):''}`;box.append(p);
    }
  }
  async function loadState(recheck=false,epoch=null){
    const checked=exchangeState(await invoke(recheck?'recheck_exchange_operations':'get_exchange_operations',{expectedWallet:wallet}),wallet);
    if(!live()||epoch!==null&&epoch!==generation)return null;
    state=checked;unresolved=checked.unidentified;
    if(!activeId)activeId=checked.entries.find(e=>e.outcome==='pending')?.message_id||null;
    if(resetAfter&&checked.entries.some(e=>e.message_id===resetAfter&&e.outcome!=='pending')){
      try{if(fingerprint()===resetFingerprint){n('exchangeAmount').value='';formKey=null;}}catch{}
      resetAfter=null;resetFingerprint=null;
    }
    drawState();return checked;
  }
  function recover(){
    if(recovery||!live())return;
    needsRecheck=false;
    recovery=(async()=>{
      if(state?.other_pending)await Promise.allSettled([
        readBounded('recheck_wallet_transfer_operations',{expectedWallet:wallet}),readBounded('recheck_market_operations'),readBounded('recheck_wallet_code_update_operations',{expectedWallet:wallet})
      ]);
      if(live())await loadState(true);
    })().catch(()=>{needsRecheck=true;}).finally(()=>{recovery=null;if(live()&&!sending&&!authorizing)schedulePoll(1500);});
  }
  async function refresh(recheck=false){
    if(!live()||sending||authorizing)return;
    void refreshRates();needsRecheck ||= recheck;
    // A late request may never leave the current read permanently marked busy.
    const ticket={};activeRead=ticket;
    let keep=false;try{keep=!!current&&formKey===fingerprint()&&!!exchangeQuote(current,wallet,form());}catch{}
    if(keep)generation++;else invalidate();
    const epoch=generation;let retryDelay=30000;
    if(!n('exchangeReserve').textContent)n('exchangeStatus').textContent=t.loading;
    try{
      const s=await loadState(false,epoch);if(!s||!live()||epoch!==generation)return;
      if(needsRecheck||s.blocked){needsRecheck=false;if(s.blocked||s.entries.some(e=>e.outcome==='pending'))recover();}
      if(unresolved||s.blocked){current=null;n('btnDoExchange').disabled=true;retryDelay=5000;n('exchangeStatus').textContent='';return;}
      const f=form(),fp=fingerprint();formKey=fp;
      if(f.from===f.to)throw Error('EXCHANGE_PAIR');
      const p=await invoke('get_exchange_preview',{expectedWallet:wallet,fromToken:f.from,toToken:f.to,amountInNano:f.amount});
      if(!live()||epoch!==generation||fp!==fingerprint()||authorizing)return;
      exchangePreview(p,wallet,f);clearTimeout(expiryTimer);current=null;n('btnDoExchange').disabled=true;
      lastPreview=p;const out=exchangeFormat(p.amount_out_nano,f.to),short=shortAmount(out),ru=String(locale).startsWith('ru');
      n('exchangeResult').textContent=p.rate_num!=='0'&&p.rate_den!=='0'?`${short!==out?'≈':''}${short} ${f.to}`:t.errors.EXCHANGE_DISABLED;n('exchangeResult').title=`${out} ${f.to}`;
      const max=exchangeMaximum(p),balance=exchangeUnits(p.wallet_amount_nano),limited=exchangeUnits(max)<balance;
      if(n('exchangeBalance'))n('exchangeBalance').textContent=`${ru?'Баланс':'Balance'} ${balanceAmount(exchangeFormat(p.wallet_amount_nano,f.from))} ${f.from}`;
      n('exchangeReserve').textContent=max==='0'?'':`${ru?'Можно до':'Up to'} ${shortAmount(exchangeFormat(max,f.from))} ${f.from}${limited&&exchangeUnits(p.max_amount_in_nano)<balance?(ru?' (резерв обменника)':' (exchange reserve)'):''}`;
      if(n('exchangeMax'))n('exchangeMax').hidden=max==='0';
      n('exchangeCosts').textContent=p.rate_num!=='0'&&p.rate_den!=='0'?`${exchangeRate(p)} · ${ru?'без комиссии':'no fee'}`:'';
      n('exchangeStatus').textContent=exchangePreviewText(p,locale);
      if(!p.quote)return;
      current=structuredClone(p.quote);n('btnDoExchange').disabled=false;
      expiryTimer=setTimeout(()=>{if(live()&&epoch===generation&&!sending&&!authorizing){invalidate();void refresh(true);}},Math.max(0,p.quote.expires_at*1000-Date.now()));
    }catch(e){retryDelay=5000;if(live()&&epoch===generation&&!authorizing){current=null;n('exchangeStatus').textContent=errorText(e);n('btnDoExchange').disabled=true;}}
    finally{if(activeRead===ticket){activeRead=null;if(live())schedulePoll(retryDelay);}}
  }
  const change=()=>{
    if(sending)return;
    let key;try{key=fingerprint();}catch{key=JSON.stringify([n('exchangeFrom').value,n('exchangeTo').value,n('exchangeAmount').value]);}
    if(key===formKey)return;for(const side of ['From','To']){const icon=n('exchange'+side+'Icon');if(icon)icon.src='/tokens/'+n('exchange'+side).value.toLowerCase()+(n('exchange'+side).value==='USDC'?'.svg':'.png');}formKey=key;activeId=null;invalidate(true);drawState();n('exchangeStatus').textContent='';timer=setTimeout(()=>refresh(),250);
  };
  // Одинаковые токены не выбрать: второй список сам меняется на прежнее значение первого.
  let prevFrom=n('exchangeFrom').value,prevTo=n('exchangeTo').value;
  const keepDifferent=side=>{const a=n('exchangeFrom'),b=n('exchangeTo');if(a.value===b.value){if(side==='from')b.value=prevFrom;else a.value=prevTo;}if(a.value!==prevFrom)n('exchangeAmount').value='';prevFrom=a.value;prevTo=b.value;};
  n('exchangeFrom').addEventListener('change',()=>keepDifferent('from'));n('exchangeTo').addEventListener('change',()=>keepDifferent('to'));
  for(const id of ['exchangeFrom','exchangeTo','exchangeAmount']){n(id).addEventListener('input',change);n(id).addEventListener('change',change);}
  n('exchangeSwap')?.addEventListener('click',()=>{if(sending||authorizing)return;const a=n('exchangeFrom'),b=n('exchangeTo'),v=a.value;a.value=b.value;b.value=v;prevFrom=a.value;prevTo=b.value;n('exchangeAmount').value='';change();});
  n('exchangeMax')?.addEventListener('click',()=>{if(sending||authorizing||!lastPreview||lastPreview.from_token!==n('exchangeFrom').value)return;const max=exchangeMaximum(lastPreview);if(max==='0')return;n('exchangeAmount').value=exchangeFormat(max,lastPreview.from_token);change();});
  const resume=()=>{if(live()&&!document.hidden&&!sending&&!authorizing&&!activeRead)void refresh(true);};document.addEventListener('visibilitychange',resume);
  async function exchange(){
    if(!live()||sending||authorizing||!current||state?.blocked||unresolved)return;
    let checked,password='',retryReview=false;const priorIds=new Set((state?.entries||[]).map(e=>e.message_id));
    try{
      checked=structuredClone(exchangeQuote(current,wallet,form()));
      const fp=fingerprint();authorizing=true;activeId=null;drawState();
      const ru=String(locale).startsWith('ru');
      password=await auth.request(()=>live()&&fp===fingerprint(),{title:ru?'Подтвердите обмен':'Confirm swap',rows:[[ru?'Отдаёте':'You pay',`${exchangeFormat(checked.amount_in_nano,checked.from_token)} ${checked.from_token}`],[ru?'Получите':'You get',`${exchangeFormat(checked.amount_out_nano,checked.to_token)} ${checked.to_token}`],[ru?'Курс':'Rate',exchangeRate(checked).replace(/^1 /,'1 ')],[ru?'Газ':'Gas',ru?'оплачивает приложение':'paid by the app']]});
      authorizing=false;
      if(!password||!live())return;
      if(checked.expires_at*1000<=Date.now())throw Error('EXCHANGE_EXPIRED');
      exchangeQuote(checked,wallet,form());sending=true;n('btnDoExchange').disabled=true;
      // The auth dialog has already been removed. Network preparation and
      // confirmation run without retaining a password form over the screen.
      n('exchangeOperationStatus').textContent=t.preparing;n('exchangeOperationStatus').hidden=false;
      for(const id of ['exchangeFrom','exchangeTo','exchangeAmount'])n(id).disabled=true;
      const submitted=invoke('exchange_tokens_with_password',{password,reviewed:checked});password='';const result=await submitted;
      if(!live())return;
      activeId=result?.message_id||null;resetAfter=activeId;resetFingerprint=fp;
      const s=await loadState();if(!live())return;
      const entry=s?.entries.find(e=>e.message_id===activeId&&JSON.stringify(e.quote)===JSON.stringify(checked));
      if(!entry){unresolved=true;await invoke('get_exchange_operations',{expectedWallet:wallet,quarantine:true});}
      if(live()){n('exchangeStatus').textContent='';n('exchangeOperationStatus').textContent=entry?t[entry.outcome==='pending'?'unknown':entry.outcome]:t.unknown;n('exchangeOperationStatus').hidden=false;}
    }catch(e){
      if(live()){
        const code=String(e?.message||e);retryReview=code==='EXCHANGE_PASSWORD';
        if(authorizing&&!sending){n('exchangeStatus').textContent=t[code]||t.biometricError;}
        else if(Object.hasOwn(t.errors,code)&&code!=='APP_LOCKED'&&code!=='EXCHANGE_JOURNAL'||code.startsWith('BIOMETRIC_')){
          n('exchangeOperationStatus').hidden=true;n('exchangeOperationStatus').textContent='';n('exchangeStatus').textContent=errorText(e);
        }else if(checked&&sending){
          try{const s=await loadState();const candidates=s?.entries.filter(e=>!priorIds.has(e.message_id)&&JSON.stringify(e.quote)===JSON.stringify(checked))||[];const saved=candidates.length===1?candidates[0]:null;if(saved){activeId=saved.message_id;resetAfter=saved.message_id;resetFingerprint=JSON.stringify({from:checked.from_token,to:checked.to_token,amount:checked.amount_in_nano});if(saved.outcome!=='pending'){if(fingerprint()===resetFingerprint)n('exchangeAmount').value='';formKey=null;resetAfter=null;}}else{unresolved=true;await invoke('get_exchange_operations',{expectedWallet:wallet,quarantine:true});}}catch{}
          n('exchangeOperationStatus').textContent=t.unknown;n('exchangeOperationStatus').hidden=false;
        }else n('exchangeStatus').textContent=errorText(e);
      }
    }finally{
      password='';authorizing=false;
      if(sending){sending=false;current=null;
        if(retryReview){try{current=structuredClone(exchangeQuote(checked,wallet,form()));}catch{}}
      }
      if(live()){for(const id of ['exchangeFrom','exchangeTo','exchangeAmount'])n(id).disabled=false;if(retryReview&&current)n('btnDoExchange').disabled=false;schedulePoll(1500);}
    }
  }
  n('btnDoExchange').addEventListener('click',()=>{void exchange();});
  const operationsUpdated=()=>{if(live()&&!sending&&!authorizing)void refresh();};
  if(typeof window!=='undefined')window.addEventListener('app-operations-updated',operationsUpdated);
  return{refresh,invalidate,dispose(){if(typeof window!=='undefined')window.removeEventListener('app-operations-updated',operationsUpdated);alive=false;generation++;auth.cleanup();clearTimeout(timer);clearTimeout(expiryTimer);clearTimeout(pollTimer);document.removeEventListener('visibilitychange',resume);onExit();}};
}
