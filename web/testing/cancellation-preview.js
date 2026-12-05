import {openMarketSettlement} from '../src/market-settlement-ui.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
import {cancellationQuote} from '../src/core/event-cancellation.js';
import fixtures from '../tests/fixtures/event-cancellation.json';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
let record=null,sends=0,checks=0;
const mode=()=>Number(document.querySelector('#demo-mode').value),count=()=>{document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;};
function snapshot(){
 const now=Math.floor(Date.now()/1000),invitation=mode()===4;
 const e={creator:A,opponent:B,isPrivate:invitation,isPublished:false,inviteAccepted:false,status:invitation?'2':'1',outcomeCount:'2',deadline:String(now+300),resolveBy:String(now+600),coolingEnd:'0',disputeExpiresAt:'0',winner:'255',totalPool:invitation?'1000001':'0',payWinnersEnabled:true};
 return {async get(name,input={}){
  if(name==='events')return {events:{'73':e}};
  if(name==='getEventToken')return {value0:'3'};
  if(name==='getEventText')return {title:invitation?'Synthetic invitation / Тестовое приглашение':'Synthetic empty event / Пустое событие',conditions:'Synthetic rules',sources:'https://example.com/result'};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':'No'};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:invitation?'1':'0',paidPositions:'0',completed:!invitation};
  if(name==='getConfig')return {value0:'8'};
  if(name==='getEventTimingV2')return {bettingDeadline:e.deadline};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
}
const service={
 async settlement(eventId,{signal}){return readMarketSettlement(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal});},
 async prepare(eventId,{action,signal}){return {...await cancellationQuote(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal}),action,signer:fixtures['3/cancel-own'].entry.signer,reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120};},
 async submit(review,password,{onAuthorized,onReserved}){
  if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();sends++;
  record={version:1,kind:'event_cancellation',entry:structuredClone(fixtures[review.expectedMode+'/cancel-own'].entry)};onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};
 },
 async recheck(){checks++;record.entry.outcome=document.querySelector('#demo-result').value;record.entry.execution=true;record.entry.call_id='b'.repeat(64);record.entry.cancellation.refund_mode=record.entry.outcome==='cancelled'?record.entry.cancellation.expected_mode:null;count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};},
};
document.querySelector('#demo-open').onclick=()=>openMarketSettlement({service,actions:service,session,eventId:'73',language:document.querySelector('#demo-language').value});
