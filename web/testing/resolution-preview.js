import {openMarketAction} from '../src/market-action-ui.js';
import fixtures from '../tests/fixtures/public-resolution.json';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('LOCAL_ONLY');
const access=new AbortController(),entry=fixtures.announced.entry,session={identity:{binding:{address:entry.wallet}},actionSignal:access.signal};
let record=null,sends=0,checks=0;
const count=()=>{document.querySelector('#demo-count').textContent=`Отправок: ${sends}; проверок: ${checks}`;};
const service={
 async prepare(eventId,{action,selection}){return {action,eventId,wallet:entry.wallet,signer:entry.signer,tokenId:3,title:'Synthetic result / Тестовый результат',conditions:'Original rules',source:'https://example.com/result',outcomes:[{index:1,name:'Yes'},{index:2,name:'No'}],resolveBy:Math.floor(Date.now()/1000)+300,reserveNano:'10000000',expiresAt:Math.floor(Date.now()/1000)+120,...(action==='resolve'?{winner:selection.winner,outcomeName:selection.winner===1?'Yes':'No'}:{})};},
 async submit(review,password,{onAuthorized,onReserved}){
  if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();sends++;
  record={version:1,kind:'public_resolution',entry:{...structuredClone(entry),resolution:{...entry.resolution,winner:review.winner}}};onReserved(structuredClone(record));count();return {record:structuredClone(record),acceptedByNode:true};
 },
 async recheck(){checks++;const mode=document.querySelector('#demo-result').value,result=mode==='no-market'?'cancelled':mode;record.entry.outcome=result;record.entry.execution=true;record.entry.call_id='b'.repeat(64);record.entry.resolution.cooling_end=result==='announced'?Math.floor(Date.now()/1000)+600:null;record.entry.resolution.refund_mode=result==='cancelled'?(mode==='no-market'?6:1):null;count();return structuredClone(record);},
 async state(){return {records:record?[structuredClone(record)]:[],blocked:record?.entry.outcome==='pending'};},
};
document.querySelector('#demo-open').onclick=()=>openMarketAction({service,session,eventId:'73',action:'resolve',language:document.querySelector('#demo-language').value});
