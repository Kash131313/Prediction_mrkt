import {archiveDisplayRows} from '../generated/archive-display-native.js';
import {canonicalAddress} from './bytes.js';
import {CONFIG} from '../config.js';
import {validateExchangeEntry} from './exchange-model.js';
const hash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const walletAddress=a=>{const w=canonicalAddress(a,CONFIG.dapp);if(/^0:0{64}$/.test(w))throw new Error('ARCHIVE_PROOF');return w;};
const amount=v=>{if(typeof v!=='string'||! /^(?:0x[0-9a-f]+|[0-9]+)$/i.test(v)||v.length>100)throw new Error('ARCHIVE_PROOF');const n=BigInt(v);if(n<=0n||n>=(1n<<128n))throw new Error('ARCHIVE_PROOF');return n.toString();};
const symbol=v=>({1:'NACKL',2:'SHELL',3:'USDC'}[v]);
const terms=r=>{const p=r.payload;if(r.kind==='DeviceExchange')return [p.quote.from_token,p.quote.to_token,amount(p.quote.amount_in_nano),amount(p.quote.amount_out_nano)];return [symbol(p.fromToken),symbol(p.toToken),amount(p.amountIn),amount(p.amountOut)];};
const same=(a,b)=>JSON.stringify(terms(a))===JSON.stringify(terms(b));
function recordsPage(page,wallet,language,now){
 if(walletAddress(page?.wallet)!==wallet||!Array.isArray(page.records)||page.records.length>20)throw new Error('ARCHIVE_PROOF');
 for(const r of page.records){
  if(!Number.isSafeInteger(r.created)||r.created<=0||r.created>0xffffffff||r.category!=='exchange')throw new Error('ARCHIVE_PROOF');
  if(r.kind==='DeviceExchange'){
   if(walletAddress(r.payload?.quote?.wallet)!==wallet||r.payload.message_id!==r.id||r.payload.created_at!==r.created)throw new Error('ARCHIVE_PROOF');
   if(['delivered','refunded'].includes(r.payload.outcome)){
    if(!hash(r.payload.receipt_id)||r.payload.receipt_id===r.id)throw new Error('ARCHIVE_PROOF');
    const received=amount(r.payload.received_nano),expected=amount(r.payload.outcome==='refunded'?r.payload.quote.amount_in_nano:r.payload.quote.amount_out_nano);
    if(r.payload.outcome==='refunded'?received!==expected:BigInt(received)<BigInt(expected))throw new Error('ARCHIVE_PROOF');
   }else if(r.payload.receipt_id!==null||r.payload.received_nano!==null)throw new Error('ARCHIVE_PROOF');
  }else{
   if(r.kind!=='ExchangePerformed'||r.source!=='chain')throw new Error('ARCHIVE_PROOF');
   const user=walletAddress(r.payload?.user),recipient=walletAddress(r.payload?.recipient);if(user!==wallet&&recipient!==wallet)throw new Error('ARCHIVE_PROOF');
   if(r.metadata?.operation_id!==undefined&&!hash(r.metadata.operation_id))throw new Error('ARCHIVE_PROOF');
   const ids=r.metadata?.output_message_ids;if(ids!==undefined&&(!Array.isArray(ids)||ids.length>512||ids.some(id=>!hash(id))||new Set(ids).size!==ids.length))throw new Error('ARCHIVE_PROOF');
  }
  const t=terms(r);if(!['NACKL','SHELL','USDC'].includes(t[0])||!['NACKL','SHELL','USDC'].includes(t[1])||t[0]===t[1])throw new Error('ARCHIVE_PROOF');
 }
 return archiveDisplayRows(page,'exchange',wallet,language);
}
function display(records,wallet,language){
 const rows=[];for(let i=0;i<records.length;i+=100)rows.push(...archiveDisplayRows({version:1,wallet,records:records.slice(i,i+100),before:null},'exchange',wallet,language));return rows;
}
function localRecords(entries,wallet){return entries.map(raw=>{const e=validateExchangeEntry(raw);if(e.wallet!==wallet)throw new Error('ARCHIVE_WALLET');return {id:e.message_id,created:e.created_at,category:'exchange',kind:'DeviceExchange',source:'device',transaction_id:null,payload:e,metadata:{}};});}
export function localExchangeRows(entries,wallet,language='ru'){
 wallet=walletAddress(wallet);return display(localRecords(entries,wallet),wallet,language).map(r=>({...r,local:true}));
}
// These are display rows only. Neither a server note nor a contract history
// row changes the independently verified durable financial-operation state.
export function mergeExchangeHistory(records,entries,wallet,language='ru'){
 wallet=walletAddress(wallet);const locals=localRecords(entries,wallet),localMap=new Map(locals.map(r=>[r.id,r]));
 // Keep newer locally proven completion when the server still has its pending
 // device note. Original native dedup otherwise hides the newer local result.
 const chosen=records.filter(r=>!(r.kind==='DeviceExchange'&&localMap.has(r.id)&&localMap.get(r.id).payload.outcome!=='pending'&&r.payload.outcome!==localMap.get(r.id).payload.outcome));
 const rows=display(chosen,wallet,language);
 // The exact native ID-based precedence: contract rows supersede device notes,
 // archive rows supersede the equivalent local operation or recipient receipt.
 const receiptIds=new Set(rows.flatMap(r=>r.receiptIds)),operationIds=new Set(rows.map(r=>r.operationId).filter(Boolean)),chainReceiptIds=new Set(rows.filter(r=>!r.device).flatMap(r=>r.receiptIds)),chainOperationIds=new Set(rows.filter(r=>!r.device).map(r=>r.operationId).filter(Boolean));
 for(const r of records){const p=r.payload,op=r.kind==='DeviceExchange'?r.id:r.metadata?.operation_id;let related=op&&localMap.get(op);if(!related&&r.kind!=='DeviceExchange')related=locals.find(l=>r.metadata?.output_message_ids?.includes(l.payload.receipt_id));if(related&&!same(r,related))throw new Error('ARCHIVE_PROOF');if(r.kind==='DeviceExchange'&&localMap.has(r.id)&&!same(r,localMap.get(r.id)))throw new Error('ARCHIVE_PROOF');}
 const local=localExchangeRows(entries,wallet,language).filter(r=>!receiptIds.has(entries.find(e=>e.message_id===r.operationId)?.receipt_id)&&!operationIds.has(r.operationId));
 const archived=rows.filter(row=>!(row.device&&(chainOperationIds.has(row.operationId)||row.receiptIds.some(id=>chainReceiptIds.has(id)))));
 return [...local,...archived].map(r=>({...r,local:localMap.has(r.operationId)})).sort((a,b)=>b.date-a.date||b.id.localeCompare(a.id));
}
export async function readArchivedExchanges({wallet,archive,entries=[],language='ru',signal,now=Date.now}){
 wallet=walletAddress(wallet);localRecords(entries,wallet);if(!archive)throw new Error('ARCHIVE_AUTH_REQUIRED');
 let before=null,previous=null;const cursors=new Set(),ids=new Set(),records=[];
 for(let index=0;index<500;index++){
  signal?.throwIfAborted();const page=await archive.history({category:'exchange',before,signal});signal?.throwIfAborted();recordsPage(page,wallet,language,now);
  for(const r of page.records){if(ids.has(r.id)||previous&&(r.created>previous.created||r.created===previous.created&&r.id>=previous.id))throw new Error('ARCHIVE_PROOF');ids.add(r.id);records.push(r);previous=r;}
  if(page.before===null){signal?.throwIfAborted();return {wallet,rows:mergeExchangeHistory(records,entries,wallet,language),checkedAt:now(),historyComplete:false};}
  if(!page.records.length||typeof page.before!=='string'||!page.before||page.before.length>1024||/\p{Cc}/u.test(page.before)||cursors.has(page.before)||page.before===before)throw new Error('ARCHIVE_CURSOR');
  cursors.add(page.before);before=page.before;
 }
 throw new Error('ARCHIVE_CURSOR');
}
