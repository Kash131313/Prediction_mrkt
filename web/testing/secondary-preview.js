import {openSecondaryMarket} from '../src/secondary-market-ui.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64);
let access=new AbortController(),checks=0;
const session={get identity(){return {binding:{address:A}};},get actionSignal(){return access.signal;}};
const service={async offers({signal}){signal.throwIfAborted();const mode=document.querySelector('#demo-result').value;if(mode==='error')throw new Error('SYNTHETIC_READ_ERROR');return {wallet:A,revision:'d'.repeat(64),listings:mode==='empty'?[]:[{bet_id:101,event_id:73,event_title:'Тестовое событие / Synthetic event',event_status_code:1,event_deadline:Math.floor(Date.now()/1000)+3600,seller:B,price_nano:'1250000',active:true,created_at:0,outcome_index:1,outcome_label:'Да / Yes',amount_nano:'2500000',listing_fee_nano:'0',sale_percent:2,event_creator:C,event_opponent:Z,event_is_private:false,bet_token:3}]};},async secondary(request,{signal}){signal.throwIfAborted();checks++;document.querySelector('#demo-count').textContent=`Проверок условий: ${checks}; отправок: 0`;return {...request,wallet:A,tokenId:3,priceNano:'1250000',seller:B,feeRecipient:C,salePercent:2};}};
document.querySelector('#demo-open').onclick=()=>openSecondaryMarket({service,session,language:document.querySelector('#demo-language').value});
document.querySelector('#demo-lock').onclick=()=>{access.abort();access=new AbortController();};
