import {openSecondaryHistory} from '../src/secondary-history-ui.js';
import {readSecondaryHistory} from '../src/core/secondary-history.js';
import {CONFIG} from '../src/config.js';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
await init();
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal},chain={call:async r=>JSON.parse(execute(JSON.stringify(r)))};
let reads=0,pages=0;
const count=()=>document.querySelector('#demo-count').textContent=`Загрузок: ${reads}; страниц: ${pages}`;
function row(id,seller,buyer,created,price){return {id:id.repeat(64),transaction_id:'f'.repeat(64),category:'secondary',kind:'ListingBought',created,payload:{eventId:'73',betId:'101',seller,buyer,price},metadata:{bet_token:3,event_title:'Тестовое событие / Synthetic event',outcome_label:'Да / Yes',amount_nano:'2500000'}};}
const service={async trades({signal}){
 reads++;count();const mode=document.querySelector('#demo-mode').value;if(mode==='later-error'&&reads>1)throw new Error('SYNTHETIC_FAILURE');
 const now=Math.floor(Date.now()/1000);return readSecondaryHistory({wallet:A,chain,signal,archive:{history:async({before})=>{pages++;count();return {version:1,wallet:CONFIG.dapp+'::'+A.slice(2),records:mode==='empty'?[]:[before?row('2',A,B,now-120,'1500000'):row('1',B,A,now-60,'1250000')],before:mode==='empty'||before?null:'opaque'};}}});
}};
document.querySelector('#demo-open').onclick=()=>{reads=0;pages=0;openSecondaryHistory({service,session,language:document.querySelector('#demo-language').value,onOpenEvent:id=>{document.querySelector('#demo-count').textContent+='; событие #'+id;}});};
