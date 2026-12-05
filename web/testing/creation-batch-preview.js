// UI-only synthetic service. No network, keys, browser wallet or signer.
import {openCreationBatch} from '../src/creation-batch-ui.js';
import {batchDrafts} from '../src/core/creation-batch.js';
if(!['127.0.0.1','localhost'].includes(location.hostname))throw new Error('LOCAL_TEST_ONLY');
const access=new AbortController(),session={identity:{name:'Synthetic_1'},actionSignal:access.signal};
let batches=[],records=[],sends=0,checks=0,nonce=0;
const counters=()=>document.querySelector('#counts').textContent=`Отправок: ${sends}; проверок: ${checks}`;
const data=()=>({creationBatches:structuredClone(batches),batch:structuredClone(batches.find(b=>b.status==='active')||null),records:structuredClone(records),blocked:batches.some(b=>b.status==='active')||records.some(r=>r.entry.outcome==='pending')});
const pause=(ms,signal)=>new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(new DOMException('Aborted','AbortError'));};const timer=setTimeout(()=>{signal?.removeEventListener('abort',abort);resolve();},ms);signal?.addEventListener('abort',abort,{once:true});if(signal?.aborted)abort();});
const service={
 async state(){return data();},
 async prepareBatch(draft,tokenIds){if(data().blocked)throw new Error('MARKET_PENDING');const drafts=batchDrafts(draft,tokenIds);return {action:'create-batch',draft,tokenIds,reserveNano:(BigInt(tokenIds.length)*10000000n).toString(),quotes:drafts.map(d=>({draft:d,tokenId:d.tokenId,depositNano:'2000000',feeNano:'10000',amountNano:'2010000',balanceNano:'9007199254740993',platformPercent:2,creatorPercent:d.wantsFee?2:0,minNano:'1',maxNano:'0'}))};},
 async submitBatch(review,password,{signal,onAuthorized,onProgress}){
  if(password!=='Demo1234')throw new Error('WALLET_DECRYPT_FAILED');onAuthorized();await pause(100,signal);
  const scenario=document.querySelector('#scenario').value,id=(++nonce).toString(16).padStart(64,'0');
  const plan={id,createdAt:Math.floor(Date.now()/1000),status:'active',reason:null,items:review.tokenIds.map(tokenId=>({tokenId,messageId:(nonce*10+tokenId).toString(16).padStart(64,'0')}))};batches.unshift(plan);onProgress(data());
  try{for(let i=0;i<plan.items.length;i++){
    signal.throwIfAborted();if(plan.status!=='active')break;
    if(scenario==='changed'&&i===1){plan.reason='changed';break;}
    const item=plan.items[i],row={kind:'public_event_creation',version:1,entry:{message_id:item.messageId,created_at:plan.createdAt,event_id:'0',outcome:'pending',creation:{token_id:item.tokenId,amount_nano:'2010000',created_event_id:null}}};
    records.push(row);sends++;counters();onProgress(data());await pause(600,signal);
    if(scenario==='pending'&&i===1){plan.reason='unconfirmed';break;}
    row.entry.outcome=scenario==='partial'&&i===1?'refunded':'created';if(row.entry.outcome==='created')row.entry.creation.created_event_id=String(90+item.tokenId);onProgress(data());
  }}finally{if(plan.status==='active'){plan.status=plan.items.every(item=>records.some(r=>r.entry.message_id===item.messageId&&r.entry.outcome!=='pending'))?'completed':'stopped';plan.reason=plan.status==='completed'?'done':plan.reason||'cancelled';}}
  onProgress(data());return {...data(),batch:structuredClone(plan)};
 },
 async cancelCreationBatch(id){const plan=batches.find(b=>b.id===id);if(plan?.status==='active'){plan.status='stopped';plan.reason='cancelled';}},
 async recheck(id){checks++;counters();const row=records.find(r=>r.entry.message_id===id);if(row&&checks>=2){row.entry.outcome='created';row.entry.creation.created_event_id=String(90+row.entry.creation.token_id);}return structuredClone(row);},
};
function open(){openCreationBatch({service,session,language:document.querySelector('#locale').value});}
document.querySelector('#create-batch').onclick=open;
document.querySelector('#restore-batch').onclick=()=>{batches.unshift({id:(++nonce).toString(16).padStart(64,'0'),createdAt:Math.floor(Date.now()/1000),status:'active',reason:null,items:[1,2,3].map(tokenId=>({tokenId,messageId:(nonce*10+tokenId).toString(16).padStart(64,'0')}))});open();};
window.addEventListener('pagehide',()=>access.abort());
