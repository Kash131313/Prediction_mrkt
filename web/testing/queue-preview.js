import {withReferenceClaim} from './settlement-reference.js';
import {openMarketSettlement} from '../src/market-settlement-ui.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
import {settlementBatchQuote} from '../src/core/settlement-batch.js';
import fixtures from '../tests/fixtures/settlement-batch.json';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),Z='0:'+'0'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
let record=null,sends=0,checks=0;
const route=()=>Number(document.querySelector('#demo-mode').value),count=()=>{document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;};
function snapshot(){
 const now=Math.floor(Date.now()/1000),mode=route(),e={creator:A,opponent:B,isPrivate:false,isPublished:false,inviteAccepted:mode!==4,status:String(mode),outcomeCount:'2',deadline:String(now-100),resolveBy:String(now-10),coolingEnd:String(now-10),disputeExpiresAt:String(now-10),winner:'2',totalPool:'200',privatePool:'0',publicPool:'200',creatorFeePercent:'3',refundMode:'3',refundPublicPool:false,payWinnersEnabled:true,pendingWinner:'255',privateResultProposer:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false};
 return withReferenceClaim({async get(name,input={}){
  if(name==='events')return {events:{'73':e}};
  if(name==='getEventTimingV2')return {bettingDeadline:String(now-10)};
  if(name==='getEventToken')return {value0:'3'};
  if(name==='getEventText')return {title:'Synthetic event / Тестовое событие',conditions:'Synthetic rules',sources:'https://example.com/result'};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':'No'};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:'2',paidPositions:'0',completed:false};
  if(name==='getUserEventBetCount')return {value0:'0'};
  if(name==='eventConfigs')return {eventConfigs:{'73':{platformPercent:'2'}}};
  if(name==='getOutcomePools')return {privatePool:'0',publicPool:'200'};
  if(name==='getConfig')return {value0:'8'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }});
}
const service={
 async settlement(eventId,{signal}){return readMarketSettlement(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal});},
 async prepare(eventId,{action,signal}){if(action!=='settle')throw new Error('SETTLEMENT_UNAVAILABLE');return {...await settlementBatchQuote(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal}),action,signer:fixtures['progress-only'].entry.signer,reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120};},
 async submit(review,password,{onAuthorized,onReserved}){
  if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();sends++;
  record={version:1,kind:'settlement_batch',entry:structuredClone(fixtures['unchanged'].entry)};onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};
 },
 async recheck(){checks++;record.entry.outcome=document.querySelector('#demo-result').value;record.entry.execution=true;record.entry.call_id='b'.repeat(64);record.entry.settlement.next_index=record.entry.outcome==='advanced'?'1':null;count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};},
};
document.querySelector('#demo-open').onclick=()=>openMarketSettlement({service,actions:service,session,eventId:'73',language:document.querySelector('#demo-language').value});
