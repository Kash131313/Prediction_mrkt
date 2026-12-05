import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {resolutionQuote} from '../src/core/public-resolution.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/public-resolution.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(){
 const event={creator:A,opponent:B,isPrivate:false,isPublished:false,inviteAccepted:false,status:'1',outcomeCount:'2',deadline:String(NOW-1),resolveBy:String(NOW+100),coolingEnd:'0',disputeExpiresAt:'0',winner:'255',totalPool:'1',payWinnersEnabled:true};
 const state={now:NOW,token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic event',conditions:'Original rules',source:'https://example.org/result',name:'No',missing:''};
 const snapshot={async get(name,input={}){
  if(name===state.missing)throw new Error('MISSING');
  if(name==='getAddressByWalletName')return {value0:A};
  if(name==='events')return {events:{'73':structuredClone(event)}};
  if(name==='getEventToken')return {value0:state.token};
  if(name==='getEventText')return {title:state.title,conditions:state.conditions,sources:state.source};
  if(name==='getOutcomeName')return {value0:input.outcomeIndex==='1'?'Yes':state.name};
  if(name==='getAutoSettlementState')return {nextBetIndex:'0',totalBetCount:'1',paidPositions:'0',completed:false};
  if(name==='getConfig')return {value0:'8'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 return {event,state,snapshot};
}
async function fixture(){
 const f=quoteFixture(),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:'0',shell:'0',usdc:'0'}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=f=>f.service.prepare('73',{action:'resolve',selection:{winner:2}});

test('public result requires creator, nonempty public event, both result-window boundaries and exact choice',async()=>{
 for(const token of ['1','2','3'])for(const winner of [1,2]){
  const f=quoteFixture();f.state.token=token;assert.equal((await resolutionQuote(f.snapshot,A,'73',NOW,{winner})).winner,winner);
 }
 for(const patch of [{creator:B},{isPrivate:true},{status:'2'},{status:'5'},{totalPool:'0'},{deadline:String(NOW+1)},{resolveBy:String(NOW-1)}]){
  const f=quoteFixture();Object.assign(f.event,patch);await assert.rejects(resolutionQuote(f.snapshot,A,'73',NOW,{winner:2}));
 }
 for(const winner of [0,3,'2',undefined,NaN])await assert.rejects(resolutionQuote(quoteFixture().snapshot,A,'73',NOW,{winner}),/RESOLUTION_OUTCOME/);
});
test('fixed resolveEvent signature cannot be used for a different winner, event, method or attached payment',async()=>{
 const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,resolution:{token_id:3,winner:2,cooling_end:null,refund_mode:null}};
 const unsigned=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(unsigned.hashToSign,32),key),prepared=run({...request,signature,op:'marketActionAttach'});
 validateOperation({version:1,kind:'public_resolution',entry:prepared.entry});
 for(const patch of [{eventId:'74'},{resolution:{...request.resolution,winner:1}},{resolution:undefined},{bet:{token_id:3,amount_nano:'1',outcome_index:1,bet_id:null,refund_id:null}}])assert.throws(()=>run({...request,...patch,signature,op:'marketActionAttach'}));
});
test('raw resolution proofs distinguish announcement, no-op, timeout cancellation and both execution failures',()=>{
 const errors=['wrong-event','wrong-winner','zero-end','duplicate','contradiction','call-token','cancel-mode','cancel-pay-token','cancel-pay-preliminary','announced-pay'];
 for(const [name,v]of Object.entries(fixtures)){
  if(errors.includes(name)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const r=run({...v,op:'marketActionReceipt'});const expected=name==='announced'?'announced':['unchanged','resolved'].includes(name)?'unchanged':['rejected','pm-failed','wallet-failed'].includes(name)?'rejected':['cancel-pay-no-credit','cancel-pay-partial'].includes(name)?'pending':'cancelled';assert.equal(r.entry.outcome,expected,name);validateOperation({version:1,kind:'public_resolution',entry:r.entry});
 }
 const pending=run({...fixtures['cancel-pay'],refunds:[],op:'marketActionReceipt'});assert.equal(pending.entry.outcome,'pending');assert.equal(pending.follow.length,2);
 const lastOnly=run({...fixtures['cancel-pay'],refunds:fixtures['cancel-pay'].refunds.slice(1),op:'marketActionReceipt'});assert.equal(lastOnly.entry.outcome,'pending');assert.equal(lastOnly.follow.length,1);
});
test('authorization form is cleared before fresh reads and operation is durable before the only POST',async()=>{
 const f=await fixture(),review=await prepare(f);let cleared=0;
 const r=await f.service.submit(review,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});
 assert.equal(cleared,1);assert.equal(f.state.reads,2);assert.equal(f.state.sent,1);assert.equal(r.record.kind,'public_resolution');
 assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f),/MARKET_PENDING/);
});
test('changed event, text, outcome, currency, deadline or reserve cannot be sent after review',async()=>{
 for(const [target,patch]of [['event',{creator:B}],['event',{status:'5'}],['event',{totalPool:'0'}],['event',{resolveBy:String(NOW+101)}],['state',{title:'Changed'}],['state',{conditions:'Changed'}],['state',{source:'https://example.com/changed'}],['state',{name:'Changed'}],['state',{token:'2'}],['state',{now:NOW+120}],['state',{reserve:'9999999'}]]){
  const f=await fixture(),review=await prepare(f);Object.assign(f[target],patch);await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
 }
});
test('wrong password, close and session lock stop before reserving or spending',async()=>{
 const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'));assert.equal(f.state.sent,0);
 const c=new AbortController();c.abort();await assert.rejects(f.service.submit(review,password,{signal:c.signal}));assert.equal(f.state.sent,0);
 f.session.lock();await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);
});
test('lost POST reply retains the exact intent and raw proof recovers without sending again',async()=>{
 const f=await fixture();f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};
 const raw=fixtures.announced;f.dependencies.messages=async ids=>ids.map(id=>[raw.message,...raw.calls].find(m=>m.id===id)||null);
 const service=new WalletMarketActions(f.dependencies),review=await service.prepare('73',{action:'resolve',selection:{winner:2}}),r=await service.submit(review,password);
 assert.equal(r.acceptedByNode,false);const next=await service.recheck(r.record.entry.message_id);assert.equal(next.entry.outcome,'announced');assert.equal(next.entry.resolution.cooling_end,1800000600);
 assert.equal((await service.state()).blocked,false);assert.equal(f.state.sent,1);await service.recheck(r.record.entry.message_id);assert.equal(f.state.sent,1);
});
test('missing second auxiliary credit keeps the journal blocked until every payout is proven',async()=>{
 const f=await fixture(),raw=fixtures['cancel-pay'];let second=false;
 f.dependencies.messages=async ids=>ids.map(id=>[raw.message,...raw.calls,...raw.refunds.slice(0,second?2:1)].find(m=>m.id===id)||null);
 const service=new WalletMarketActions(f.dependencies),review=await service.prepare('73',{action:'resolve',selection:{winner:2}}),r=await service.submit(review,password);
 let next=await service.recheck(r.record.entry.message_id);assert.equal(next.entry.outcome,'pending');assert.equal((await service.state()).blocked,false);
 second=true;next=await service.recheck(r.record.entry.message_id);assert.equal(next.entry.outcome,'cancelled');assert.equal((await service.state()).blocked,false);assert.equal(f.state.sent,1);
});
test('resolution journal is strict, cannot mutate winner or regress a verified outcome',()=>{
 const base={version:1,kind:'public_resolution',entry:fixtures.announced.entry};validateOperation(base);
 const proven={...base,entry:run({...fixtures.announced,op:'marketActionReceipt'}).entry};validOperationUpdate(base,proven);
 for(const patch of [{winner:1},{token_id:2},{cooling_end:1},{extra:true}]){const changed=structuredClone(base);Object.assign(changed.entry.resolution,patch);assert.throws(()=>validOperationUpdate(base,changed));}
 assert.throws(()=>validOperationUpdate(proven,base));const bad=structuredClone(base);bad.entry.resolution=null;assert.throws(()=>validateOperation(bad));
});
