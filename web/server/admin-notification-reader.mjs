import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {CONFIG} from '../src/config.js';
import {ADMIN_NOTIFICATION_SOURCE} from '../src/generated/admin-notification-source.js';
export function adminNotificationReader({account=fetchAccount,now=Date.now}={}){
 let ready;
 return async({ownerOnly=false}={})=>{
  ready||=init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});await ready;
  const signal=AbortSignal.timeout(90000),pm=await account(CONFIG.market,{signal}),run=v=>JSON.parse(execute(JSON.stringify(v))),owner=run({op:'adminOwner',account:pm}).owner;
  if(ownerOnly)return {owner};const base={account:pm,publicKey:owner,now:Math.floor(now()/1000)},ids=[];
  for(let page=0;;page++){signal.throwIfAborted();if(page>=2500)throw Error('ADMIN_SCAN_LIMIT');const out=run({op:'adminNotificationPage',...base,page});ids.push(...out.ids);if(!out.hasMore)break;}
  const reserveAccount=await account(ADMIN_NOTIFICATION_SOURCE.reserveAddress,{signal});signal.throwIfAborted();
  return {owner,ids,reserveNano:run({op:'adminNotificationReserve',...base,reserveAccount}).reserveNano};
 };
}
