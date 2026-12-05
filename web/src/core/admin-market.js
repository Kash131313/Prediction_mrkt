import {ADMIN_SOURCES} from './admin-actions.js';
import {ADMIN_NOTIFICATION_SOURCE} from '../generated/admin-notification-source.js';
import {AdminActions} from './admin-actions.js';
import {ed25519} from '@noble/curves/ed25519.js';
import {hex,unhex} from './bytes.js';
import {CONFIG} from '../config.js';
import {fetchAccount,deadline} from './read-network.js';
import {ADMIN_CONFIG_GROUPS} from '../generated/admin-definitions.js';
import {validateAdminConfigResponse,encodeAdminConfigValue} from '../generated/admin-settings.js';
import {validateConfigQuote} from '../generated/admin-config-view.js';
import {validateAdminStats} from '../generated/admin-read.js';
export const ADMIN_ITEMS=Object.freeze(ADMIN_CONFIG_GROUPS.flatMap(g=>g.items));
// Read/review access only. The input key is reduced locally to a public key,
// cleared before network IO and never persisted or sent to the WASM worker.
export class AdminMarket{
 #archive;#session;#chain;#fetch;#now;#owner=null;#access=null;#generation=0;#actions;
 constructor({session,chain,archive=null,account=fetchAccount,now=Date.now,...options}){this.#actions=new AdminActions({session,chain,account,now,...options,owner:()=>this.unlocked?this.#owner:null});this.#archive=archive;this.#session=session;this.#chain=chain;this.#fetch=account;this.#now=now;}
 clear(){this.#actions?.clear();this.#generation++;this.#owner=null;this.#access=null;}
 get verifiedOwner(){return this.unlocked?this.#owner:null;}
 get unlocked(){return !!this.#owner&&this.#access===this.#session.actionSignal&&!this.#access.aborted;}
 #scope(parent){const identity=this.#session.identity,access=this.#session.actionSignal;if(!identity?.binding||access.aborted)throw new Error('SESSION_CHANGED');
  const controller=new AbortController(),abort=()=>controller.abort();access.addEventListener('abort',abort,{once:true});parent?.addEventListener('abort',abort,{once:true});if(parent?.aborted)abort();const d=deadline(controller.signal,90000),generation=this.#generation;
  return {signal:d.signal,identity,access,check:()=>{d.signal.throwIfAborted();if(generation!==this.#generation||access!==this.#session.actionSignal||JSON.stringify(identity)!==JSON.stringify(this.#session.identity))throw new Error('SESSION_CHANGED');},close:()=>{d.close();access.removeEventListener('abort',abort);parent?.removeEventListener('abort',abort);}};
 }
 async #context(publicKey,s){s.check();const account=await this.#fetch(CONFIG.market,{signal:s.signal});s.check();const info=await this.#chain.call({op:'adminOwner',account},{signal:s.signal});s.check();if(info?.owner!==publicKey){this.clear();throw new Error('ADMIN_OWNER');}return account;}
 async unlock(key,{signal}={}){
  this.clear();const s=this.#scope(signal);let bytes,publicKey;
  try{if(typeof key!=='string'||!/^[0-9a-f]{64}$/i.test(key))throw new Error('ADMIN_KEY');bytes=unhex(key,32);publicKey=hex(ed25519.getPublicKey(bytes));bytes.fill(0);key='';await this.#context(publicKey,s);s.check();this.#owner=publicKey;this.#access=s.access;return {verified:true};}
  finally{key='';bytes?.fill(0);s.close();}
 }
 async overview({signal}={}){
  if(!this.unlocked)throw new Error('ADMIN_LOCKED');const s=this.#scope(signal),owner=this.#owner;
  try{const account=await this.#context(owner,s);const out=await this.#chain.call({op:'adminOverview',account,publicKey:owner,now:Math.floor(this.#now()/1000)},{signal:s.signal,timeout:85000});s.check();
   if(out?.owner!==owner)throw new Error('ADMIN_READ');const values=validateAdminConfigResponse(out.configs,ADMIN_ITEMS);if(values.size!==ADMIN_ITEMS.length)throw new Error('ADMIN_READ');
   return {owner,configs:ADMIN_ITEMS.map(i=>({key:i.key,value:values.get(i.key)})),stats:validateAdminStats(out.stats),checkedAt:this.#now()};
  }finally{s.close();}
 }
 async notificationSnapshot({signal,disputes=true,reserve=true}={}){
  if(!this.unlocked)throw Error('ADMIN_LOCKED');const s=this.#scope(signal),owner=this.#owner;
  try{const account=await this.#context(owner,s);s.check();const now=Math.floor(this.#now()/1000);let ids=null,reserveNano=null;
   if(disputes){ids=[];let total;for(let page=0;;page++){
    if(page>=2500)throw Error('ADMIN_SCAN_LIMIT');const out=await this.#chain.call({op:'adminNotificationPage',account,publicKey:owner,page,now},{signal:s.signal,timeout:85000});s.check();
    if(out?.owner!==owner||out.page!==page||typeof out.hasMore!=='boolean'||!Array.isArray(out.ids)||out.ids.length>20||typeof out.total!=='string'||!/^(0|[1-9][0-9]*)$/.test(out.total)||out.ids.some(id=>typeof id!=='string'||!/^[1-9][0-9]*$/.test(id)||BigInt(id)>BigInt(out.total))||total!==undefined&&total!==out.total)throw Error('ADMIN_READ');
    total=out.total;ids.push(...out.ids);if(!out.hasMore)break;
   }if(new Set(ids).size!==ids.length)throw Error('ADMIN_READ');}
   if(reserve){const reserveAccount=await this.#fetch(ADMIN_NOTIFICATION_SOURCE.reserveAddress,{signal:s.signal});s.check();const out=await this.#chain.call({op:'adminNotificationReserve',account,reserveAccount,publicKey:owner,now},{signal:s.signal,timeout:85000});s.check();
    if(out?.owner!==owner||typeof out.reserveNano!=='string'||!/^(0|[1-9][0-9]{0,38})$/.test(out.reserveNano))throw Error('ADMIN_READ');reserveNano=out.reserveNano;
   }
   return {owner,ids,reserveNano};
  }finally{s.close();}
 }
 async data(kind,{page=0,signal}={}){if(!this.unlocked)throw Error('ADMIN_LOCKED');const s=this.#scope(signal),owner=this.#owner;try{const account=await this.#context(owner,s);s.check();const now=Math.floor(this.#now()/1000);if(kind==='wallets'||kind==='events'){const out=await this.#chain.call({op:kind==='wallets'?'adminWalletDirectory':'adminEventPage',account,publicKey:owner,page,now},{signal:s.signal,timeout:85000});s.check();if(out.owner!==owner)throw Error('ADMIN_OWNER');return out;}if(kind==='balances'){const rows=[];for(const [name,address]of Object.entries({...ADMIN_SOURCES,dappConfig:ADMIN_NOTIFICATION_SOURCE.reserveAddress})){const a=address===ADMIN_SOURCES.pm?account:await this.#fetch(address,{signal:s.signal});s.check();const balances=await this.#chain.call({op:'accountBalances',account:a,address},{signal:s.signal});s.check();if(balances.address!==address)throw Error('ADMIN_READ');rows.push({name,address,balances});}return {owner,rows};}throw Error('ADMIN_READ');}finally{s.close();}}
 async accountHistory(account,before=null,{signal}={}){if(!this.#archive||!Object.values({...ADMIN_SOURCES,dappConfig:ADMIN_NOTIFICATION_SOURCE.reserveAddress}).includes(account))throw Error('ADMIN_READ');if(!this.unlocked)throw Error('ADMIN_LOCKED');const s=this.#scope(signal);try{await this.#context(this.#owner,s);const out=await this.#archive.accountHistory(account,before,{signal:s.signal});s.check();const transactions=await this.#chain.call({op:'walletHistoryArchive',wallet:account,proofs:out.records},{signal:s.signal});s.check();return {...out,transactions};}finally{s.close();}}
 actionQuote(kind,request,options){return this.#actions.quote(kind,request,options);}
 execute(selection,key,options){return this.#actions.execute(key,selection,options);}
 operations(options){return this.#actions.state(options);}
 recheckOperations(options){return this.#actions.recheck(options);}
 async quote(key,value,{signal}={}){
  if(!this.unlocked)throw new Error('ADMIN_LOCKED');const item=ADMIN_ITEMS.find(i=>i.key===key),raw=encodeAdminConfigValue(item,value),s=this.#scope(signal),owner=this.#owner;
  try{const account=await this.#context(owner,s);const out=await this.#chain.call({op:'adminConfigQuote',account,publicKey:owner,key,value:raw,now:Math.floor(this.#now()/1000)},{signal:s.signal,timeout:85000});s.check();validateConfigQuote(out,key,raw,ADMIN_ITEMS);if(out.owner_pubkey!==owner)throw new Error('ADMIN_OWNER');return out;}
  finally{s.close();}
 }
}
