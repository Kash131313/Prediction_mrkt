import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {ed25519} from '@noble/curves/ed25519.js';
import {hex,unhex} from '../src/core/bytes.js';
import {AdminMarket} from '../src/core/admin-market.js';
import {openAdminUI} from '../src/admin-ui.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
await init();
const account=(await(await fetch('/artifacts/public-market-snapshot.json')).json()).account,run=r=>JSON.parse(execute(JSON.stringify(r))),owner=run({op:'adminOwner',account}).owner,publicKey=hex(ed25519.getPublicKey(unhex('01'.repeat(32)))),real=run({op:'adminOverview',account,publicKey:owner,now:1800000000});
let reads=0,quotes=0;const count=()=>document.querySelector('#demo-count').textContent=`Чтений: ${reads}; проверок значений: ${quotes}; отправок: 0`;
document.querySelector('#demo-open').disabled=false;
document.querySelector('#demo-open').onclick=()=>{
 reads=0;quotes=0;count();const access=new AbortController(),session={identity:{binding:{address:'0:'+'a'.repeat(64)}},actionSignal:access.signal};
 const service=new AdminMarket({session,now:()=>1800000000000,account:async()=>account,chain:{call:async r=>{
  if(r.op==='adminOwner')return {owner:publicKey};
  if(r.op==='adminOverview'){reads++;count();if(reads>1&&document.querySelector('#demo-mode').value==='later-error')throw new Error('SYNTHETIC_FAILURE');return {...real,owner:r.publicKey};}
  if(r.op==='adminConfigQuote'){quotes++;count();if(document.querySelector('#demo-mode').value==='delayed')await new Promise(resolve=>setTimeout(resolve,2000));return {...run({...r,publicKey:owner}),owner_pubkey:r.publicKey};}
  throw new Error('NO_SEND');
 }}});
 openAdminUI({service,session,language:document.querySelector('#demo-language').value});
};
