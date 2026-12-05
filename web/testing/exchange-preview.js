import {openExchangeUI} from '../src/exchange-ui.js';
import {exchangeAmount,exchangeQuote} from '../src/generated/exchange-native.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
// Artificial fixtures only. This page cannot sign or submit a transaction.
const fixtures=await (await fetch('/tests/fixtures/exchange.json')).json();
const access=new AbortController(),A='0:'+'a'.repeat(64),session={identity:{binding:{address:A}},actionSignal:access.signal};
function preview(intent){
 const q=structuredClone(fixtures[`${intent.from}-${intent.to}-false`].entry.quote),n=exchangeAmount(intent.amount,intent.from);
 q.amount_in_nano=n;q.amount_out_nano=(BigInt(n)*BigInt(q.rate_num)/BigInt(q.rate_den)).toString();q.expires_at=Math.floor(Date.now()/1000)+120;q.vmshell_nano='1000000000';q.vault_value_nano='30000000';q.reserve_vmshell_nano='38400001';q.wallet_amount_nano='1000000000000';q.max_amount_in_nano='1000000000000';
 return {...q,enabled:true,paused:false,reason:n==='0'?'EXCHANGE_EMPTY':null,quote:n==='0'?null:q};
}
const service={preview:async intent=>preview(intent),rates:async()=>Object.entries(fixtures).filter(([k])=>k.endsWith('false')).map(([,f])=>({...f.entry.quote,enabled:true})),prepare:async intent=>{const p=preview(intent);exchangeQuote(p.quote,A,{from:intent.from,to:intent.to,amount:exchangeAmount(intent.amount,intent.from)});return {quote:p.quote};},submit:async()=>{throw new Error('SYNTHETIC_NO_SEND');},state:async()=>({records:[],blocked:false})};
document.querySelector('#demo-open').onclick=()=>openExchangeUI({service,session,language:document.querySelector('#demo-language').value});
