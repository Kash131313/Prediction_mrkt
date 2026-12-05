import {openMarketSettlement} from '../src/market-settlement-ui.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
import {privateResultQuote} from '../src/core/private-result.js';
import fixtures from '../tests/fixtures/private-result.json';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),Z='0:'+'0'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
let record=null,sends=0,checks=0;
const confirm=()=>document.querySelector('#demo-mode').value==='confirm',count=()=>{document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;};
function snapshot(){
 const now=Math.floor(Date.now()/1000),confirming=confirm(),e={creator:A,opponent:B,isPrivate:true,isPublished:confirming&&document.querySelector('#demo-result').value==='cooling',inviteAccepted:true,status:'1',outcomeCount:'2',deadline:String(now-100),resolveBy:String(now+600),coolingEnd:'0',disputeExpiresAt:'0',winner:'255',totalPool:'200',payWinnersEnabled:true,pendingWinner:confirming?'2':'255',privateResultProposer:confirming?B:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:confirming};
 return {async get(name,input={}){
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
 async prepare(eventId,{action,selection,signal}){return {...await privateResultQuote(snapshot(),A,eventId,Math.floor(Date.now()/1000),selection,{signal,confirm:action==='private-confirm',options:action==='private-result-options'}),action,signer:fixtures['propose/proposed'].entry.signer,reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120};},
 async submit(review,password,{onAuthorized,onReserved}){
  if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();sends++;
  record={version:1,kind:'private_result',entry:structuredClone(fixtures[review.confirm?'confirm/resolved-chosen':'propose/proposed'].entry)};record.entry.private_result.winner=review.winner;onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};
 },
 async recheck(){checks++;const choice=document.querySelector('#demo-result').value;record.entry.outcome=choice==='default'?(record.entry.private_result.confirm?'resolved':'proposed'):choice==='cooling'&&!record.entry.private_result.confirm?'proposed':choice;record.entry.execution=true;record.entry.call_id='b'.repeat(64);record.entry.private_result.cooling_end=record.entry.outcome==='cooling'?Math.floor(Date.now()/1000)+600:null;count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};},
};
document.querySelector('#demo-open').onclick=()=>openMarketSettlement({service,actions:service,session,eventId:'73',language:document.querySelector('#demo-language').value});
