import {readArchivedExchanges,localExchangeRows} from './exchange-history.js';
import {exchangeAmount,exchangePreview} from '../generated/exchange-native.js';
import {CONFIG} from '../config.js';
import {fetchAccount,deadline} from './read-network.js';
import {readMessages,submitExchange} from './transfer-network.js';
import {readExchangeHistory} from './transfer-history.js';
import {validateOperation,validOperationUpdate} from './transfer-model.js';
import {validateExchangeQuote,validateExchangeEntry} from './exchange-model.js';
import {signBytes} from './wallet-crypto.js';
import {unhex} from './bytes.js';
import {small,boolean} from './market.js';
export const EXCHANGE_VAULT='0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94';
const symbols=['NACKL','SHELL','USDC'];
function scope(session,parent){const controller=new AbortController(),access=session.actionSignal;const abort=()=>controller.abort();access.addEventListener('abort',abort,{once:true});parent?.addEventListener('abort',abort,{once:true});if(access.aborted||parent?.aborted)abort();return {signal:controller.signal,close(){access.removeEventListener('abort',abort);parent?.removeEventListener('abort',abort);}};}
export class WalletExchange{
 #vault;#session;#reader;#chain;#snapshot;#account;#abi;#now;#send;#messages;#history;#archive;#synced=new Map();#uploads=Promise.resolve();#busy=false;
 constructor({vault,session,reader,chain,snapshot,abi,archive,account=fetchAccount,now=Date.now,send=submitExchange,messages=readMessages,history=readExchangeHistory}){this.#archive=archive;this.#vault=vault;this.#session=session;this.#reader=reader;this.#chain=chain;this.#snapshot=snapshot;this.#account=account;this.#abi=JSON.stringify(abi);this.#now=now;this.#send=send;this.#messages=messages;this.#history=history;}
 #identity(){const i=this.#session.identity;if(!i?.binding)throw new Error('SESSION_CHANGED');return i;}
 #check(i,signal){signal?.throwIfAborted();if(JSON.stringify(i)!==JSON.stringify(this.#session.identity))throw new Error('SESSION_CHANGED');}
 async #state(i,signal){const s=await this.#vault.operationState(i.binding.address);this.#check(i,signal);if(s.records.some(r=>r.entry.signer!==i.publicKey))throw new Error('OPERATION_RECORD_INVALID');return s;}
 async state({signal}={}){const a=scope(this.#session,signal);try{const i=this.#identity(),s=await this.#state(i,a.signal);return {...s,records:s.records.filter(r=>r.kind==='exchange')};}finally{a.close();}}
 clear(){this.#synced.clear();}
 async #sync(entries,i,signal){
  if(!this.#archive)return;
  const task=this.#uploads.then(async()=>{
   this.#check(i,signal);const changed=entries.filter(e=>this.#synced.get(e.message_id)!==JSON.stringify(e));
   for(let offset=0;offset<changed.length;offset+=100){const batch=changed.slice(offset,offset+100);await this.#archive.exchangePut({entries:batch,signal});this.#check(i,signal);for(const e of batch)this.#synced.set(e.message_id,JSON.stringify(e));}
  });this.#uploads=task.catch(()=>{});return task;
 }
 async syncHistoryNotes({signal}={}){
  if(!this.#archive)return;
  const a=scope(this.#session,signal),d=deadline(a.signal,45000);
  try{const i=this.#identity(),s=await this.#state(i,d.signal);await this.#sync(s.records.filter(r=>r.kind==='exchange').map(r=>r.entry),i,d.signal);this.#check(i,d.signal);}
  finally{d.close();a.close();}
 }
 async savedHistory({signal,language='ru'}={}){
  const a=scope(this.#session,signal),d=deadline(a.signal,90000);
  try{const i=this.#identity(),s=await this.#state(i,d.signal),entries=s.records.filter(r=>r.kind==='exchange').map(r=>r.entry);
   // Best effort, idempotent upload of public notes. Failed upload does not
   // discard local operations or stop reading a healthy existing archive.
   try{await this.#sync(entries,i,d.signal);}catch{this.#check(i,d.signal);}
   try{const h=await readArchivedExchanges({wallet:i.binding.address,archive:this.#archive,entries,language,signal:d.signal,now:this.#now});this.#check(i,d.signal);return {...h,blocked:s.blocked,records:s.records.filter(r=>r.kind==='exchange')};}
   catch(error){this.#check(i,d.signal);error.localRows=localExchangeRows(entries,i.binding.address,language);error.localRecords=s.records.filter(r=>r.kind==='exchange');throw error;}
  }finally{d.close();a.close();}
 }
 async rates({signal}={}){const a=scope(this.#session,signal),d=deadline(a.signal,35000);try{const i=this.#identity(),account=await this.#account(EXCHANGE_VAULT,{signal:d.signal});const rows=await this.#chain.call({op:'nativeExchangeRates',account,now:Math.floor(this.#now()/1000)},{signal:d.signal,timeout:30000});this.#check(i,d.signal);return rows;}finally{d.close();a.close();}}
 async #preview(i,{from,to,amount},signal){
  this.#check(i,signal);if(!symbols.includes(from)||!symbols.includes(to)||from===to)throw new Error('EXCHANGE_PAIR');
  const amountNano=exchangeAmount(amount,from);
  const [wallet,account,market]=await Promise.all([this.#reader.snapshot(i,signal),this.#account(EXCHANGE_VAULT,{signal}),this.#account(CONFIG.market,{signal})]);this.#check(i,signal);
  const stats=await this.#snapshot(this.#chain,market,signal).get('getCreatorStats',{creator:i.binding.address});this.#check(i,signal);
  if(boolean(stats.permanentBan)||small(stats.tempBanUntil,0xffffffff)>Math.floor(this.#now()/1000))throw new Error('EXCHANGE_BANNED');
  const p=await this.#chain.call({op:'nativeExchangePreview',account,walletAccount:wallet.account,wallet:i.binding.address,walletAbi:this.#abi,from,to,amount:amountNano,balances:wallet.balances,now:Math.floor(this.#now()/1000)},{signal,timeout:30000});this.#check(i,signal);
  if(p?.wallet!==i.binding.address||p.from_token!==from||p.to_token!==to||p.amount_in_nano!==amountNano)throw new Error('EXCHANGE_READ');
  exchangePreview(p,i.binding.address,{from,to,amount:amountNano},this.#now());if(p.quote)validateExchangeQuote(p.quote);return p;
 }
 async preview(intent,{signal}={}){const a=scope(this.#session,signal),d=deadline(a.signal,45000);try{return await this.#preview(this.#identity(),intent,d.signal);}finally{d.close();a.close();}}
 async prepare(intent,{signal}={}){intent=structuredClone(intent);const a=scope(this.#session,signal),d=deadline(a.signal,45000);try{const i=this.#identity(),s=await this.#state(i,d.signal);if(s.blocked||s.records.some(r=>r.kind==='exchange'&&r.entry.outcome==='pending'))throw new Error('TRANSFER_PENDING');const p=await this.#preview(i,intent,d.signal);if(!p.quote)throw new Error(p.reason||'EXCHANGE_READ');return {quote:p.quote,signer:i.publicKey,intent:structuredClone(intent)};}finally{d.close();a.close();}}
 async submit(review,password,{signal,onAuthorized=()=>{},onReserved=()=>{}}={}){
  if(this.#busy)throw new Error('TRANSFER_PENDING');this.#busy=true;const a=scope(this.#session,signal),d=deadline(a.signal,60000);signal=d.signal;
  try{
   const i=this.#identity();validateExchangeQuote(review.quote);if(review.quote.wallet!==i.binding.address||review.signer!==i.publicKey)throw new Error('SESSION_CHANGED');
   const expiry=()=>{const n=review.quote.expires_at-Math.floor(this.#now()/1000);if(n<=0||n>120)throw new Error('EXCHANGE_EXPIRED');};expiry();
   const authorized=await this.#session.withSecret(password,async(payload,secret)=>{
    secret.checkpoint();onAuthorized();secret.checkpoint();expiry();const s=await this.#state(i,secret.signal);if(s.blocked||s.records.some(r=>r.kind==='exchange'&&r.entry.outcome==='pending'))throw new Error('TRANSFER_PENDING');
    const p=await this.#preview(i,review.intent,secret.signal);secret.checkpoint();if(!p.quote)throw new Error(p.reason||'EXCHANGE_READ');
    await this.#chain.call({op:'nativeExchangeReview',reviewed:review.quote,current:p.quote,now:Math.floor(this.#now()/1000)},{signal:secret.signal});secret.checkpoint();expiry();
    const request={quote:review.quote,publicKey:i.publicKey,nowMs:this.#now()};
    const u=await this.#chain.call({...request,op:'exchangePrepare'},{signal:secret.signal});secret.checkpoint();
    const signature=await signBytes(payload.phrase,unhex(u.hashToSign,32),i.publicKey);secret.checkpoint();
    const prepared=await this.#chain.call({...request,op:'exchangeAttach',signature},{signal:secret.signal});secret.checkpoint();expiry();
    const e=validateExchangeEntry(prepared.entry);if(e.signer!==i.publicKey||JSON.stringify(e.quote)!==JSON.stringify(review.quote)){
     // Rust/JS object key order may differ. Compare canonical validated field values.
     if(e.signer!==i.publicKey||Object.keys(e.quote).some(k=>e.quote[k]!==review.quote[k]))throw new Error('EXCHANGE_JOURNAL');
    }
    return {prepared,encrypted:secret.record};
   },{signal});password='';this.#check(i,signal);expiry();
   const record=validateOperation({version:1,kind:'exchange',entry:authorized.prepared.entry});
   await this.#vault.reserveOperation(record,authorized.encrypted,{signal});onReserved(structuredClone(record));
   let acceptedByNode=false;try{this.#check(i,signal);acceptedByNode=Boolean((await this.#send(authorized.prepared,{signal,now:this.#now})).acceptedByNode);}catch{/* Durable record is retained. Never resend. */}
   void this.syncHistoryNotes().catch(()=>{});return {record,acceptedByNode};
  }finally{password='';this.#busy=false;d.close();a.close();}
 }
 async recheck(id,{signal}={}){
  const a=scope(this.#session,signal),d=deadline(a.signal,40000);signal=d.signal;
  try{
   const i=this.#identity(),s=await this.#state(i,signal);let previous=s.records.find(r=>r.kind==='exchange'&&r.entry.message_id===id);if(!previous)throw new Error('OPERATION_NOT_FOUND');if(previous.entry.outcome!=='pending')return previous;
   const save=async e=>{this.#check(i,signal);const next=validateOperation({version:1,kind:'exchange',entry:e});validOperationUpdate(previous,next);if(JSON.stringify(previous)!==JSON.stringify(next)){await this.#vault.updateOperation(previous,next,{signal});this.#reader?.invalidate?.(i);previous=next;void this.syncHistoryNotes().catch(()=>{});}return previous;};
   const cache=[];let root;const short=deadline(signal,8000);try{[root]=await this.#messages([id],{signal:short.signal});}catch{this.#check(i,signal);}finally{short.close();}
   if(root)cache.push(root);
   // Recover a source that was pruned/missing from the message index. Native
   // history requires finality, complete pages and a verified retention floor.
   let initial;try{initial=await this.#chain.call({op:'exchangeReceipt',entry:previous.entry,messages:cache},{signal});}catch{this.#check(i,signal);}
   if(initial?.entry?.outcome&&initial.entry.outcome!=='pending')return await save(initial.entry);
   if(!root||root?.dst_transaction?.status_name!=='Finalized'||!initial||!initial.need?.length){
    const h=await this.#history(previous.entry,{chain:this.#chain,signal});this.#check(i,signal);if(h?.entry)return await save(h.entry);if(h?.message){cache.length=0;cache.push(h.message);}
   }
   for(let hop=0;hop<4;hop++){
    this.#check(i,signal);const r=await this.#chain.call({op:'exchangeReceipt',entry:previous.entry,messages:cache},{signal});this.#check(i,signal);validateExchangeEntry(r.entry);
    if(r.entry.outcome!=='pending')return await save(r.entry);
    if(!Array.isArray(r.need)||r.need.length!==1||cache.some(m=>(m?.id||'').replace(/^message\//,'')===r.need[0]))break;
    const rows=await this.#messages(r.need,{signal});this.#check(i,signal);if(!rows[0])break;cache.push(rows[0]);
   }
   return previous;
  }finally{d.close();a.close();}
 }
}
