import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {disputeQuote} from '../src/core/event-dispute.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/event-dispute.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(confirm=false){
 const event={creator:A,opponent:B,isPrivate:confirm,isPublished:false,inviteAccepted:true,status:confirm?'1':'3',outcomeCount:'2',deadline:String(NOW-1),resolveBy:String(NOW+100),coolingEnd:String(NOW+100),disputeExpiresAt:'0',winner:'2',totalPool:'200',payWinnersEnabled:true,pendingWinner:confirm?'2':'255',privateResultProposer:confirm?B:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:confirm};
 const state={now:NOW,owned:'1',token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic private result',conditions:'Private original rules',source:'https://example.org/result',name:'No',missing:'',texts:0},calls=[];
 const snapshot={async get(name,input={}){
  calls.push([name,structuredClone(input)]);if(name===state.missing)throw new Error('MISSING');
  if(name==='ownedPositionCount')return {ownedPositionCount:{'73':{[A]:state.owned}}};
  if(name==='getAddressByWalletName')return {value0:A};
  if(name==='events')return {events:{'73':structuredClone(event)}};
  if(name==='getEventToken')return {value0:state.token};
  if(name==='getEventText'){state.texts++;return {title:state.title,conditions:state.conditions,sources:state.source};}
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':state.name};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:'2',paidPositions:'0',completed:false};
  if(name==='getConfig')return {value0:'8'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 return {event,state,calls,snapshot};
}
async function fixture(confirm=false){
 const f=quoteFixture(confirm),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:'0',shell:'0',usdc:'0'}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Private original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=(f,privateResult=false)=>f.service.prepare('73',{action:privateResult?'private-dispute':'dispute'});

test('public dispute requires current ownership and strictly precedes cooling end for all tokens',async()=>{
 for(const token of ['1','2','3']){const f=quoteFixture();f.state.token=token;const q=await disputeQuote(f.snapshot,A,'73',NOW);assert.equal(q.privateResult,false);assert.equal(q.winner,2);assert.equal(q.end,NOW+100);assert.equal(q.tokenId,Number(token));}
 for(const patch of [{status:'1'},{isPrivate:true,isPublished:false},{winner:'255'}]){const f=quoteFixture();Object.assign(f.event,patch);await assert.rejects(disputeQuote(f.snapshot,A,'73',NOW));}
 for(const owned of ['0',undefined]){const f=quoteFixture();f.state.owned=owned;await assert.rejects(disputeQuote(f.snapshot,A,'73',NOW));}
 const f=quoteFixture();await assert.rejects(disputeQuote(f.snapshot,B,'73',NOW));await assert.rejects(disputeQuote(f.snapshot,A,'73',NOW+100));
 f.event.isPrivate=true;f.event.isPublished=true;assert.equal((await disputeQuote(f.snapshot,A,'73',NOW)).winner,2);
});
test('private dispute belongs only to the other proposer and permits the exact result deadline',async()=>{
 for(const wallet of [A,B]){const f=quoteFixture(true);if(wallet===B)f.event.privateResultProposer=A;assert.equal((await disputeQuote(f.snapshot,wallet,'73',NOW+100,{privateResult:true})).winner,2);}
 for(const patch of [{privateResultProposer:A},{privateResultProposer:C},{pendingWinner:'255'},{isPrivate:false},{inviteAccepted:false},{status:'3'}]){const f=quoteFixture(true);Object.assign(f.event,patch);await assert.rejects(disputeQuote(f.snapshot,A,'73',NOW,{privateResult:true}));}
 const f=quoteFixture(true);await assert.rejects(disputeQuote(f.snapshot,A,'73',NOW+101,{privateResult:true}));await assert.rejects(disputeQuote(f.snapshot,C,'73',NOW,{privateResult:true}));assert.equal(f.state.texts,1);
});
test('signatures bind the actual dispute method and event and attach no stake tokens',async()=>{
 for(const private_result of [false,true]){
  const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,dispute:{token_id:3,private_result,refund_mode:null}},u=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(u.hashToSign,32),key),p=run({...request,signature,op:'marketActionAttach'});
  validateOperation({version:1,kind:'event_dispute',entry:p.entry});
  for(const patch of [{eventId:'74'},{dispute:{...request.dispute,private_result:!private_result}},{dispute:undefined,cancellation:{token_id:3,expected_mode:3,refund_mode:null}},{bet:{token_id:3,amount_nano:'1',outcome_index:1,bet_id:null,refund_id:null}}])assert.throws(()=>run({...request,...patch,signature,op:'marketActionAttach'}));
 }
});
test('raw dispute proof binds opener/event, rejects contradictory signals and waits for finalized credits',()=>{
 const errors=['opened-wrong-event','opened-wrong-actor','opened-duplicate','opened-rejected','announced','proposed','cancel-no-market','call-token','resolved-pay-token','resolved-pay-preliminary'];
 for(const [name,v]of Object.entries(fixtures)){
  const variant=name.split('/')[1];if(errors.includes(variant)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const expected=variant==='opened'?'opened':['cancel','cancel-admin-timeout'].includes(variant)?'cancelled':['rejected','pm-failed','wallet-failed'].includes(variant)?'rejected':['unchanged','resolved-pay-no-credit','resolved-pay-partial'].includes(variant)?'pending':'unchanged';
  const result=run({...v,op:'marketActionReceipt'});assert.equal(result.entry.outcome,expected,name);validateOperation({version:1,kind:'event_dispute',entry:result.entry});
 }
});
test('auth clears before fresh reads, journal blocks transfers before exactly one POST',async()=>{
 for(const privateResult of [false,true]){const f=await fixture(privateResult),q=await prepare(f,privateResult);let cleared=0;
  const result=await f.service.submit(q,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});assert.equal(cleared,1);assert.equal(result.record.kind,'event_dispute');assert.equal(f.state.sent,1);assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f,privateResult),/MARKET_PENDING/);
 }
});
test('ownership loss, changed outcome/name/currency/deadline, expired review and low reserve prevent signing',async()=>{
 for(const [target,patch]of [['state',{owned:'0'}],['event',{winner:'1'}],['event',{coolingEnd:String(NOW+101)}],['state',{title:'Changed'}],['state',{name:'Changed'}],['state',{token:'2'}],['state',{now:NOW+100}],['state',{reserve:'9999999'}]]){const f=await fixture(),q=await prepare(f);Object.assign(f[target],patch);await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);}
 const f=await fixture(true),q=await prepare(f,true);f.event.privateResultProposer=A;await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);
});
test('wrong password, close, lock and journal failure cannot open a dispute',async()=>{
 const f=await fixture(),q=await prepare(f);await assert.rejects(f.service.submit(q,'wrong'));const c=new AbortController();c.abort();await assert.rejects(f.service.submit(q,password,{signal:c.signal}));
 const reserve=f.vault.reserveOperation;f.vault.reserveOperation=async()=>{throw new Error('STORAGE_UNAVAILABLE');};await assert.rejects(f.service.submit(q,password));f.vault.reserveOperation=reserve;f.session.lock();await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);
});
test('lost response recovers the original signed dispute after unlock without another POST',async()=>{
 for(const privateResult of [false,true]){const f=await fixture(privateResult),raw=fixtures[(privateResult?'private':'public')+'/opened'];f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};f.dependencies.history=async()=>({message:raw.message});f.dependencies.messages=async ids=>ids.map(id=>raw.calls.find(m=>m.id===id)||null);
  let service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:privateResult?'private-dispute':'dispute'}),r=await service.submit(q,password);assert.equal(r.acceptedByNode,false);assert.equal(r.record.entry.message_id,raw.entry.message_id);f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.dependencies);r=await service.recheck(r.record.entry.message_id);assert.equal(r.entry.outcome,'opened');assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,false);
 }
});
test('terminal dispute cannot become another action or silently change result',()=>{
 const raw=fixtures['public/opened'],entry=run({...raw,op:'marketActionReceipt'}).entry,record={version:1,kind:'event_dispute',entry};
 for(const patch of [{outcome:'unchanged'},{dispute:{...entry.dispute,private_result:true}},{dispute:{...entry.dispute,token_id:2}}])assert.throws(()=>validOperationUpdate(record,{...record,entry:{...entry,...patch}}));
});
