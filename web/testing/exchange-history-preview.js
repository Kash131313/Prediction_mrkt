import {openExchangeUI} from '../src/exchange-ui.js';
import {readArchivedExchanges,localExchangeRows} from '../src/core/exchange-history.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const fixtures=await(await fetch('/tests/fixtures/exchange.json')).json(),A='0:'+'a'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
let reads=0,pages=0;const counter=()=>document.querySelector('#demo-count').textContent=`Чтений: ${reads}; страниц: ${pages}; отправок: 0`;
const pending=structuredClone(fixtures['USDC-NACKL-false'].entry),refunded=structuredClone(fixtures['SHELL-USDC-true'].entry);
const now=Math.floor(Date.now()/1000);for(const [i,e]of [pending,refunded].entries()){e.created_at=now-60-i*3600;e.expires_at=e.created_at+30;e.quote.expires_at=e.created_at+120;}
refunded.outcome='refunded';refunded.execution=true;refunded.receipt_id='e'.repeat(64);refunded.received_nano=refunded.quote.amount_in_nano;
const note=e=>({id:e.message_id,created:e.created_at,category:'exchange',kind:'DeviceExchange',source:'device',transaction_id:null,payload:e,metadata:{}}),records=[pending,refunded].map(entry=>({version:1,kind:'exchange',entry}));
const service={state:async()=>({records,blocked:true}),savedHistory:async({signal,language})=>{
 reads++;counter();const mode=document.querySelector('#demo-mode').value;
 try{if(mode==='later-error'&&reads>1)throw new Error('SYNTHETIC_FAILURE');
 const result=await readArchivedExchanges({wallet:A,entries:[pending,refunded],language,signal,archive:{history:async({before})=>{pages++;counter();if(mode==='partial-error'&&before)throw new Error('SYNTHETIC_FAILURE');return {version:1,wallet:A,records:before?[note(refunded)]:[{id:'f'.repeat(64),created:pending.created_at+5,category:'exchange',kind:'ExchangePerformed',source:'chain',transaction_id:'d'.repeat(64),payload:{user:A,recipient:A,fromToken:'3',toToken:'1',amountIn:pending.quote.amount_in_nano,amountOut:pending.quote.amount_out_nano},metadata:{operation_id:pending.message_id}},note(pending)],before:before?null:'opaque'};}}});return {...result,records,blocked:true};
 }catch(error){error.localRows=localExchangeRows([pending,refunded],A,language);error.localRecords=records;throw error;}
},recheck:async id=>records.find(r=>r.entry.message_id===id),submit:async()=>{throw new Error('NO_SEND');}};
document.querySelector('#demo-open').onclick=()=>{reads=0;pages=0;counter();openExchangeUI({service,session,language:document.querySelector('#demo-language').value});};
