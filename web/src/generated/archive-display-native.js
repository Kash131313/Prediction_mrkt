import {formatTokenAmount} from './native/token-amount.js';
import {toSdk3Address} from './archive-address-native.js';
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
    row.title=ru?'Запись обмена с устройства':'Device swap record';row.lines.push(`${money(p.quote.amount_in_nano,p.quote.from_token)} → ${money(p.quote.amount_out_nano,p.quote.to_token)}`);
    row.lines.push(({pending:ru?'Проверяем результат':'Checking result',delivered:ru?'Зачислено':'Credited',refunded:ru?'Возвращено':'Refunded',rejected:ru?'Не выполнено':'Not executed'})[p.outcome]||'');
   }else if(category==='exchange'){
    const from=token(p.fromToken),to=token(p.toToken);if(r.kind!=='ExchangePerformed'||!from||!to||from===to)throw Error('ARCHIVE_PROOF');
    row.title=ru?'Обмен исполнен контрактом':'Swap executed by contract';row.lines.push(`${money(p.amountIn,from)} → ${money(p.amountOut,to)}`);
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
