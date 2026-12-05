import { createWalletActionAuth } from './wallet-action-auth.js';
import { formatTokenAmount } from './token-amount.js';
import { toSdk3Address } from './address.js';
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const integer=v=>{const s=String(v??'');const n=/^0x[0-9a-f]+$/i.test(s)?BigInt(s):/^\d+$/.test(s)?BigInt(s):null;if(n===null||n<0n||n>=(1n<<128n))throw Error('ARCHIVE_PROOF');return n.toString();};
const token=v=>({1:'NACKL',2:'SHELL',3:'USDC'}[Number(v)]);
const money=(amount,symbol)=>`${formatTokenAmount(integer(amount),symbol==='USDC'?6:9)} ${symbol}`;
const address=v=>typeof v==='string'?toSdk3Address(v).toLowerCase():'';
export function archiveDisplayRows(page,category,wallet,locale){
 const ru=String(locale).startsWith('ru'),rows=[];
 if(!page||page.version!==1||address(page.wallet)!==address(wallet)||!Array.isArray(page.records)||page.records.length>(category==='account'?10000:100)||page.before!==null&&(typeof page.before!=='string'||!page.before||page.before.length>1024))throw Error('ARCHIVE_PROOF');
 const names={BetPlaced:['Ставка размещена','Bet placed'],EventCreated:['Событие создано','Event created'],InvitationAccepted:['Приглашение принято','Invitation accepted'],InvitationRejected:['Приглашение отклонено','Invitation rejected'],PrivateBetPublished:['Пари опубликовано','Bet published'],EventCancelled:['Событие отменено','Event cancelled'],WinningsClaimed:['Выплата по ставке','Bet payout'],MarketPaymentsV1:['Выплаты по событию','Event payments'],ResultProposed:['Результат предложен','Result proposed'],ResultAnnounced:['Результат объявлен','Result announced'],EventResolved:['Событие завершено','Event resolved'],DisputeOpened:['Спор открыт','Dispute opened'],AdminResolved:['Спор разрешён','Dispute resolved']};
 const ids=new Set();
 for(const r of page.records){
  if(!hash(r.id)||ids.has(r.id))throw Error('ARCHIVE_PROOF');ids.add(r.id);
  const created=category==='account'?r.timestamp:r.created;if(!Number.isSafeInteger(created)||created<0)throw Error('ARCHIVE_PROOF');
  const row={id:r.id,date:created*1000,lines:[],eventId:null,receiptIds:[],operationId:null};
  if(category==='account'){
   row.title=r.is_incoming?(ru?'Входящий перевод':'Incoming transfer'):(ru?'Исходящий перевод':'Outgoing transfer');
   for(const [field,symbol] of [['nackl_nano','NACKL'],['shell_nano','SHELL'],['usdc_nano','USDC']])if(r[field]&&integer(r[field])!=='0')row.lines.push(money(r[field],symbol));
   row.lines.push(String(r.counterparty||''));
  }else{
   if(r.category!==category||r.kind!=='DeviceExchange'&&!hash(r.transaction_id)||!r.payload||typeof r.payload!=='object')throw Error('ARCHIVE_PROOF');
   const p=r.payload,m=r.metadata||{};
   if(category==='exchange'&&r.kind==='DeviceExchange'){
    if(r.source!=='device'||address(p.quote?.wallet)!==address(wallet)||!['NACKL','SHELL','USDC'].includes(p.quote?.from_token)||!['NACKL','SHELL','USDC'].includes(p.quote?.to_token)||!['pending','delivered','refunded','rejected'].includes(p.outcome))throw Error('ARCHIVE_PROOF');
    row.device=true;row.operationId=r.id;row.receiptIds=hash(p.receipt_id)?[p.receipt_id]:[];
    row.title=ru?'Обмен':'Swap';row.lines.push(`${money(p.quote.amount_in_nano,p.quote.from_token)} → ${money(p.quote.amount_out_nano,p.quote.to_token)}`);
    row.lines.push(({pending:ru?'Проверяем результат':'Checking result',delivered:ru?'Зачислено':'Credited',refunded:ru?'Возвращено':'Refunded',rejected:ru?'Не выполнено':'Not executed'})[p.outcome]||'');
   }else if(category==='exchange'){
    const from=token(p.fromToken),to=token(p.toToken);if(r.kind!=='ExchangePerformed'||!from||!to||from===to)throw Error('ARCHIVE_PROOF');
    row.title=ru?'Обмен':'Swap';row.lines.push(`${money(p.amountIn,from)} → ${money(p.amountOut,to)}`);
    row.receiptIds=Array.isArray(m.output_message_ids)?m.output_message_ids.filter(hash):[];row.operationId=hash(m.operation_id)?m.operation_id:null;
   }else{
    row.title=names[r.kind]?.[ru?0:1]||r.kind;
    const event=Number(p.eventId??(r.kind==='EventCreated'?p.id:0));if(Number.isSafeInteger(event)&&event>0){row.eventId=event;row.lines.push(`${ru?'Событие':'Event'} #${event}`);}
    const symbol=token(p.tokenId??p.bet_token??m.bet_token);
    if(Array.isArray(p.payments)&&symbol){for(const payment of p.payments)if(address(payment.recipient)===address(wallet))row.lines.push(money(payment.amount,symbol));}
    else if(p.amount!==undefined&&symbol)row.lines.push(money(p.amount,symbol));
   }
  }
  rows.push(row);
 }return rows;
}
// Read-only history. It never changes a pending payment or authorizes a resend.
export function createArchiveHistory({root,invoke,getWallet,getLocale,category,account=null,getAdminKey=()=>'',onNavigate=()=>{},isCurrent=()=>root.isConnected,showSummary=true,retryDelays=[2000,5000,10000]}){
 let alive=true,host=null,wallet=null,rows=[],before=null,loaded=false,busy=false,error='',connect=false,version=0,locals=[],noteRevision='';
 let authorization=null,retryTimer=null,retryAttempt=0,retryMore=false,reloadRequested=false;
 const stopRetry=()=>{if(retryTimer!==null)clearTimeout(retryTimer);retryTimer=null;};
 const auth=createWalletActionAuth({el:root,getLocale});
 const clear=()=>{stopRetry();retryAttempt=0;reloadRequested=false;authorization=null;auth.cancel();version++;rows=[];locals=[];before=null;loaded=false;busy=false;wallet=null;error='';connect=false;host?.replaceChildren();};
 window.addEventListener('app-access-locked',clear);window.addEventListener('wallet-identity-changed',clear);
 const live=()=>alive&&isCurrent()&&root.isConnected;
 const tr=(ru,en)=>String(getLocale()).startsWith('ru')?ru:en;
 const current=(owner,epoch)=>live()&&epoch===version&&address(getWallet())===address(owner);
 function draw(){
  if(!live()||!host?.isConnected)return;host.replaceChildren();if(wallet&&address(wallet)!==address(getWallet()))return;
  const status=document.createElement('p');status.className='exchange-caption';status.setAttribute('role','status');status.textContent=error||(busy?tr('Загружаем историю…','Loading history…'):'');if(status.textContent)host.appendChild(status);
  const receiptIds=new Set(rows.flatMap(r=>r.receiptIds)),operationIds=new Set(rows.map(r=>r.operationId).filter(Boolean)),chainReceiptIds=new Set(rows.filter(r=>!r.device).flatMap(r=>r.receiptIds)),chainOperationIds=new Set(rows.filter(r=>!r.device).map(r=>r.operationId).filter(Boolean));
  for(const e of [...locals].reverse()){
   if(receiptIds.has(e.receipt_id)||operationIds.has(e.message_id))continue;
   const p=document.createElement('p');p.className='archive-history-card';p.textContent=`${money(e.quote.amount_in_nano,e.quote.from_token)} → ${money(e.quote.amount_out_nano,e.quote.to_token)}\n${({pending:tr('Проверяем результат','Checking result'),delivered:tr('Получение подтверждено','Receipt confirmed'),refunded:tr('возврат подтверждён','refund confirmed'),rejected:tr('Не отправлен','Not sent')})[e.outcome]||e.outcome}`;host.appendChild(p);
  }
  for(const row of rows){if(row.device&&(chainOperationIds.has(row.operationId)||row.receiptIds.some(id=>chainReceiptIds.has(id))))continue;const card=document.createElement('article');card.className='archive-history-card';const title=document.createElement('strong');title.textContent=row.title;card.appendChild(title);for(const symbol of [...new Set(row.lines.join(' ').match(/\b(?:NACKL|SHELL|USDC)\b/g)||[])]){const icon=document.createElement('img');icon.className='exchange-rate-icon';icon.src='/tokens/'+symbol.toLowerCase()+(symbol==='USDC'?'.svg':'.png');icon.alt='';card.appendChild(icon);}for(const line of row.lines){const p=document.createElement('p');p.textContent=line;card.appendChild(p);}const time=document.createElement('time');time.dateTime=new Date(row.date).toISOString();time.textContent=new Date(row.date).toLocaleString(getLocale());card.appendChild(time);if(row.eventId){const b=document.createElement('button');b.className='back-btn';b.textContent=tr('Открыть событие','Open event');b.onclick=()=>onNavigate('market-event',{eventId:row.eventId});card.appendChild(b);}host.appendChild(card);}
  if(loaded&&!rows.length&&!locals.length){const p=document.createElement('p');p.className='market-list-state';p.textContent=tr(category==='exchange'?'Обменов пока нет.':'Записей пока нет.',category==='exchange'?'No swaps yet.':'No records yet.');host.appendChild(p);}
  const button=document.createElement('button');button.type='button';button.className='market-load-more';button.disabled=busy||authorization!==null;
  if(connect){button.textContent=tr('Показать историю','Show history');button.onclick=()=>void authorize();host.appendChild(button);}
  else if(error||!loaded||before){button.textContent=error?tr('Повторить','Retry'):loaded?tr('Загрузить ещё','Load more'):tr('Загрузить историю','Load history');button.onclick=()=>void load(loaded&&before!==null);host.appendChild(button);}
 }
 async function authorize(){
  if(authorization||busy||!live())return;
  const owner=getWallet(),epoch=version,ticket={};authorization=ticket;stopRetry();draw();let password='';
  try{
   password=await auth.request(()=>current(owner,epoch),tr('Доступ к истории','Access history'));
   if(!password||!current(owner,epoch))return;
   await invoke('financial_archive_action',{action:'connect',args:{password,expectedWallet:owner}});
   if(current(owner,epoch)){connect=false;await load(false);}
  }catch{if(current(owner,epoch)){error=tr('Не удалось открыть историю. Проверьте пароль и соединение.','Could not open the history. Check your password and connection.');draw();}}
  finally{password='';if(authorization===ticket){authorization=null;draw();if(reloadRequested&&current(owner,epoch)){reloadRequested=false;void load(false);}}}
 }
 async function load(more=false,automatic=false){
  if(!live()||busy)return;const owner=getWallet();if(!owner)return;stopRetry();if(!automatic)retryAttempt=0;retryMore=more;let retryable=false;const epoch=version,requested=more?before:null;wallet=owner;busy=true;error='';draw();
  try{const page=await invoke('financial_archive_action',{action:category==='account'?'account-history':'history',args:{expectedWallet:owner,category,before:requested,...(category==='account'?{account,adminKey:getAdminKey()}: {})}});if(!current(owner,epoch))return;
   if(more&&page.before===requested)throw Error('ARCHIVE_CURSOR');if(category==='account'&&address(page.account)!==address(account))throw Error('ARCHIVE_PROOF');const fresh=archiveDisplayRows(page,category,owner,getLocale()),map=new Map((more?rows:[]).map(r=>[r.id,r]));for(const row of fresh)map.set(row.id,row);rows=[...map.values()].sort((a,b)=>b.date-a.date||b.id.localeCompare(a.id));before=page.before;wallet=owner;loaded=true;connect=false;retryAttempt=0;
  }catch(e){if(current(owner,epoch)){const code=String(e?.message||e);connect=/ARCHIVE_AUTH_REQUIRED/.test(code);retryable=/^ARCHIVE_(NETWORK|BUSY|RATE_LIMIT|UNAVAILABLE)$/.test(code);error=tr('Не удалось загрузить историю. Повторите позже.','Could not load the history. Try again later.');}}
  finally{if(current(owner,epoch)){
   busy=false;draw();
   if(reloadRequested&&!authorization){reloadRequested=false;void load(false);}
   else if(retryable&&retryAttempt<retryDelays.length){const delay=retryDelays[retryAttempt++];retryTimer=setTimeout(()=>{retryTimer=null;if(current(owner,epoch))return load(more,true);},delay);}
  }}
 }
 const connected=()=>{if(!live())return;stopRetry();connect=false;retryAttempt=0;if(busy||authorization){reloadRequested=true;return;}void load(false);};
 const online=()=>{if(live()&&error&&!connect&&!busy)void load(retryMore);};
 window.addEventListener('archive-access-connected',connected);window.addEventListener('online',online);
 return{mount(node){host=node;if(!host)return;const owner=getWallet();if(wallet&&address(wallet)!==address(owner)){stopRetry();retryAttempt=0;authorization=null;auth.cancel();version++;rows=[];before=null;loaded=false;busy=false;error='';connect=false;wallet=null;}draw();if(!loaded&&!busy&&!error&&owner)void load();},load,setLocal(entries){locals=entries||[];draw();if(category==='exchange'&&locals.length){const revision=JSON.stringify(locals);if(revision!==noteRevision){noteRevision=revision;const owner=getWallet();void(async()=>{try{for(let i=0;i<locals.length;i+=100){await invoke('financial_archive_action',{action:'exchange-put',args:{expectedWallet:owner,entries:locals.slice(i,i+100)}});}if(live())void load(false);}catch{noteRevision='';}})();}}},setAccount(next){if(next!==account){stopRetry();retryAttempt=0;authorization=null;auth.cancel();version++;account=next;rows=[];before=null;loaded=false;busy=false;error='';connect=false;draw();}},dispose(){alive=false;stopRetry();authorization=null;version++;window.removeEventListener('archive-access-connected',connected);window.removeEventListener('online',online);window.removeEventListener('app-access-locked',clear);window.removeEventListener('wallet-identity-changed',clear);auth.cleanup();host=null;rows=[];locals=[];}};
}
