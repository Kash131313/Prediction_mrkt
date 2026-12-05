import {openMarketSettlement} from '../src/market-settlement-ui.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
import {disputeQuote} from '../src/core/event-dispute.js';
import fixtures from '../tests/fixtures/event-dispute.json';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),Z='0:'+'0'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
let record=null,sends=0,checks=0;
const confirm=()=>document.querySelector('#demo-mode').value==='private',count=()=>{document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;};
function snapshot(){
 const now=Math.floor(Date.now()/1000),confirming=confirm(),e={creator:A,opponent:B,isPrivate:confirming,isPublished:false,inviteAccepted:true,status:confirming?'1':'3',outcomeCount:'2',deadline:String(now-100),resolveBy:String(now+600),coolingEnd:String(now+600),disputeExpiresAt:'0',winner:confirming?'255':'2',totalPool:'200',payWinnersEnabled:true,pendingWinner:confirming?'2':'255',privateResultProposer:confirming?B:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:confirming};
 return {async get(name,input={}){
  if(name==='ownedPositionCount')return {ownedPositionCount:{'73':{[A]:'1'}}};
  if(name==='events')return {events:{'73':e}};
  if(name==='getEventToken')return {value0:'3'};
  if(name==='getEventText')return {title:'Synthetic private bet / Тестовое пари',conditions:'Synthetic private rules',sources:'https://example.com/result'};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':'No'};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:'2',paidPositions:'0',completed:false};
  if(name==='getConfig')return {value0:'8'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
}
const service={
 async settlement(eventId,{signal}){return readMarketSettlement(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal});},
 async prepare(eventId,{action,selection,signal}){if(!['dispute','private-dispute'].includes(action))throw new Error('DISPUTE_UNAVAILABLE');return {...await disputeQuote(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal,privateResult:action==='private-dispute'}),action,signer:fixtures['public/opened'].entry.signer,reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120};},
 async submit(review,password,{onAuthorized,onReserved}){
  if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();sends++;
  record={version:1,kind:'event_dispute',entry:structuredClone(fixtures[(review.privateResult?'private':'public')+'/opened'].entry)};onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};
 },
 async recheck(){checks++;record.entry.outcome=document.querySelector('#demo-result').value;record.entry.execution=true;record.entry.call_id='b'.repeat(64);count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};},
};
document.querySelector('#demo-open').onclick=()=>openMarketSettlement({service,actions:service,session,eventId:'73',language:document.querySelector('#demo-language').value});
