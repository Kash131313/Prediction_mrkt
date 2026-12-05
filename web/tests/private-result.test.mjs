import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {privateResultQuote} from '../src/core/private-result.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/private-result.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(confirm=false){
 const event={creator:A,opponent:B,isPrivate:true,isPublished:false,inviteAccepted:true,status:'1',outcomeCount:'2',deadline:String(NOW-1),resolveBy:String(NOW+100),coolingEnd:'0',disputeExpiresAt:'0',winner:'255',totalPool:'200',payWinnersEnabled:true,pendingWinner:confirm?'2':'255',privateResultProposer:confirm?B:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:confirm};
 const state={now:NOW,token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic private result',conditions:'Private original rules',source:'https://example.org/result',name:'No',missing:'',texts:0},calls=[];
 const snapshot={async get(name,input={}){
  calls.push([name,structuredClone(input)]);if(name===state.missing)throw new Error('MISSING');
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
const prepare=(f,confirm=false)=>f.service.prepare('73',{action:confirm?'private-confirm':'private-propose',...(!confirm?{selection:{winner:2}}:{})});
test('both participants may propose both outcomes in all currencies within inclusive result window',async()=>{
 for(const wallet of [A,B])for(const token of ['1','2','3'])for(const winner of [1,2]){
  const f=quoteFixture();f.state.token=token;const q=await privateResultQuote(f.snapshot,wallet,'73',NOW,{winner});assert.equal(q.winner,winner);assert.equal(q.confirm,false);assert.equal(q.tokenId,Number(token));assert.equal(f.calls.filter(([n])=>n==='events').length,1);
 }
 const f=quoteFixture();for(const now of [NOW-1,NOW+100])assert.equal((await privateResultQuote(f.snapshot,A,'73',now,{winner:2})).winner,2);
 for(const now of [NOW-2,NOW+101])await assert.rejects(privateResultQuote(f.snapshot,A,'73',now,{winner:2}));
});
test('confirmation binds the other proposer, current winner and exact approval flags for both roles',async()=>{
 for(const wallet of [A,B])for(const winner of [1,2]){
  const f=quoteFixture(true);f.event.pendingWinner=String(winner);
  if(wallet===B){f.event.privateResultProposer=A;f.event.creatorPrivateResultApproved=true;f.event.opponentPrivateResultApproved=false;}
  const q=await privateResultQuote(f.snapshot,wallet,'73',NOW,undefined,{confirm:true});assert.equal(q.winner,winner);assert.equal(q.confirm,true);assert.equal(q.proposer,wallet===A?B:A);
  await assert.rejects(privateResultQuote(f.snapshot,wallet,'73',NOW,{winner:3-winner},{confirm:true}),/PRIVATE_RESULT_OUTCOME/);
 }
 for(const patch of [{privateResultProposer:A},{privateResultProposer:C},{creatorPrivateResultApproved:true},{opponentPrivateResultApproved:false},{pendingWinner:'255'},{isPrivate:false},{inviteAccepted:false},{status:'3'}]){
  const f=quoteFixture(true);Object.assign(f.event,patch);await assert.rejects(privateResultQuote(f.snapshot,A,'73',NOW,undefined,{confirm:true}));
 }
});
test('proposal cannot overwrite a proposal or read private text for a nonparticipant',async()=>{
 for(const pendingWinner of ['0','1','2']){const f=quoteFixture();f.event.pendingWinner=pendingWinner;await assert.rejects(privateResultQuote(f.snapshot,A,'73',NOW,{winner:2}));}
 const f=quoteFixture();await assert.rejects(privateResultQuote(f.snapshot,C,'73',NOW,{winner:2}));assert.equal(f.state.texts,0);
 for(const winner of [0,3,'2',undefined])await assert.rejects(privateResultQuote(quoteFixture().snapshot,A,'73',NOW,{winner}));
});
test('fixed private-result signatures bind method and winner and cannot substitute public resolution or payment',async()=>{
 for(const confirm of [false,true]){
  const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,private_result:{token_id:3,winner:2,confirm,cooling_end:null,refund_mode:null}},unsigned=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(unsigned.hashToSign,32),key),prepared=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:'private_result',entry:prepared.entry});
  for(const patch of [{eventId:'74'},{private_result:{...request.private_result,confirm:!confirm}},{private_result:{...request.private_result,winner:1}},{private_result:undefined,resolution:{token_id:3,winner:2,cooling_end:null,refund_mode:null}},{bet:{token_id:3,amount_nano:'1',outcome_index:1,bet_id:null,refund_id:null}}])assert.throws(()=>run({...request,...patch,signature,op:'marketActionAttach'}));
 }
});
test('raw private-result proofs distinguish proposal, cooling, chosen final result and an earlier different result',()=>{
 const errors=['proposed-wrong-actor','proposed-wrong-event','proposed-wrong-winner','proposed-duplicate','proposed-announced','proposed-pay','wrong-event','wrong-winner','zero-end','duplicate','contradiction','resolved-pay-token','resolved-pay-preliminary','cancel-no-market','cancel-mode','call-token'];
 for(const [name,v]of Object.entries(fixtures)){
  const [kind,variant]=name.split('/'),confirm=kind==='confirm';
  if(errors.includes(variant)||confirm&&variant.startsWith('proposed')||!confirm&&variant==='announced'){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const r=run({...v,op:'marketActionReceipt'}),expected=variant.startsWith('proposed')?'proposed':variant==='announced'?'cooling':['cancel','cancel-admin-timeout'].includes(variant)?'cancelled':['rejected','pm-failed','wallet-failed'].includes(variant)?'rejected':['resolved-pay-no-credit','resolved-pay-partial'].includes(variant)?'pending':confirm&&['resolved-chosen','resolved-pay','resolved-pay-aborted'].includes(variant)?'resolved':'unchanged';assert.equal(r.entry.outcome,expected,name);validateOperation({version:1,kind:'private_result',entry:r.entry});
 }
});
test('password form is cleared before fresh reads, journal precedes one POST and no stake tokens are needed',async()=>{
 for(const confirm of [false,true]){
  const f=await fixture(confirm),review=await prepare(f,confirm);let cleared=0;
  const r=await f.service.submit(review,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});assert.equal(cleared,1);assert.equal(f.state.sent,1);assert.equal(r.record.entry.private_result.confirm,confirm);assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f,confirm),/MARKET_PENDING/);
 }
});
test('new proposal, changed winner, participant, approvals, terms, currency or deadline invalidate review',async()=>{
 for(const [target,patch]of [['event',{pendingWinner:'1'}],['event',{privateResultProposer:A}],['event',{creatorPrivateResultApproved:true}],['event',{opponentPrivateResultApproved:false}],['event',{creator:B,opponent:A,privateResultProposer:B,creatorPrivateResultApproved:true,opponentPrivateResultApproved:false}],['event',{resolveBy:String(NOW+101)}],['state',{name:'Changed'}],['state',{conditions:'Changed'}],['state',{source:'https://example.com/changed'}],['state',{title:'Changed'}],['state',{token:'2'}],['state',{now:NOW+120}],['state',{reserve:'9999999'}]]){
  const f=await fixture(true),review=await prepare(f,true);Object.assign(f[target],patch);await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
 }
 const f=await fixture(),review=await prepare(f);f.event.pendingWinner='1';await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);
});
test('wrong password, close, lock and journal failure cannot send a result',async()=>{
 const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'));assert.equal(f.state.sent,0);
 const c=new AbortController();c.abort();await assert.rejects(f.service.submit(review,password,{signal:c.signal}));assert.equal(f.state.sent,0);
 const reserve=f.vault.reserveOperation;f.vault.reserveOperation=async()=>{throw new Error('STORAGE_UNAVAILABLE');};await assert.rejects(f.service.submit(review,password),/STORAGE_UNAVAILABLE/);assert.equal(f.state.sent,0);f.vault.reserveOperation=reserve;
 f.session.lock();await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);
});
test('lost proposal reply recovers its exact actor and choice after unlocking without another POST',async()=>{
 const f=await fixture(),raw=fixtures['propose/proposed'];f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};f.dependencies.history=async()=>({message:raw.message});f.dependencies.messages=async ids=>ids.map(id=>raw.calls.find(m=>m.id===id)||null);
 let service=new WalletMarketActions(f.dependencies),review=await service.prepare('73',{action:'private-propose',selection:{winner:2}}),r=await service.submit(review,password);assert.equal(r.acceptedByNode,false);
 f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.dependencies);assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'proposed');assert.equal((await service.state()).blocked,false);assert.equal(f.state.sent,1);
});
test('confirmation remains pending until every accompanying payout is credited',async()=>{
 const f=await fixture(true),raw=fixtures['confirm/resolved-pay'];let complete=false;
 f.dependencies.messages=async ids=>ids.map(id=>[raw.message,...raw.calls,...raw.refunds.slice(0,complete?2:1)].find(m=>m.id===id)||null);
 const service=new WalletMarketActions(f.dependencies),review=await service.prepare('73',{action:'private-confirm'}),r=await service.submit(review,password);
 assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'pending');assert.equal((await service.state()).blocked,false);
 complete=true;assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'resolved');assert.equal((await service.state()).blocked,false);assert.equal(f.state.sent,1);
});
test('simultaneous tabs cannot submit two private confirmations',async()=>{
 const f=await fixture(true),other=new WalletMarketActions(f.dependencies),reviews=await Promise.all([prepare(f,true),other.prepare('73',{action:'private-confirm'})]);
 const results=await Promise.allSettled([f.service.submit(reviews[0],password),other.submit(reviews[1],password)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.sent,1);
});
test('private-result journal is strict and cannot change method, choice or a proven outcome',()=>{
 const v=fixtures['confirm/announced'],base={version:1,kind:'private_result',entry:v.entry},proven={...base,entry:run({...v,op:'marketActionReceipt'}).entry};validateOperation(base);validOperationUpdate(base,proven);
 for(const patch of [{winner:1},{confirm:false},{token_id:2},{cooling_end:1},{extra:true}]){const changed=structuredClone(base);Object.assign(changed.entry.private_result,patch);assert.throws(()=>validOperationUpdate(base,changed));}
 assert.throws(()=>validOperationUpdate(proven,base));const bad=structuredClone(base);bad.entry.private_result=null;assert.throws(()=>validateOperation(bad));
});
