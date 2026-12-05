import {Worker} from 'node:worker_threads';
import {createHash} from 'node:crypto';
import {CONFIG} from '../src/config.js';
import {fetchEventsAccount} from '../src/core/events-network.js';
const hash=v=>createHash('sha256').update(typeof v==='string'?v:JSON.stringify(v)).digest('hex');
export function workerReader(){
 let worker,id=0,generation=0;const pending=new Map();
 const stop=error=>{generation++;worker?.terminate();worker=null;for(const p of pending.values()){clearTimeout(p.timer);p.reject(error);}pending.clear();};
 return {get generation(){return generation;},call(request){if(!worker){generation++;worker=new Worker(new URL('./market-events-worker.mjs',import.meta.url));worker.on('message',v=>{const p=pending.get(v.id);if(!p)return;pending.delete(v.id);clearTimeout(p.timer);v.error?p.reject(Error(v.error)):p.resolve(v.result);});const instance=worker;worker.on('error',()=>{if(worker===instance)stop(Error('EVENTS_WORKER'));});worker.on('exit',code=>{if(worker===instance&&code!==0)stop(Error('EVENTS_WORKER'));});}
  return new Promise((resolve,reject)=>{const key=++id,timer=setTimeout(()=>stop(Error('EVENTS_TIMEOUT')),90000);pending.set(key,{resolve,reject,timer});worker.postMessage({id:key,request});});},close(){stop(Error('EVENTS_CLOSED'));}};
}
export function createMarketEventsModel({readAccount=()=>fetchEventsAccount(CONFIG.market),readMarker,reader=workerReader(),now=Date.now,intervalMs=3000,checkMs=3000,reconcileMs=60000,maxWallets=256}={}){
 let state=null,pending=null,lastMarker=null,lastSnapshot=0,lastChecked=0,failure=false,timer=null,closed=false;
 const listeners=new Set(),walletCache=new Map();
 const status=()=>({version:1,revision:state?.revision||null,checkedAt:lastChecked,available:!!state,fresh:!!state&&!failure&&now()-lastChecked<15000});
 const notify=()=>{const out=status();for(const send of listeners)try{send(out);}catch{listeners.delete(send);}};
 const current=()=>({...status(),catalog:state?.catalog,counts:state?.counts,publicRevision:state?.publicRevision});
 async function update(force=false){
  if(closed)throw Error('EVENTS_CLOSED');if(pending)return pending;
  pending=(async()=>{try{
   let marker=null;try{marker=readMarker?await readMarker():null;}catch(error){if(state&&now()-lastSnapshot<reconcileMs)throw error;}
   if(!force&&state&&marker===lastMarker&&now()-lastSnapshot<reconcileMs&&(reader.generation||0)===(state.readerGeneration||0)){lastChecked=now();const was=failure;failure=false;if(was)notify();return current();}
   const account=await readAccount(),revision=hash(account);
   if(state&&marker!==null&&lastMarker!==null&&marker!==lastMarker&&revision===state.revision){failure=true;notify();return current();}
   if(!state||revision!==state.revision||(reader.generation||0)!==(state.readerGeneration||0)){const built=await reader.call({op:'prepare',account,now:Math.floor(now()/1000)});if(!built?.catalog||!Array.isArray(built.catalog.events)||!built.counts)throw Error('EVENTS_MODEL');state={...built,revision,publicRevision:hash(built),readerGeneration:reader.generation||0,account};walletCache.clear();}
   lastMarker=marker;lastSnapshot=now();lastChecked=now();failure=false;notify();return current();
  }catch(e){failure=true;notify();throw e;}finally{pending=null;}})();return pending;
 }
 function subscribe(send){if(closed)throw Error('EVENTS_CLOSED');listeners.add(send);send(status());if(!timer){timer=setInterval(()=>{if(listeners.size)void update().catch(()=>{});},intervalMs);timer.unref?.();}if(!state||now()-lastChecked>=15000)void update().catch(()=>{});return()=>{listeners.delete(send);if(!listeners.size){clearInterval(timer);timer=null;}};}
 // Запросы сверяют маркет с сетью не реже раза в checkMs (3 с, было 15 с). Сверка — один
 // короткий запрос маркера на всех пользователей сразу (update() объединяет параллельные).
 // Копия контракта маркета для браузеров (13.11.2026): сервер скачивает его из сети один раз
 // на каждое изменение, браузеры берут копию здесь и сами считают показ («Профиль» и др.).
 // revision = sha256(boc), браузер проверяет это сам. Для подписи копия не используется.
 async function accountRead(){if(!state||now()-lastChecked>=checkMs){try{await update();}catch(error){if(!state)throw error;}}if(pending){try{await pending;}catch{}}return {version:1,revision:state.revision,boc:state.account,checkedAt:lastChecked};}
 async function publicRead(){if(!state||now()-lastChecked>=checkMs){try{await update();}catch(error){if(!state)throw error;}}return current();}
 async function scoped(wallet,action,args={}){
  if(!/^0:[a-f0-9]{64}$/.test(wallet))throw Error('EVENTS_WALLET');
  if(!['catalog','event','counts','stake','marker','creator','names','configs','settlement','claim','ban','profile','secondary','creation'].includes(action))throw Error('EVENTS_ACTION');
  if(action==='profile'&&(!['summary','personal','invitations'].includes(args.view)||args.view==='personal'&&(!Number.isSafeInteger(args.limit)||args.limit<1||args.limit>50||args.before!==null&&(!Number.isSafeInteger(args.before)||args.before<1))))throw Error('EVENTS_PROFILE');
  if(action==='creation'){
   if(!['access','options'].includes(args.view))throw Error('EVENTS_CREATION');
   if(args.view==='options'&&(!Array.isArray(args.tokens)||args.tokens.length<1||args.tokens.length>3||new Set(args.tokens).size!==args.tokens.length||args.tokens.some(t=>![1,2,3].includes(t))||typeof args.privateMode!=='boolean'||typeof args.wantsFee!=='boolean'||args.privateMode&&(args.tokens.length!==1||args.wantsFee)))throw Error('EVENTS_CREATION');
  }
  if(action==='secondary'){
   if(!['listings','positions'].includes(args.view)||args.limit!==20)throw Error('EVENTS_SECONDARY');
   if(args.view==='listings'&&(!Number.isSafeInteger(args.offset)||args.offset<0||args.offset>10000||args.indexRevision!==null&&!/^[a-f0-9]{64}$/.test(args.indexRevision)))throw Error('EVENTS_SECONDARY');
   if(args.view==='positions'&&(typeof args.sold!=='boolean'||args.before!==null&&(!Number.isSafeInteger(args.before)||args.before<1||args.before>4294967295)||args.historyTotal!==null&&(!Number.isSafeInteger(args.historyTotal)||args.historyTotal<0||args.historyTotal>4294967295)))throw Error('EVENTS_SECONDARY');
  }
  if(['event','counts','stake','settlement','claim'].includes(action)&&(!Number.isSafeInteger(args.eventId)||args.eventId<1))throw Error('EVENTS_EVENT');
  if(action==='creator'&&(typeof args.address!=='string'||! /^(?:0:[a-f0-9]{64}|[a-f0-9]{64}::[a-f0-9]{64})$/i.test(args.address)))throw Error('EVENTS_ADDRESS');
  if(action==='names'&&(!Array.isArray(args.addresses)||args.addresses.length>100||args.addresses.some(a=>typeof a!=='string'||! /^(?:0:[a-f0-9]{64}|[a-f0-9]{64}::[a-f0-9]{64})$/i.test(a))))throw Error('EVENTS_ADDRESS');
  if(action==='configs'&&(!Array.isArray(args.keys)||args.keys.length>80||args.keys.some(k=>!Number.isSafeInteger(k)||k<0||k>4294967295)))throw Error('EVENTS_KEYS');
  if(action==='stake'&&![1,2].includes(args.outcome))throw Error('EVENTS_OUTCOME');
  try{if(!state||now()-lastChecked>=checkMs||(reader.generation||0)!==(state.readerGeneration||0))await update();if(pending)await pending;}catch(error){if(!state||(reader.generation||0)!==(state.readerGeneration||0))throw error;}
  const revision=state.revision;if(action==='marker')return {version:1,wallet,revision,value:revision,...status()};
  // Bounded per-wallet memo, discarded on every new snapshot. No caller-supplied identity.
  let cache=walletCache.get(wallet);if(!cache){if(walletCache.size>=maxWallets)walletCache.delete(walletCache.keys().next().value);cache=new Map();walletCache.set(wallet,cache);}
  const key=JSON.stringify([action,args]);
  if(!cache.has(key)){if(cache.size>=256)cache.delete(cache.keys().next().value);const task=reader.call({...args,op:action,wallet});cache.set(key,task);void task.catch(()=>cache.delete(key));}
  const value=await cache.get(key);if(state.revision!==revision)return scoped(wallet,action,args);
  return {version:1,wallet,revision,value,valueVersion:hash(value),...status()};
 }
 return {update,publicRead,accountRead,scoped,subscribe,status,close(){closed=true;clearInterval(timer);listeners.clear();walletCache.clear();reader.close?.();}};
}
