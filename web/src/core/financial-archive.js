import {EVENTS_API_ROOT} from './events-client.js';
import {validateExchangeEntry} from './exchange-model.js';
import {CONFIG} from '../config.js';
import {hex,random,digest,utf8,canonicalAddress} from './bytes.js';
import {signBytes} from './wallet-crypto.js';
import {deadline} from './read-network.js';
const ORIGIN='https://4all.website:8443',ROOT=ORIGIN+'/api/archive/v1/';
const sdk=wallet=>CONFIG.dapp+'::'+canonicalAddress(wallet,CONFIG.dapp).slice(2);
// Owner archive access permits reads and public device-note sync in this
// unlocked session. It never authorizes a financial transaction. No bearer,
// password or seed is persisted in storage, returned to tools or written to logs.
const RETRY_ROUTES=new Set(['history','account-history','challenge','notification-feed','notification-history','notification-state','admin-notification-status','admin-notification-challenge','admin-notification-revoke','admin-notification-settings']);
export class FinancialArchive {
 #session;#chain;#fetch;#now;#cap=null;#connecting=null;#connectingAccess=null;#generation=0;
 constructor({session,chain,fetchImpl=fetch,now=Date.now}){this.#session=session;this.#chain=chain;this.#fetch=fetchImpl.bind(globalThis);this.#now=now;}
 clear(){this.#generation++;this.#cap=null;this.#connecting=null;this.#connectingAccess=null;}
 #scope(signal,timeout=25000){
  const identity=this.#session.identity,access=this.#session.actionSignal;
  if(!identity?.binding||access.aborted)throw new Error('ARCHIVE_WALLET');
  const request=deadline(access,timeout),controller=new AbortController(),abort=()=>controller.abort();
  request.signal.addEventListener('abort',abort,{once:true});signal?.addEventListener('abort',abort,{once:true});
  const check=()=>{if(signal?.aborted||request.signal.aborted||JSON.stringify(this.#session.identity)!==JSON.stringify(identity))controller.abort();controller.signal.throwIfAborted();};
  check();return {identity,access,signal:controller.signal,check,close(){controller.abort();request.close();request.signal.removeEventListener('abort',abort);signal?.removeEventListener('abort',abort);}};
 }
 // Повторяем (до 3 раз) только чтение и безопасные для повтора запросы; создание записей — один раз, чтобы не было дублей.
 async #post(route,payload,scope,bearer,attempts=RETRY_ROUTES.has(route)?3:1){
  if(!['challenge','confirm','history','exchange-put','notification-feed','notification-history','notification-put','notification-state','notification-push-config','notification-push-subscribe','admin-notification-challenge','admin-notification-confirm','admin-notification-status','admin-notification-revoke','admin-notification-settings','agent-create','agent-list','agent-revoke','agent-delete','agent-log','agent-next','agent-check','agent-complete','account-history'].includes(route))throw new Error('ARCHIVE_ACTION');
  for(let attempt=0;attempt<attempts;attempt++){
   scope.check();if(attempt)await new Promise(ok=>setTimeout(ok,700*attempt));scope.check();const request=deadline(scope.signal,route==='history'?8000:20000);
   try{
    const response=await this.#fetch(ROOT+route,{method:'POST',mode:'cors',credentials:'omit',redirect:'error',cache:'no-store',signal:request.signal,headers:{'Content-Type':'application/json',...(bearer?{Authorization:'Bearer '+bearer}:{})},body:JSON.stringify(payload)});scope.check();
    if(response.status===401)throw new Error('ARCHIVE_AUTH_REQUIRED');
    if([408,429,500,502,503,504].includes(response.status)&&attempt+1<attempts)continue;
    if(!response.ok)throw new Error('ARCHIVE_NETWORK');
    const raw=await response.text();scope.check();if(raw.length>32*1024*1024)throw new Error('ARCHIVE_PROOF');
    try{return JSON.parse(raw);}catch(error){if(route==='history'&&payload.category==='market')throw Error('ARCHIVE_PROOF');throw error;}
   }catch(error){scope.check();if(error.message==='ARCHIVE_AUTH_REQUIRED'||error.message==='ARCHIVE_PROOF')throw error;if(attempt+1>=attempts)throw new Error('ARCHIVE_NETWORK');}
   finally{request.close();}
  }throw new Error('ARCHIVE_NETWORK');
 }
 connect(password){
  if(this.#connecting&&this.#connectingAccess===this.#session.actionSignal)return this.#connecting;
  this.#connectingAccess=this.#session.actionSignal;const generation=++this.#generation,task=this.#connect(password,generation);password='';this.#connecting=task;
  void task.finally(()=>{if(this.#connecting===task)this.#connecting=null;}).catch(()=>{});return task;
 }
 async #connect(password,generation){
  const scope=this.#scope();let secret,pendingCap;
  try{
   const {identity,access}=scope;if(this.#cap?.access===access&&this.#cap.expires>this.#now()+60000)return;
   await this.#session.withSecret(password,async(payload,auth)=>{
    auth.checkpoint();scope.check();password='';secret=hex(random(32));const secretHash=hex(await digest(utf8(secret)));scope.check();
    const response=await this.#post('challenge',{publicKey:identity.publicKey,walletName:identity.name,walletAddress:sdk(identity.binding.address),secretHash},scope);
    const proof=await this.#chain.call({op:'archiveProof',wallet:identity.binding.address,publicKey:identity.publicKey,walletName:identity.name,secretHash,response,now:this.#now()},{signal:scope.signal});scope.check();auth.checkpoint();
    if(!Number.isSafeInteger(proof.timestamp)||proof.timestamp<=0)throw new Error('ARCHIVE_PROOF');
    const signature=await signBytes(payload.phrase,utf8(proof.message),identity.publicKey);scope.check();auth.checkpoint();
    const confirmed=await this.#post('confirm',{challengeId:proof.challengeId,signature},scope);
    if(confirmed.wallet!==sdk(identity.binding.address)||!Number.isSafeInteger(confirmed.expiresAt)||confirmed.expiresAt<=proof.timestamp||confirmed.expiresAt>proof.timestamp+91*86400000)throw new Error('ARCHIVE_PROOF');
    scope.check();auth.checkpoint();if(generation!==this.#generation)throw new Error('ARCHIVE_WALLET');
    pendingCap={secret,wallet:identity.binding.address,access,expires:this.#now()+(confirmed.expiresAt-proof.timestamp)};
   },{signal:scope.signal});scope.check();if(generation!==this.#generation)throw new Error('ARCHIVE_WALLET');this.#cap=pendingCap;
  }finally{password='';secret='';scope.close();}
 }
 async #authorized(signal,action,timeout=25000){
  const scope=this.#scope(signal,timeout);let cap;
  try{
   if(this.#connecting){let abort;try{await Promise.race([this.#connecting,new Promise((_,reject)=>{abort=()=>reject(new DOMException('Aborted','AbortError'));scope.signal.addEventListener('abort',abort,{once:true});})]);}catch{scope.check();}finally{if(abort)scope.signal.removeEventListener('abort',abort);}}
   scope.check();cap=this.#cap;const {identity,access}=scope;
   if(!cap||cap.access!==access||cap.wallet!==identity.binding.address||cap.expires<=this.#now())throw new Error('ARCHIVE_AUTH_REQUIRED');
   const result=await action(scope,cap);scope.check();if(this.#cap!==cap)throw new Error('ARCHIVE_WALLET');return result;
  }catch(error){if(error.message==='ARCHIVE_AUTH_REQUIRED'&&this.#cap===cap)this.#cap=null;throw error;}
  finally{scope.close();}
 }
 // Поток сигналов своего кошелька (13.11.2026). Ключ — в заголовке, не в адресе.
 // Держится до 10 минут, потом WalletSignals переподключается.
 async walletStream({signal,onEvent}){
  return this.#authorized(signal,async(scope,cap)=>{
   const res=await this.#fetch.call(globalThis,ROOT+'wallet-stream',{method:'GET',credentials:'omit',redirect:'error',cache:'no-store',signal:scope.signal,headers:{Authorization:'Bearer '+cap.secret,Accept:'text/event-stream'}});scope.check();
   if(!res.ok||!res.body)throw Error(res.status===401?'ARCHIVE_AUTH_REQUIRED':res.status===429?'ARCHIVE_STREAM_LIMIT':'ARCHIVE_UNAVAILABLE');
   const reader=res.body.getReader(),decoder=new TextDecoder();let buffer='';
   try{for(;;){const {value,done}=await reader.read();if(done)return;scope.check();buffer+=decoder.decode(value,{stream:true});if(buffer.length>65536)throw Error('ARCHIVE_STREAM');
    let end;while((end=buffer.indexOf('\n\n'))>=0){const block=buffer.slice(0,end);buffer=buffer.slice(end+2);
     for(const line of block.split('\n'))if(line.startsWith('data: ')){try{const v=JSON.parse(line.slice(6));if(v?.version===1&&['ready','history','notifications'].includes(v.kind))onEvent(v.kind);}catch{}}}}}
   finally{try{reader.cancel();}catch{}}
  },600000);
 }
 async marketRead(action,args={}, {signal,ifVersion}={}){
  if(!['catalog','event','counts','stake','marker','creator','names','configs','settlement','claim','ban','profile','secondary','creation'].includes(action))throw Error('ARCHIVE_QUERY');
  return this.#authorized(signal,async(scope,cap)=>{
   const request=deadline(scope.signal,100000);try{
    const res=await this.#fetch.call(globalThis,EVENTS_API_ROOT+'/private',{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:request.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+cap.secret},body:JSON.stringify({action,ifVersion,eventId:args.eventId,outcome:args.outcome,address:args.address,addresses:args.addresses,keys:args.keys,view:args.view,before:args.before,limit:args.limit,offset:args.offset,indexRevision:args.indexRevision,sold:args.sold,historyTotal:args.historyTotal,tokens:args.tokens,privateMode:args.privateMode,wantsFee:args.wantsFee})});scope.check();
    if(res.status===409){const conflict=await res.json();scope.check();if(['SECONDARY_INDEX_CHANGED','POSITION_HISTORY_CHANGED'].includes(conflict?.error))throw Error(conflict.error);throw Error('ARCHIVE_PROOF');}
    if(!res.ok)throw Error(res.status===401?'ARCHIVE_AUTH_REQUIRED':res.status===404?'MARKET_PRIVATE':res.status===400?'EVENTS_RESPONSE':'EVENTS_UNAVAILABLE');
    const value=await res.json();scope.check();if(value?.version!==1||value.wallet!==canonicalAddress(scope.identity.binding.address,CONFIG.dapp)||! /^[a-f0-9]{64}$/.test(value.revision))throw Error('ARCHIVE_PROOF');return value;
   }finally{request.close();}
  },110000);
 }
 // Лайки событий и избранные создатели (media-server/community-api.js). Ответ — только для своего кошелька.
 async community(action,args={},{signal}={}){
  if(!['state','like','favorite','unfavorite'].includes(action))throw Error('ARCHIVE_QUERY');
  return this.#authorized(signal,async(scope,cap)=>{
   const request=deadline(scope.signal,20000);try{
    const res=await this.#fetch.call(globalThis,EVENTS_API_ROOT+'/community',{method:'POST',credentials:'omit',redirect:'error',cache:'no-store',signal:request.signal,headers:{'Content-Type':'application/json',Authorization:'Bearer '+cap.secret},body:JSON.stringify({action,eventId:args.eventId,creator:args.creator})});
    const value=await res.json().catch(()=>null);scope.check();
    if(!res.ok)throw Error(res.status===401?'ARCHIVE_AUTH_REQUIRED':/^COMMUNITY_[A-Z_]+$/.test(value?.error||'')?value.error:'COMMUNITY_UNAVAILABLE');
    if(value?.version!==1||value.wallet!==canonicalAddress(scope.identity.binding.address,CONFIG.dapp)||!value.likes||typeof value.likes!=='object'||!Array.isArray(value.liked)||!Array.isArray(value.favorites))throw Error('ARCHIVE_PROOF');
    return value;
   }finally{request.close();}
  });
 }
 async accountHistory(account,before=null,options={}){const canonical=CONFIG.dapp+'::'+canonicalAddress(account,CONFIG.dapp).slice(2);return this.#authorized(options.signal,async(scope,cap)=>{const out=await this.#post('account-history',{account:canonical,before},scope,cap.secret);scope.check();if(out?.version!==1||out.wallet!==sdk(scope.identity.binding.address)||out.account!==canonical||!Array.isArray(out.records)||out.records.length>20||out.before!==null&&typeof out.before!=='string')throw Error('ARCHIVE_PROOF');return out;});}
 async agent(action,args={},options={}){if(!['create','list','revoke','delete','log','next','check','complete'].includes(action))throw Error('ARCHIVE_ACTION');return this.#authorized(options.signal,(scope,cap)=>this.#post('agent-'+action,args,scope,cap.secret));}
 async adminNotification(action,args={},options={}){
  if(!['challenge','confirm','status','revoke','settings'].includes(action))throw Error('ARCHIVE_ACTION');return this.#authorized(options.signal,(scope,cap)=>this.#post('admin-notification-'+action,args,scope,cap.secret));
 }
 async history({category='secondary',before=null,signal,fastRead=false}={}){
  if(!['secondary','exchange','market'].includes(category))throw new Error('ARCHIVE_QUERY');
  if(before!==null&&(typeof before!=='string'||!before||before.length>(category==='secondary'?504:1024)||/\p{Cc}/u.test(before)))throw new Error('ARCHIVE_QUERY');
  return this.#authorized(signal,async(scope,cap)=>{
   const out=await this.#post('history',{category,before,limit:20},scope,cap.secret,category==='market'||fastRead?1:undefined);scope.check();
   if(out?.version!==1||out.wallet!==sdk(scope.identity.binding.address)||!Array.isArray(out.records)||out.records.length>20||out.before!==null&&(typeof out.before!=='string'||!out.before||out.before.length>(category==='secondary'?504:1024)||/\p{Cc}/u.test(out.before)||out.before===before))throw new Error('ARCHIVE_PROOF');
   return out;
  });
 }
 async notification(action,args={}, {signal}={}){
  if(!['feed','history','put','state','push-config','push-subscribe'].includes(action))throw Error('ARCHIVE_QUERY');
  return this.#authorized(signal,async(scope,cap)=>{const result=await this.#post('notification-'+action,args,scope,cap.secret);scope.check();return result;});
 }
 async exchangePut({entries,signal}={}){
  if(!Array.isArray(entries)||entries.length>100)throw new Error('ARCHIVE_QUERY');
  const records=entries.map(validateExchangeEntry);
  return this.#authorized(signal,async(scope,cap)=>{
   if(records.some(e=>e.wallet!==scope.identity.binding.address||e.signer!==scope.identity.publicKey))throw new Error('ARCHIVE_WALLET');
   const minimal=records.map(e=>({message_id:e.message_id,created_at:e.created_at,outcome:e.outcome,quote:{wallet:e.wallet,from_token:e.quote.from_token,to_token:e.quote.to_token,amount_in_nano:e.quote.amount_in_nano,amount_out_nano:e.quote.amount_out_nano},receipt_id:e.receipt_id,received_nano:e.received_nano}));
   const out=await this.#post('exchange-put',{entries:minimal},scope,cap.secret);scope.check();if(out?.ok!==true)throw new Error('ARCHIVE_PROOF');
   return {ok:true};
  });
 }
}
