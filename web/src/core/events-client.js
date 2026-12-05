import {readProfile} from './profile-read.js';
import {mapBlockchainEvent} from '../generated/app/utils/market-data.js';
import {CONFIG} from '../config.js';
export const EVENTS_API_ROOT=import.meta.env?.DEV?'/api/market/read/v1':CONFIG.api+'/api/market/read/v1';
import {deadline} from './read-network.js';
const localize=value=>({...value,catalog:{...value.catalog,events:value.catalog.events.map(event=>event.model?._raw?{...event,model:{...mapBlockchainEvent(event.model._raw),creator:event.model.creator}}:event)}});
export class EventsClient{
 #fetch;#archive;#source=null;#listeners=new Set();#public=null;#etag=null;#pending=null;#revision=null;#fresh=null;#streamFailed=false;#closed=false;#generation=0;#storage;#visibilityOff;#retryTimer;#lastValues=new Map();#reads=new Map();#checkTimer=null;#checking=null;#burst=[];#accounts=new Map();
 constructor({fetchImpl=fetch,archive=null,source=url=>new EventSource(url),storage}={}){EventsClient.#live.add(this);this.#fetch=fetchImpl.bind(globalThis);this.#archive=archive;this.makeSource=source;try{this.#storage=storage===undefined?globalThis.localStorage:storage;const text=this.#storage?.getItem('4all.events.public.v1');if(text&&text.length<2*1024*1024){const saved=JSON.parse(text);if(saved.market===CONFIG.market&&saved.api===CONFIG.api&&saved.data?.version===1&&/^[a-f0-9]{64}$/.test(saved.data.revision)&&Array.isArray(saved.data.catalog?.events)&&saved.data.catalog.events.every(e=>!e.isPrivate||e.isPublished)){this.#public={...localize(saved.data),fresh:false};this.#etag='"'+saved.data.revision+'"';}}}catch{}}
 #retry(error){if(!this.#listeners.size||this.#retryTimer||!['EVENTS_UNAVAILABLE','EVENTS_NETWORK','ARCHIVE_NETWORK','TimeoutError','TypeError'].includes(error?.message)&&!['TimeoutError','TypeError'].includes(error?.name))return;this.#retryTimer=setTimeout(()=>{this.#retryTimer=null;if(this.#closed||typeof document!=='undefined'&&document.hidden)return;for(const fn of this.#listeners)fn({retry:true});},3000);}
 get cachedPublic(){return this.#public;}
 async publicRead({signal}={}){
  if(this.#pending)return this.#pending;this.#closed=false;
  // До 3 попыток при сбое связи или временной недоступности сервера.
  const generation=this.#generation,task=(async()=>{for(let attempt=0;;attempt++){try{return await this.#publicOnce(signal,generation);}catch(error){const transient=['EVENTS_UNAVAILABLE','EVENTS_NETWORK'].includes(error?.message)||['TimeoutError','TypeError'].includes(error?.name);if(!transient||attempt>=2||signal?.aborted||this.#closed||generation!==this.#generation)throw error;await new Promise(ok=>setTimeout(ok,800*(attempt+1)));}}})();this.#pending=task;try{return await task;}catch(error){this.#retry(error);throw error;}finally{if(this.#pending===task)this.#pending=null;}
 }
 async #publicOnce(signal,generation){{const request=deadline(signal,100000);try{
   const res=await this.#fetch(EVENTS_API_ROOT+'/events',{signal:request.signal,credentials:'omit',redirect:'error',cache:'no-store',headers:this.#etag?{'If-None-Match':this.#etag}:{}});
   if(this.#closed||generation!==this.#generation||signal?.aborted)throw Error('EVENTS_CLOSED');
   if(res.status===304&&this.#public){this.#public={...this.#public,fresh:res.headers.get('X-Events-Fresh')==='true',checkedAt:Number(res.headers.get('X-Events-Checked')||0)};return this.#public;}if(!res.ok)throw Error('EVENTS_UNAVAILABLE');const value=await res.json();
   if(value?.version!==1||! /^[a-f0-9]{64}$/.test(value.revision)||!Array.isArray(value.catalog?.events)||!value.counts)throw Error('EVENTS_RESPONSE');
   if(this.#closed||generation!==this.#generation||signal?.aborted)throw Error('EVENTS_CLOSED');this.#public={...localize(value),fresh:res.headers.get('X-Events-Fresh')!=='false',checkedAt:Number(res.headers.get('X-Events-Checked')||0)};this.#etag='"'+value.revision+'"';try{const text=JSON.stringify({market:CONFIG.market,api:CONFIG.api,data:value});if(text.length<2*1024*1024)this.#storage?.setItem('4all.events.public.v1',text);}catch{}return this.#public;
  }finally{request.close();}}
 }
 get revision(){return this.#revision;}
 async read(action,args={},options={}){if(!this.#archive)throw Error('EVENTS_WALLET');this.#closed=false;const generation=this.#generation;const key=JSON.stringify([this.#revision,action,args]);if(!this.#reads.has(key)){if(this.#reads.size>=256)this.#reads.delete(this.#reads.keys().next().value);const identity=JSON.stringify([action,args]),previous=this.#lastValues.get(identity),task=(['profile','secondary','creation'].includes(action)?readProfile(signal=>this.#archive.marketRead(action,args,{...options,signal,ifVersion:previous?.valueVersion}),options):this.#archive.marketRead(action,args,{...options,ifVersion:previous?.valueVersion})).then(value=>{if(this.#closed||generation!==this.#generation||options.signal?.aborted)throw Error('EVENTS_CLOSED');if(value?.notModified){if(!previous||value.valueVersion!==previous.valueVersion)throw Error('EVENTS_RESPONSE');value={...value,value:previous.value};}if(value?.valueVersion){if(this.#lastValues.size>=256)this.#lastValues.delete(this.#lastValues.keys().next().value);this.#lastValues.set(identity,value);}return value;});this.#reads.set(key,task);void task.catch(error=>{this.#reads.delete(key);if(action==='secondary'&&['SECONDARY_INDEX_CHANGED','POSITION_HISTORY_CHANGED'].includes(error.message))for(const saved of this.#reads.keys())if(JSON.parse(saved)[1]==='secondary')this.#reads.delete(saved);this.#retry(error);});}return this.#reads.get(key);}
 #syncSource(){
  this.#syncCheck();if(typeof document!=='undefined'&&document.hidden){this.#source?.close();this.#source=null;return;}
  if(!this.#source){this.#source=this.makeSource(EVENTS_API_ROOT+'/stream');this.#source.onmessage=event=>{try{const state=JSON.parse(event.data);if(state.version!==1||state.revision!==null&&!/^[a-f0-9]{64}$/.test(state.revision))return;const changed=state.revision!==this.#revision,restored=state.fresh===true&&this.#fresh===false;this.#fresh=state.fresh;this.#revision=state.revision;if(changed||restored)this.#reads.clear();for(const fn of this.#listeners)fn({...state,changed,restored});}catch{}};this.#source.onopen=()=>{this.#streamFailed=false;this.#reads.clear();for(const fn of this.#listeners)fn({reconnected:true});};this.#source.onerror=()=>{if(this.#streamFailed)return;this.#streamFailed=true;this.#reads.clear();for(const fn of this.#listeners)fn({disconnected:true});};}
 }
 // Единое правило свежести маркета (13.11.2026): основное — сигнал сервера по потоку;
 // запасное — одна короткая проверка раз в 30 с, только у открытой вкладки; после
 // своего действия — серия проверок 1, 3, 6, 12, 20 с, пока маркет не изменится.
 // Копия контракта маркета с нашего сервера (13.11.2026): один запрос к сети на всех, браузер
 // считает показ сам. Отпечаток sha256 проверяется, поэтому подменённую копию не примем.
 // Только для показа: всё, что готовит подпись, читает сеть напрямую.
 async account({signal}={}){
  const want=this.#revision;if(want&&this.#accounts.get(want)?.value)return this.#accounts.get(want).value;
  const key=want||'latest';if(this.#accounts.get(key)?.task)return this.#accounts.get(key).task;
  const task=(async()=>{const request=deadline(signal,60000);try{
   const res=await this.#fetch(EVENTS_API_ROOT+'/account'+(want?'?revision='+want:''),{signal:request.signal,credentials:'omit',redirect:'error',cache:want?'force-cache':'no-store'});
   if(!res.ok)throw Error('EVENTS_UNAVAILABLE');const value=await res.json();
   if(value?.version!==1||!/^[a-f0-9]{64}$/.test(value.revision||'')||typeof value.boc!=='string'||!value.boc||value.boc.length>16*1024*1024)throw Error('EVENTS_RESPONSE');
   const digest=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value.boc)))].map(b=>b.toString(16).padStart(2,'0')).join('');
   if(digest!==value.revision)throw Error('EVENTS_PROOF');
   const out={revision:value.revision,boc:value.boc};this.#accounts.clear();this.#accounts.set(value.revision,{value:out});return out;
  }finally{request.close();}})();
  this.#accounts.set(key,{task});try{return await task;}catch(error){if(this.#accounts.get(key)?.task===task)this.#accounts.delete(key);throw error;}
 }
 // Все открытые клиенты маркета: действие ИИ-агента должно освежить их так же, как своё.
 static #live=new Set();static expectAll(){for(const client of EventsClient.#live)client.expectChange();}
 static CHECK_MS=30000;static BURST_MS=[1000,3000,6000,12000,20000];
 async check({signal}={}){
  if(!this.#archive||this.#closed||typeof document!=='undefined'&&document.hidden)return null;if(this.#checking)return this.#checking;
  const generation=this.#generation;
  this.#checking=(async()=>{try{const out=await this.#archive.marketRead('marker',{}, {signal});if(this.#closed||generation!==this.#generation)return null;
   const revision=out?.revision;if(!/^[a-f0-9]{64}$/.test(revision||''))return null;
   if(revision!==this.#revision){this.#revision=revision;this.#reads.clear();for(const fn of this.#listeners)fn({version:1,revision,changed:true,checked:true});}
   return revision;}catch{return null;}finally{this.#checking=null;}})();
  return this.#checking;
 }
 expectChange(){
  if(this.#closed)return;this.#reads.clear();for(const t of this.#burst)clearTimeout(t);const start=this.#revision;
  this.#burst=EventsClient.BURST_MS.map(ms=>setTimeout(()=>{if(this.#revision!==start){for(const t of this.#burst)clearTimeout(t);this.#burst=[];return;}void this.check();},ms));
 }
 #syncCheck(){
  const want=this.#listeners.size>0&&!this.#closed&&!(typeof document!=='undefined'&&document.hidden);
  if(want&&!this.#checkTimer){this.#checkTimer=setInterval(()=>void this.check(),EventsClient.CHECK_MS);this.#checkTimer.unref?.();}
  else if(!want&&this.#checkTimer){clearInterval(this.#checkTimer);this.#checkTimer=null;}
 }
 subscribe(callback){
  this.#closed=false;this.#listeners.add(callback);
  if(!this.#visibilityOff&&typeof document!=='undefined'){const handler=()=>this.#syncSource();document.addEventListener('visibilitychange',handler);this.#visibilityOff=()=>document.removeEventListener('visibilitychange',handler);}
  this.#syncSource();return()=>{this.#listeners.delete(callback);if(!this.#listeners.size){this.#source?.close();this.#source=null;this.#visibilityOff?.();this.#visibilityOff=null;}this.#syncCheck();};
 }

 close(){EventsClient.#live.delete(this);clearInterval(this.#checkTimer);this.#checkTimer=null;for(const t of this.#burst)clearTimeout(t);this.#burst=[];clearTimeout(this.#retryTimer);this.#retryTimer=null;this.#visibilityOff?.();this.#visibilityOff=null;this.#generation++;this.#pending=null;this.#closed=true;this.#lastValues.clear();this.#reads.clear();this.#source?.close();this.#source=null;this.#listeners.clear();this.#public=null;this.#etag=null;this.#revision=null;this.#fresh=null;}
}
