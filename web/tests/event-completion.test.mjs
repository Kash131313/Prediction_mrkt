import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {completionQuote} from '../src/core/event-completion.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/event-completion.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(route=0){
 const event={creator:A,opponent:B,isPrivate:route===4,isPublished:false,inviteAccepted:route!==4,status:route===0?'3':route===2?'4':route===4?'2':'1',outcomeCount:'2',deadline:String(NOW-1),resolveBy:String(NOW-1),coolingEnd:String(NOW),disputeExpiresAt:String(NOW-1),winner:'2',totalPool:'200',payWinnersEnabled:true,pendingWinner:'255',privateResultProposer:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false};
 const state={now:NOW,inviteEnd:NOW-1,next:'0',total:'2',completed:false,owned:'1',token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic private result',conditions:'Private original rules',source:'https://example.org/result',name:'No',missing:'',texts:0},calls=[];
 const snapshot={async get(name,input={}){
  calls.push([name,structuredClone(input)]);if(name===state.missing)throw new Error('MISSING');
  if(name==='getEventTimingV2')return {bettingDeadline:String(state.inviteEnd)};
  if(name==='ownedPositionCount')return {ownedPositionCount:{'73':{[A]:state.owned}}};
  if(name==='getAddressByWalletName')return {value0:A};
  if(name==='events')return {events:{'73':structuredClone(event)}};
  if(name==='getEventToken')return {value0:state.token};
  if(name==='getEventText'){state.texts++;return {title:state.title,conditions:state.conditions,sources:state.source};}
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':state.name};
  if(name==='getAutoSettlementState')return {nextBetIndex:state.next,totalBetCount:state.total,paidPositions:'0',completed:state.completed};
  if(name==='getConfig')return {value0:'8'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 return {event,state,calls,snapshot};
}
async function fixture(route=0){
 const f=quoteFixture(route),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:'0',shell:'0',usdc:'0'}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Private original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=(f,route=0)=>f.service.prepare('73',{action:route===0?'finalize':'timeout'});


test('finalization starts at the exact cooling boundary with the announced winner for each token',async()=>{
 for(const token of ['1','2','3'])for(const winner of ['1','2']){const f=quoteFixture();f.state.token=token;f.event.winner=winner;const q=await completionQuote(f.snapshot,A,'73',NOW);assert.equal(q.winner,Number(winner));assert.equal(q.tokenId,Number(token));assert.equal(q.end,NOW);}
 const f=quoteFixture();await assert.rejects(completionQuote(f.snapshot,A,'73',NOW-1));
 for(const patch of [{status:'4'},{winner:'255'},{coolingEnd:'0'}]){const f=quoteFixture();Object.assign(f.event,patch);await assert.rejects(completionQuote(f.snapshot,A,'73',NOW));}
});
test('three timeout routes require strictly expired corresponding deadlines',async()=>{
 for(const route of [1,2,4]){
  const f=quoteFixture(route),q=await completionQuote(f.snapshot,A,'73',NOW,{timeout:true});assert.equal(q.expectedMode,route);assert.equal(q.end,NOW-1);assert.equal(f.calls.filter(([name])=>name==='events').length,1);
  for(const now of [NOW-2,NOW-1])await assert.rejects(completionQuote(f.snapshot,A,'73',now,{timeout:true}));
 }
 const f=quoteFixture();await assert.rejects(completionQuote(f.snapshot,A,'73',NOW,{timeout:true}));
});
test('expired dispute cannot run if its queue is complete, empty, malformed or unknown',async()=>{
 for(const patch of [{next:'2',completed:true},{next:'2'},{next:'0',total:'0'},{next:'3'},{missing:'getAutoSettlementState'},{missing:'getConfig'}]){const f=quoteFixture(2);Object.assign(f.state,patch);await assert.rejects(completionQuote(f.snapshot,A,'73',NOW,{timeout:true}));}
 const f=quoteFixture(4);f.state.missing='getEventTimingV2';await assert.rejects(completionQuote(f.snapshot,A,'73',NOW,{timeout:true}));
});
test('fixed signatures distinguish finalizeEvent, triggerTimeout and continueAutoSettlement',async()=>{
 for(const route of [0,1,2,4]){
  const meta=route===0?{finalization:{token_id:3,winner:2,refund_mode:null}}:{timeout:{token_id:3,expected_mode:route,refund_mode:null}},request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,...meta},u=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(u.hashToSign,32),key),p=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:route===0?'event_finalization':'event_timeout',entry:p.entry});
  assert.throws(()=>run({...request,eventId:'74',signature,op:'marketActionAttach'}));
  const other=route===0?{finalization:undefined,timeout:{token_id:3,expected_mode:1,refund_mode:null}}:{timeout:{token_id:3,expected_mode:route===2?1:2,refund_mode:null}};assert.throws(()=>run({...request,...other,signature,op:'marketActionAttach'}));
 }
});
test('raw completion proofs verify exact winner, refund mode, progress and all finalized credits',()=>{
 for(const [name,v]of Object.entries(fixtures)){
  const [n,variant]=name.split('/'),route=Number(n),error=['resolved-wrong-event','resolved-no-pay','resolved-duplicate','resolved-pay-token','resolved-pay-preliminary','cancel-wrong-event','cancel-pay-token','cancel-pay-preliminary','progress-invalid','announced','proposed','call-token'].includes(variant)||route===0&&variant==='resolved'||[1,4].includes(route)&&variant.startsWith('resolved')||route!==0&&['cancel-mode','cancel-no-market'].includes(variant);
  if(error){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const expected=['rejected','pm-failed','wallet-failed'].includes(variant)?'rejected':['resolved-pay-no-credit','resolved-pay-partial','cancel-pay-no-credit','cancel-pay-partial','progress-only'].includes(variant)||route===2&&['cancel','cancel-progress-zero'].includes(variant)||[1,4].includes(route)&&variant==='unchanged'?'pending':variant.startsWith('resolved')?route===0?'finalized':'unchanged':variant.startsWith('cancel')?'cancelled':'unchanged';
  const result=run({...v,op:'marketActionReceipt'});assert.equal(result.entry.outcome,expected,name);validateOperation({version:1,kind:route===0?'event_finalization':'event_timeout',entry:result.entry});
 }
});
test('authorization clears before fresh reads and durable reservation precedes the only POST',async()=>{
 for(const route of [0,1,2,4]){const f=await fixture(route),q=await prepare(f,route);let cleared=0;const result=await f.service.submit(q,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});assert.equal(cleared,1);assert.equal(result.record.kind,route===0?'event_finalization':'event_timeout');assert.equal(f.state.sent,1);assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f,route),/MARKET_PENDING/);}
});
test('fresh changes to final winner, currency, end, text or status invalidate the review',async()=>{
 for(const [target,patch]of [['event',{winner:'1'}],['event',{status:'4'}],['event',{coolingEnd:String(NOW-1)}],['state',{token:'2'}],['state',{name:'Changed'}],['state',{title:'Changed'}],['state',{reserve:'9999999'}],['state',{now:NOW+121}]]){const f=await fixture(),q=await prepare(f);Object.assign(f[target],patch);await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);}
});
test('changed timeout route, deadline or dispute queue invalidates confirmation',async()=>{
 for(const [route,target,patch]of [[1,'event',{resolveBy:String(NOW-2)}],[4,'state',{inviteEnd:NOW-2}],[2,'event',{disputeExpiresAt:String(NOW-2)}],[2,'state',{next:'1'}],[2,'state',{next:'2',completed:true}],[1,'event',{status:'2'}]]){const f=await fixture(route),q=await prepare(f,route);Object.assign(f[target],patch);await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);}
});
test('wrong password, cancellation, lock and unavailable storage cannot send completion',async()=>{
 const f=await fixture(),q=await prepare(f);await assert.rejects(f.service.submit(q,'wrong'));const c=new AbortController();c.abort();await assert.rejects(f.service.submit(q,password,{signal:c.signal}));const reserve=f.vault.reserveOperation;f.vault.reserveOperation=async()=>{throw new Error('STORAGE_UNAVAILABLE');};await assert.rejects(f.service.submit(q,password));f.vault.reserveOperation=reserve;f.session.lock();await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);
});
test('lost completion response recovers original finalized proof after lock without repeating POST',async()=>{
 for(const route of [0,1,2,4]){const f=await fixture(route),raw=fixtures[route+'/'+(route===0?'resolved-chosen':route===2?'cancel-progress':'cancel')];f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};f.dependencies.history=async()=>({message:raw.message});f.dependencies.messages=async ids=>ids.map(id=>raw.calls.find(m=>m.id===id)||null);let service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:route===0?'finalize':'timeout'}),result=await service.submit(q,password);assert.equal(result.record.entry.message_id,raw.entry.message_id);f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.dependencies);result=await service.recheck(result.record.entry.message_id);assert.equal(result.entry.outcome,route===0?'finalized':'cancelled');assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,false);}
});
test('partial credit keeps lock and exact credit releases it with no second send',async()=>{
 for(const route of [0,1,2,4]){const f=await fixture(route),variant=route===0?'resolved-pay':'cancel-pay',partial=fixtures[route+'/'+variant+'-no-credit'],complete=fixtures[route+'/'+variant];let credited=false;f.dependencies.messages=async ids=>{const raw=credited?complete:partial;return ids.map(id=>[raw.message,...raw.calls,...raw.refunds].find(m=>m.id===id)||null);};const service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:route===0?'finalize':'timeout'}),result=await service.submit(q,password);assert.equal((await service.recheck(result.record.entry.message_id)).entry.outcome,'pending');assert.equal((await f.vault.operationState(A)).blocked,false);credited=true;assert.equal((await service.recheck(result.record.entry.message_id)).entry.outcome,route===0?'finalized':'cancelled');assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,false);}
});
test('finalized records cannot silently change method, currency, winner or terminal outcome',()=>{
 for(const route of [0,1,2,4]){const raw=fixtures[route+'/'+(route===0?'resolved-chosen':route===2?'cancel-progress':'cancel')],entry=run({...raw,op:'marketActionReceipt'}).entry,kind=route===0?'event_finalization':'event_timeout',record={version:1,kind,entry},field=route===0?'finalization':'timeout';
  for(const patch of [{outcome:'unchanged'},{[field]:{...entry[field],token_id:2}},{[field]:{...entry[field],[route===0?'winner':'expected_mode']:route===0?1:route===1?4:1}}])assert.throws(()=>validOperationUpdate(record,{...record,entry:{...entry,...patch}}));
 }
});
