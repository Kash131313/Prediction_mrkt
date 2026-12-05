import {openMarketSettlement} from '../src/market-settlement-ui.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
import {positionClaimQuote} from '../src/core/position-claim.js';
import fixtures from '../tests/fixtures/position-claim.json';
import contracts from '../src/generated/contracts.json';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
if(!['localhost','127.0.0.1'].includes(location.hostname))throw new Error('LOCAL_ONLY');
await init();
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),Z='0:'+'0'.repeat(64),access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
let record=null,sends=0,checks=0;
const count=()=>{document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;};
function full(param,value){if(param.type.startsWith('map('))return Object.fromEntries(Object.entries(value||{}).map(([key,item])=>[key,full({type:'tuple',components:param.components},item)]));if(param.type==='tuple')return Object.fromEntries(param.components.map(p=>[p.name,full(p,value?.[p.name])]));if(value!==undefined)return value;if(param.type==='bool')return false;if(param.type==='address')return Z;if(param.type==='string')return '';return '0';}
async function nativeQuote(snapshot,wallet,eventId){const getters=[];for(let i=0;i<100;i++){const result=JSON.parse(execute(JSON.stringify({op:'nativeClaimQuote',wallet,eventId,getters,decodeAbi:JSON.stringify(contracts.pmDecode)})));if(!result.need)return result;const {name,input}=result.need,output=await snapshot.get(name,input),schema=contracts.pmDecode.functions.find(f=>f.name===name).outputs;getters.push({name,input,output:Object.fromEntries(schema.map(p=>[p.name,full(p,output[p.name])]))});}throw new Error('TEST_BOUND');}
function snapshot(){
 const now=Math.floor(Date.now()/1000),e={creator:A,opponent:B,isPrivate:false,isPublished:false,inviteAccepted:false,status:'6',outcomeCount:'2',deadline:String(now-100),resolveBy:String(now-10),coolingEnd:'0',disputeExpiresAt:'0',winner:'255',totalPool:'200',privatePool:'0',publicPool:'200',creatorFeePercent:'3',refundMode:'3',refundPublicPool:false,payWinnersEnabled:true,pendingWinner:'255',privateResultProposer:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false};
 const snapshot={async get(name,input={}){
  if(name==='events')return {events:{'73':e}};
  if(name==='getEventToken')return {value0:'3'};
  if(name==='getEventText')return {title:'Synthetic payout / Тестовая выплата',conditions:'Synthetic rules',sources:'https://example.com/result'};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':'No'};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:'2',paidPositions:'0',completed:false};
  if(name==='getUserEventBetCount')return {value0:'1'};
  if(name==='getUserEventBetIdAt')return {value0:'101'};
  if(name==='getPosition')return {eventId:'73',owner:A,claimed:false,amount:'5',outcome:'2',poolKind:'2'};
  if(name==='getConfig')return {value0:'8'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};snapshot.claim=(wallet,eventId)=>nativeQuote(snapshot,wallet,eventId);return snapshot;
}
const service={
 async settlement(eventId,{signal}){return readMarketSettlement(snapshot(),A,eventId,Math.floor(Date.now()/1000),{signal});},
 async prepare(eventId,{action,selection,signal}){if(action!=='claim')throw new Error('CLAIM_UNAVAILABLE');return {...await positionClaimQuote(snapshot(),A,eventId,Math.floor(Date.now()/1000),selection,{signal}),action,signer:fixtures['claim-pay'].entry.signer,reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120};},
 async submit(review,password,{onAuthorized,onReserved}){if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();sends++;record={version:1,kind:'position_claim',entry:structuredClone(fixtures['claim-pay'].entry)};onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};},
 async recheck(){checks++;record.entry.outcome=document.querySelector('#demo-result').value;record.entry.execution=true;record.entry.call_id='b'.repeat(64);count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};},
};
document.querySelector('#demo-open').onclick=()=>openMarketSettlement({service,actions:service,session,eventId:'73',language:document.querySelector('#demo-language').value});
