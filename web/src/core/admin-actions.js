import {readAdminActionHistory} from './transfer-history.js';
import {ed25519} from '@noble/curves/ed25519.js';
import {hex,unhex,canonicalAddress} from './bytes.js';
import {CONFIG,dappFor} from '../config.js';
import {fetchAccount,deadline} from './read-network.js';
import {readMessages,isDuplicateOfSameMessage,isTransientNodeError} from './transfer-network.js';
import {AdminOperationStore,adminEntry} from './admin-operation-store.js';
export const ADMIN_SOURCES=Object.freeze({pm:CONFIG.market,exchange:'0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94',msig:'0:f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782'});
// Короткий текст ошибки ноды (для показа администратору): только печатные символы, до 300 знаков.
export function nodeReason(error){let text=typeof error==='string'?error:[error?.message,error?.data?.message,error?.code,error?.data?.exit_code!==undefined?'exit code '+error.data.exit_code:''].filter(Boolean).join(' · ');if(!text)try{text=JSON.stringify(error);}catch{text='';}return String(text).replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,300);}
// Отправка подписанного сообщения с повторами: та же подпись (тот же message_id) безопасна для повтора —
// нода отвечает DUPLICATE_MESSAGE, если уже приняла. Повторяем при сбое связи, пока не истёк срок подписи.
export async function submitAdminAction(prepared,{signal,fetchImpl=fetch,now=Date.now,pause=(ms,s)=>new Promise((ok,no)=>{const t=setTimeout(ok,ms);s?.addEventListener('abort',()=>{clearTimeout(t);no(s.reason);},{once:true});})}={}){
 const e=adminEntry(prepared.entry);if(!Object.values(ADMIN_SOURCES).includes(e.wallet)||typeof prepared.body!=='string'||prepared.body.length>256*1024||!/^[A-Za-z0-9+/]+={0,2}$/.test(prepared.body)||Math.floor(now()/1000)>=e.expires_at)throw Error('ADMIN_MESSAGE');
 let last=Error('ADMIN_SUBMISSION_UNKNOWN');
 for(let attempt=0;attempt<4;attempt++){
  signal?.throwIfAborted();if(attempt&&Math.floor(now()/1000)>=e.expires_at-1)break;
  const timeout=deadline(signal,8000);
  try{const r=await fetchImpl('https://mainnet.ackinacki.org/v2/messages',{method:'POST',mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',signal:timeout.signal,headers:{'Content-Type':'application/json'},body:JSON.stringify([{id:e.message_id,body:prepared.body,expire_at:e.expires_at,thread_id:null,ext_message_token:null,dapp_id:dappFor(e.wallet),account_id:e.wallet.slice(2)}])});const raw=await r.text();
   if(raw.length>65536)throw Error('ADMIN_SUBMISSION_UNKNOWN');
   if(isDuplicateOfSameMessage(raw,e.message_id))return {acceptedByNode:true,duplicate:true};
   if(!r.ok){last=Error('ADMIN_SUBMISSION_UNKNOWN');last.node='HTTP '+r.status;}
   else{let item=JSON.parse(raw);if(Array.isArray(item)){if(item.length!==1)throw Error('ADMIN_SUBMISSION_UNKNOWN');item=item[0];}
    // Явный отказ ноды (контракт не принял сообщение): повтор не поможет — возвращаем причину.
    // Временный сбой сети (нода не переслала сообщение производителю блоков и т.п.) — повторяем ту же подпись.
    if(item&&item.error!=null&&item.error!==false&&isTransientNodeError(item.error)){last=Error('ADMIN_SUBMISSION_UNKNOWN');last.node=nodeReason(item.error);}
    else if(item&&item.error!=null&&item.error!==false){const err=Error('ADMIN_SUBMISSION_UNKNOWN');err.node=nodeReason(item.error);throw err;}
    else{
    if(!item||item.id!==undefined&&item.id!==e.message_id||!(item.result!=null&&item.result!==false||item.error===false&&item.id===e.message_id))throw Error('ADMIN_SUBMISSION_UNKNOWN');
    return {acceptedByNode:true};}}
  }catch(err){signal?.throwIfAborted();if(err?.node){const out=Error('ADMIN_SUBMISSION_UNKNOWN');out.node=err.node;throw out;}last=Error('ADMIN_SUBMISSION_UNKNOWN');last.node=err?.name==='TimeoutError'||err?.name==='AbortError'?'нет ответа сети':'сбой связи';}
  finally{timeout.close();}
  await pause(1000*(attempt+1),signal);
 }
 throw last;
}
export class AdminActions{
 #session;#chain;#account;#store;#send;#messages;#history;#now;#owner;#wait;#busy=false;#generation=0;#active=new Set();
 constructor({session,chain,owner,account=fetchAccount,store=new AdminOperationStore(),send=submitAdminAction,messages=readMessages,history=readAdminActionHistory,now=Date.now,wait=ms=>new Promise(ok=>setTimeout(ok,ms))}){this.#wait=wait;this.#session=session;this.#chain=chain;this.#account=account;this.#store=store;this.#send=send;this.#messages=messages;this.#history=history;this.#now=now;this.#owner=owner;}
 clear(){this.#generation++;for(const c of this.#active)c.abort();this.#active.clear();}
 #scope(parent){const identity=JSON.stringify(this.#session.identity),access=this.#session.actionSignal,owner=this.#owner();if(!owner||!this.#session.identity?.binding||access.aborted)throw Error('ADMIN_LOCKED');const generation=this.#generation,c=new AbortController(),abort=()=>c.abort();this.#active.add(c);access.addEventListener('abort',abort,{once:true});parent?.addEventListener('abort',abort,{once:true});if(parent?.aborted)abort();const d=deadline(c.signal,120000);return {signal:d.signal,owner,check:()=>{d.signal.throwIfAborted();if(generation!==this.#generation||access!==this.#session.actionSignal||JSON.stringify(this.#session.identity)!==identity||owner!==this.#owner())throw Error('SESSION_CHANGED');},close:()=>{this.#active.delete(c);d.close();access.removeEventListener('abort',abort);parent?.removeEventListener('abort',abort);}};}
 async #read(s){const rows=await this.#store.read({signal:s.signal});s.check();for(const entry of rows){await this.#chain.call({op:'adminActionValidate',entry},{signal:s.signal});s.check();}return rows;}
 async state({signal}={}){const s=this.#scope(signal);try{const entries=await this.#read(s);return {entries,blocked:entries.some(e=>e.outcome.state==='pending')};}finally{s.close();}}
 async #input(kind,request,s){request=structuredClone(request);if(!['config','ban','resolution','exchange','withdraw'].includes(kind))throw Error('ADMIN_ACTION');const address=kind==='exchange'?ADMIN_SOURCES.exchange:kind==='withdraw'?ADMIN_SOURCES[request.source]:ADMIN_SOURCES.pm;if(!address||request.source==='pm')throw Error('WITHDRAW_PM_PROTECTED');const account=await this.#account(address,{signal:s.signal});s.check();const nowMs=this.#now(),input={op:'adminActionQuote',account,publicKey:s.owner,kind,request,now:Math.floor(nowMs/1000),nowMs};if(kind==='config'){input.key=request.key;input.value=request.value;}if(kind==='withdraw'){// Получатель в своём DApp ID (официальный кошелёк «dapp::адрес»): DApp запоминается в dest_dapp для повторной проверки при подписи.
const foreign=/^([0-9a-f]{64})::([0-9a-f]{64})$/.exec(String(request.dest).trim().toLowerCase());if(foreign){request.dest='0:'+foreign[2];request.dest_dapp=foreign[1];}else request.dest=canonicalAddress(request.dest,CONFIG.dapp);if(request.dest_dapp!==undefined&&!/^[0-9a-f]{64}$/.test(request.dest_dapp))throw Error('WITHDRAW_ADDRESS');input.recipientAccount=await this.#account(request.dest,{signal:s.signal,...(request.dest_dapp?{dapp:request.dest_dapp}:{})});s.check();}return input;}
 async quote(kind,request,{signal}={}){const s=this.#scope(signal);try{const rows=await this.#read(s);if(rows.some(e=>e.outcome.state==='pending'))throw Error('ADMIN_PENDING');const input=await this.#input(kind,request,s),reviewed=await this.#chain.call(input,{signal:s.signal,timeout:90000});s.check();return {kind,request:input.request,reviewed};}finally{s.close();}}
 async execute(key,selection,{signal,onAuthorized=()=>{}}={}){
  if(this.#busy)throw Error('ADMIN_PENDING');const s=this.#scope(signal);this.#busy=true;let bytes;
  try{const frozen=structuredClone(selection),rows=await this.#read(s);if(rows.some(e=>e.outcome.state==='pending'))throw Error('ADMIN_PENDING');bytes=unhex(key,32);key='';const publicKey=hex(ed25519.getPublicKey(bytes));if(publicKey!==frozen.reviewed?.owner_pubkey)throw Error('ADMIN_OWNER');onAuthorized();s.check();const input=await this.#input(frozen.kind,frozen.request,s);input.publicKey=publicKey;input.reviewed=frozen.reviewed;const prepared=await this.#chain.call({...input,op:'adminActionPrepare'},{signal:s.signal,timeout:90000});s.check();const signature=hex(ed25519.sign(unhex(prepared.hashToSign,32),bytes));bytes.fill(0);const signed=await this.#chain.call({...input,op:'adminActionAttach',signature},{signal:s.signal,timeout:90000});s.check();const entry=adminEntry(signed.entry);await this.#chain.call({op:'adminActionValidate',entry},{signal:s.signal});s.check();await this.#store.reserve(entry,{signal:s.signal});s.check();let node=null;try{await this.#send(signed,{signal:s.signal,now:this.#now});}catch(err){s.check();node=err?.node||null;}finally{signed.body='';}let result=entry;for(let attempt=0;attempt<8;attempt++){result=await this.#recheck(result,s);if(result.outcome.state!=='pending')break;await this.#wait(1000);s.check();}return node?{...result,node}:result;
  }finally{key='';bytes?.fill(0);s.close();this.#busy=false;}
 }
 async #recheck(entry,s){if(entry.outcome.state!=='pending')return entry;try{let roots=await this.#messages([entry.message_id],{signal:s.signal});s.check();if(roots.length!==1||!roots[0]){if(Math.floor(this.#now()/1000)<=entry.expires_at+1)return entry;const history=await this.#history(entry,{chain:this.#chain,signal:s.signal});s.check();if(history?.entry){const next=adminEntry(history.entry);await this.#chain.call({op:'adminActionValidate',entry:next},{signal:s.signal});s.check();return this.#store.finish(next,{signal:s.signal});}if(!history?.message)return entry;roots=[history.message];}const plan=await this.#chain.call({op:'adminActionProofPlan',entry,message:roots[0]},{signal:s.signal});s.check();if(!plan.finalized||!Array.isArray(plan.ids)||plan.ids.length>512)return entry;const messages=[];for(let i=0;i<plan.ids.length;i+=100){messages.push(...await this.#messages(plan.ids.slice(i,i+100),{signal:s.signal}));s.check();}const next=adminEntry(await this.#chain.call({op:'adminActionReceipt',entry,message:roots[0],messages},{signal:s.signal,timeout:90000}));s.check();return await this.#store.finish(next,{signal:s.signal});}catch{s.check();return entry;}}
 async recheck({signal}={}){const s=this.#scope(signal);try{const rows=await this.#read(s);for(const entry of rows)if(entry.outcome.state==='pending')await this.#recheck(entry,s);const entries=await this.#read(s);return {entries,blocked:entries.some(e=>e.outcome.state==='pending')};}finally{s.close();}}
}
