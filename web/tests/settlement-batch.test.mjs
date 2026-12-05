import {withReferenceClaim} from '../testing/settlement-reference.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {settlementBatchQuote} from '../src/core/settlement-batch.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/settlement-batch.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(route=0){
 const event={creator:A,opponent:B,isPrivate:route===4,isPublished:false,inviteAccepted:route!==4,status:'6',outcomeCount:'2',deadline:String(NOW-1),resolveBy:String(NOW-1),coolingEnd:String(NOW),disputeExpiresAt:String(NOW-1),winner:'2',totalPool:'200',privatePool:'0',publicPool:'200',creatorFeePercent:'3',refundMode:'3',refundPublicPool:false,payWinnersEnabled:true,pendingWinner:'255',privateResultProposer:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false};
 const state={now:NOW,batch:'8',inviteEnd:NOW-1,next:'0',total:'2',completed:false,owned:'1',token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic private result',conditions:'Private original rules',source:'https://example.org/result',name:'No',missing:'',texts:0},calls=[];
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
  if(name==='getConfig')return {value0:state.batch};
  if(name==='getUserEventBetCount')return {value0:'0'};
  if(name==='eventConfigs')return {eventConfigs:{'73':{platformPercent:'2'}}};
  if(name==='getOutcomePools')return {privatePool:'0',publicPool:'200'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 withReferenceClaim(snapshot);
 return {event,state,calls,snapshot};
}
async function fixture(route=0){
 const f=quoteFixture(route),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:'0',shell:'0',usdc:'0'}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Private original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=f=>f.service.prepare('73',{action:'settle'});



test('queue quote allows resolved and cancelled states for all tokens, preserving exact indices',async()=>{
 for(const status of ['5','6'])for(const token of ['1','2','3']){const f=quoteFixture();f.event.status=status;f.state.token=token;const q=await settlementBatchQuote(f.snapshot,A,'73',NOW);assert.equal(q.startIndex,'0');assert.equal(q.total,'2');assert.equal(q.batchSize,8);assert.equal(q.tokenId,Number(token));}
});
test('complete, empty, frozen, nonterminal, malformed or unknown queue cannot send',async()=>{
 for(const patch of [{status:'1'},{status:'3'},{status:'4'},{status:'7'},{status:'5',payWinnersEnabled:false}]){const f=quoteFixture();Object.assign(f.event,patch);await assert.rejects(settlementBatchQuote(f.snapshot,A,'73',NOW));}
 for(const patch of [{next:'2'},{completed:true,next:'2'},{total:'0'},{next:'3'},{batch:'0'},{batch:'9'},{missing:'getAutoSettlementState'}]){const f=quoteFixture();Object.assign(f.state,patch);await assert.rejects(settlementBatchQuote(f.snapshot,A,'73',NOW));}
});
test('queue signatures fix the event and continueAutoSettlement without token attachment',async()=>{
 const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,settlement:{token_id:3,start_index:'0',total:'2',next_index:null}},u=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(u.hashToSign,32),key),prepared=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:'settlement_batch',entry:prepared.entry});
 assert.throws(()=>run({...request,eventId:'74',signature,op:'marketActionAttach'}));assert.throws(()=>run({...request,settlement:undefined,finalization:{token_id:3,winner:2,refund_mode:null},signature,op:'marketActionAttach'}));
});
test('queue raw proofs require actual advancement, exact total and all finalized credits',()=>{
 const errors=['progress-zero','progress-invalid','cancel-pay-token','cancel-pay-preliminary','cancel-pay-low-count','cancel-pay-low-amount','announced','resolved-chosen','cancel','proposed','opened','call-token'];
 for(const [name,v]of Object.entries(fixtures)){if(errors.includes(name)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const expected=['progress-only','cancel-pay','cancel-pay-aborted'].includes(name)?'advanced':['cancel-pay-no-credit','cancel-pay-partial','cancel-pay-no-progress'].includes(name)?'pending':['rejected','pm-failed','wallet-failed'].includes(name)?'rejected':'unchanged';const result=run({...v,op:'marketActionReceipt'});assert.equal(result.entry.outcome,expected,name);validateOperation({version:1,kind:'settlement_batch',entry:result.entry});
 }
 for(const patch of [{start_index:'1'},{total:'3'}]){const v=structuredClone(fixtures['progress-only']);Object.assign(v.entry.settlement,patch);assert.throws(()=>run({...v,op:'marketActionReceipt'}));}
});
test('one confirmed action reserves the journal before exactly one POST and blocks transfers',async()=>{
 const f=await fixture(),q=await prepare(f);let cleared=0;const r=await f.service.submit(q,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});assert.equal(cleared,1);assert.equal(r.record.kind,'settlement_batch');assert.equal(f.state.sent,1);assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f),/MARKET_PENDING/);
});
test('changed queue, status, currency, batch size, title or reserve requires new review',async()=>{
 for(const [target,patch]of [['state',{next:'1'}],['state',{total:'3'}],['state',{batch:'4'}],['state',{token:'2'}],['state',{title:'Changed'}],['state',{reserve:'0'}],['event',{status:'5'}],['event',{status:'7'}]]){const f=await fixture(),q=await prepare(f);Object.assign(f[target],patch);await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);}
});
test('cancelled authorization, wrong password, lock and storage failure do not process a batch',async()=>{
 const f=await fixture(),q=await prepare(f);await assert.rejects(f.service.submit(q,'wrong'));const c=new AbortController();c.abort();await assert.rejects(f.service.submit(q,password,{signal:c.signal}));const reserve=f.vault.reserveOperation;f.vault.reserveOperation=async()=>{throw new Error('STORAGE_UNAVAILABLE');};await assert.rejects(f.service.submit(q,password));f.vault.reserveOperation=reserve;f.session.lock();await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);
});
test('lost reply recovers original progress after unlock without automatically sending next batch',async()=>{
 const f=await fixture(),raw=fixtures['progress-only'];f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};f.dependencies.history=async()=>({message:raw.message});f.dependencies.messages=async ids=>ids.map(id=>raw.calls.find(m=>m.id===id)||null);let service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:'settle'}),result=await service.submit(q,password);assert.equal(result.record.entry.message_id,raw.entry.message_id);f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.dependencies);result=await service.recheck(result.record.entry.message_id);assert.equal(result.entry.outcome,'advanced');assert.equal(result.entry.settlement.next_index,'1');assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,false);
});
test('incomplete recipient credit keeps the queue batch pending until every credit is proven',async()=>{
 const f=await fixture(),partial=fixtures['cancel-pay-no-credit'],complete=fixtures['cancel-pay'];let credited=false;f.dependencies.messages=async ids=>{const raw=credited?complete:partial;return ids.map(id=>[raw.message,...raw.calls,...raw.refunds].find(m=>m.id===id)||null);};const service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:'settle'}),r=await service.submit(q,password);assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'pending');assert.equal((await f.vault.operationState(A)).blocked,false);credited=true;assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'advanced');assert.equal(f.state.sent,1);
});
test('proven queue progress and route cannot be rewritten in the journal',()=>{
 const entry=run({...fixtures['progress-only'],op:'marketActionReceipt'}).entry,record={version:1,kind:'settlement_batch',entry};for(const patch of [{outcome:'unchanged'},{settlement:{...entry.settlement,next_index:'2'}},{settlement:{...entry.settlement,total:'3'}}])assert.throws(()=>validOperationUpdate(record,{...record,entry:{...entry,...patch}}));
});
