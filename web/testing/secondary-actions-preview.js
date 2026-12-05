import {openMarketAction} from '../src/market-action-ui.js';
import fixtures from '../tests/fixtures/secondary-actions.json';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),PM='0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8',access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal},routes={'listing-create':10,'listing-edit':11,'listing-cancel':12,purchase:13};
let record=null,sends=0,checks=0;
const count=()=>document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;
const service={
 async prepare(eventId,{action,selection,signal}){signal.throwIfAborted();return {wallet:A,signer:fixtures['13-success'].entry.signer,action,eventId,betId:selection.betId,title:'',tokenId:3,salePercent:action==='listing-cancel'?0:2,feeRecipient:['listing-create','purchase'].includes(action)?PM:'',seller:action==='purchase'?B:A,currentPriceNano:action==='listing-create'?'0':'100',feeNano:action==='listing-create'?'2':'0',priceNano:action==='purchase'?'100':action==='listing-cancel'?'0':selection.priceNano,amountNano:action==='purchase'?'100':action==='listing-create'?'2':'0',reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120};},
 async submit(review,password,{onAuthorized,onReserved}){if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();record={version:1,kind:'secondary_trade',entry:structuredClone(fixtures[routes[review.action]+'-success'].entry)};record.entry.secondary.price_nano=review.priceNano;sends++;onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};},
 async recheck(){checks++;const outcome=document.querySelector('#demo-outcome').value;record.entry.execution=true;record.entry.call_id='b'.repeat(64);record.entry.outcome=outcome==='success'?(record.entry.secondary.action==='purchase'?'bought':'changed'):outcome;count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};}
};
document.querySelector('#demo-open').onclick=()=>openMarketAction({service,session,eventId:'73',positionId:'101',action:document.querySelector('#demo-action').value,language:document.querySelector('#demo-language').value});
