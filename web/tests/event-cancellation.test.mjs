import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {cancellationQuote} from '../src/core/event-cancellation.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/event-cancellation.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(mode=3){
 const event={creator:A,opponent:B,isPrivate:mode===4,isPublished:false,inviteAccepted:false,status:mode===4?'2':'1',outcomeCount:'2',deadline:String(NOW+50),resolveBy:String(NOW+100),coolingEnd:'0',disputeExpiresAt:'0',winner:'255',totalPool:mode===4?'100':'0',payWinnersEnabled:true};
 const state={now:NOW,token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic cancellation',conditions:'Original rules',source:'https://example.org/result',missing:''};
 const calls=[],snapshot={async get(name,input={}){
  calls.push([name,structuredClone(input)]);if(name===state.missing)throw new Error('MISSING');
  if(name==='getAddressByWalletName')return {value0:A};
  if(name==='events')return {events:{'73':structuredClone(event)}};
  if(name==='getEventToken')return {value0:state.token};
  if(name==='getEventText')return {title:state.title,conditions:state.conditions,sources:state.source};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':'No'};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:'0',paidPositions:'0',completed:true};
  if(name==='getConfig')return {value0:'8'};
  if(name==='getEventTimingV2')return {bettingDeadline:event.deadline};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 return {event,state,snapshot,calls};
}
async function fixture(mode=3){
 const f=quoteFixture(mode),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:'0',shell:'0',usdc:'0'}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=f=>f.service.prepare('73',{action:'cancel'});

test('cancellation preserves distinct public-empty and unaccepted-private modes for all currencies',async()=>{
 for(const mode of [3,4])for(const token of ['1','2','3']){
  const f=quoteFixture(mode);f.state.token=token;const q=await cancellationQuote(f.snapshot,A,'73',NOW);assert.equal(q.expectedMode,mode);assert.equal(q.tokenId,Number(token));assert.equal(q.wallet,A);
 }
});
test('empty cancellation allows the result deadline, invitation cancellation excludes its deadline',async()=>{
 const f=quoteFixture();f.event.deadline=String(NOW-100);assert.equal((await cancellationQuote(f.snapshot,A,'73',NOW+100)).expectedMode,3);await assert.rejects(cancellationQuote(f.snapshot,A,'73',NOW+101));
 const invitation=quoteFixture(4);assert.equal((await cancellationQuote(invitation.snapshot,A,'73',NOW+49)).expectedMode,4);await assert.rejects(cancellationQuote(invitation.snapshot,A,'73',NOW+50));
});
test('wrong creator, existing stakes, accepted invitation and invalid states fail before authorization',async()=>{
 for(const patch of [{creator:B},{totalPool:'1'},{status:'3'},{status:'5'},{status:'6'},{resolveBy:'0'}]){const f=quoteFixture();Object.assign(f.event,patch);await assert.rejects(cancellationQuote(f.snapshot,A,'73',NOW));}
 const f=quoteFixture(4);f.event.inviteAccepted=true;await assert.rejects(cancellationQuote(f.snapshot,A,'73',NOW));
 for(const missing of ['events','getEventToken','getAutoSettlementState','getEventText']){const f=quoteFixture();f.state.missing=missing;await assert.rejects(cancellationQuote(f.snapshot,A,'73',NOW));}
});
test('cancelEvent signature cannot substitute rejectInvitation, resolveEvent, a paid method or another event',async()=>{
 for(const expected_mode of [3,4]){
  const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,cancellation:{token_id:3,expected_mode,refund_mode:null}};
  const unsigned=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(unsigned.hashToSign,32),key),prepared=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:'event_cancellation',entry:prepared.entry});
  for(const patch of [{eventId:'74'},{cancellation:undefined},{cancellation:undefined,resolution:{token_id:3,winner:2,cooling_end:null,refund_mode:null}},{bet:{token_id:3,amount_nano:'1',outcome_index:1,bet_id:null,refund_id:null}}])assert.throws(()=>run({...request,...patch,signature,op:'marketActionAttach'}));
 }
});
test('raw cancellation proves only reviewed or timeout modes and rejects announcement or contradictory proofs',()=>{
 const errors=['cancel-pay-token','cancel-pay-preliminary','cancel-mode','cancel-no-market','cancel-wrong-event','announced','call-token','contradiction'];
 for(const [name,v]of Object.entries(fixtures)){
  const [mode,variant]=name.split('/');
  if(errors.includes(variant)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const result=run({...v,op:'marketActionReceipt'}),expected=['unchanged','resolved'].includes(variant)?'unchanged':['rejected','pm-failed','wallet-failed'].includes(variant)?'rejected':['cancel-pay-no-credit','cancel-pay-partial'].includes(variant)?'pending':'cancelled';assert.equal(result.entry.outcome,expected,name);validateOperation({version:1,kind:'event_cancellation',entry:result.entry});
  if(expected==='cancelled')assert.equal(result.entry.cancellation.refund_mode,['cancel-own','cancel-pay-own'].includes(variant)?Number(mode):1);
 }
});
test('no stake balance is required; password disappears before fresh reads and journal is saved before the single POST',async()=>{
 for(const mode of [3,4]){
  const f=await fixture(mode),review=await prepare(f);let cleared=0;
  const r=await f.service.submit(review,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});assert.equal(cleared,1);assert.equal(f.state.sent,1);assert.equal(r.record.entry.cancellation.expected_mode,mode);assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f),/MARKET_PENDING/);
 }
});
test('new stakes, another cancellation mode, wallet, deadline, currency or title invalidate the reviewed action',async()=>{
 for(const [target,patch]of [['event',{totalPool:'1'}],['event',{creator:B}],['event',{status:'5'}],['event',{isPrivate:true}],['event',{resolveBy:String(NOW+101)}],['state',{token:'2'}],['state',{title:'Changed'}],['state',{now:NOW+120}],['state',{reserve:'9999999'}]]){
  const f=await fixture(),review=await prepare(f);Object.assign(f[target],patch);await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
 }
 const f=await fixture(4),review=await prepare(f);f.event.inviteAccepted=true;await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);
});
test('wrong password, abort, lock and journal failure never send a cancellation',async()=>{
 const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'));assert.equal(f.state.sent,0);
 const c=new AbortController();c.abort();await assert.rejects(f.service.submit(review,password,{signal:c.signal}));assert.equal(f.state.sent,0);
 const reserve=f.vault.reserveOperation;f.vault.reserveOperation=async()=>{throw new Error('STORAGE_UNAVAILABLE');};await assert.rejects(f.service.submit(review,password),/STORAGE_UNAVAILABLE/);assert.equal(f.state.sent,0);f.vault.reserveOperation=reserve;
 f.session.lock();await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);
});
test('lost reply recovers cancellation from history after unlock without a second POST',async()=>{
 const f=await fixture(),raw=fixtures['3/cancel-own'];f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};f.dependencies.history=async()=>({message:raw.message});f.dependencies.messages=async ids=>ids.map(id=>raw.calls.find(m=>m.id===id)||null);
 let service=new WalletMarketActions(f.dependencies),review=await service.prepare('73',{action:'cancel'}),r=await service.submit(review,password);assert.equal(r.acceptedByNode,false);
 f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.dependencies);const result=await service.recheck(r.record.entry.message_id);assert.equal(result.entry.outcome,'cancelled');assert.equal((await service.state()).blocked,false);assert.equal(f.state.sent,1);await service.recheck(r.record.entry.message_id);assert.equal(f.state.sent,1);
});
test('every refund credit is required and late receipt never retransmits the cancellation',async()=>{
 const f=await fixture(4),raw=fixtures['4/cancel-pay-own'];let complete=false;
 f.dependencies.messages=async ids=>ids.map(id=>[raw.message,...raw.calls,...raw.refunds.slice(0,complete?2:1)].find(m=>m.id===id)||null);
 const service=new WalletMarketActions(f.dependencies),review=await service.prepare('73',{action:'cancel'}),r=await service.submit(review,password);
 assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'pending');assert.equal((await service.state()).blocked,false);
 complete=true;assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'cancelled');assert.equal((await service.state()).blocked,false);assert.equal(f.state.sent,1);
});
test('concurrent tabs share the financial lock and cannot both submit cancellation',async()=>{
 const f=await fixture(),other=new WalletMarketActions(f.dependencies);const reviews=await Promise.all([prepare(f),other.prepare('73',{action:'cancel'})]);
 const results=await Promise.allSettled([f.service.submit(reviews[0],password),other.submit(reviews[1],password)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).records.length,1);
});
test('cancellation metadata is strict and terminal results cannot regress or change the reviewed mode',()=>{
 const v=fixtures['3/cancel-own'],base={version:1,kind:'event_cancellation',entry:v.entry},proven={...base,entry:run({...v,op:'marketActionReceipt'}).entry};validateOperation(base);validOperationUpdate(base,proven);
 for(const patch of [{expected_mode:4},{token_id:2},{refund_mode:3},{extra:1}]){const changed=structuredClone(base);Object.assign(changed.entry.cancellation,patch);assert.throws(()=>validOperationUpdate(base,changed));}
 assert.throws(()=>validOperationUpdate(proven,base));const bad=structuredClone(base);bad.entry.cancellation=null;assert.throws(()=>validateOperation(bad));
});
