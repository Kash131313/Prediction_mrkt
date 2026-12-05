import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {positionClaimQuote} from '../src/core/position-claim.js';
import {createHash} from 'node:crypto';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/position-claim.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64),NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(route=0){
 const event={creator:A,opponent:B,isPrivate:route===4,isPublished:false,inviteAccepted:route!==4,status:'6',outcomeCount:'2',deadline:String(NOW-1),resolveBy:String(NOW-1),coolingEnd:String(NOW),disputeExpiresAt:String(NOW-1),winner:'2',totalPool:'200',privatePool:'0',publicPool:'200',creatorFeePercent:'3',refundMode:'3',refundPublicPool:false,payWinnersEnabled:true,pendingWinner:'255',privateResultProposer:Z,creatorPrivateResultApproved:false,opponentPrivateResultApproved:false};
 const state={now:NOW,ids:['101'],owner:A,claimed:false,positionAmount:'5',positionEvent:'73',batch:'8',inviteEnd:NOW-1,next:'0',total:'2',completed:false,owned:'1',token:'3',reserve:MARKET_RESERVE,reads:0,sent:0,title:'Synthetic private result',conditions:'Private original rules',source:'https://example.org/result',name:'No',missing:'',texts:0},calls=[];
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
  if(name==='getUserEventBetCount')return {value0:String(state.ids.length)};
  if(name==='getUserEventBetIdAt')return {value0:state.ids[Number(input.index)]};
  if(name==='getPosition')return {eventId:state.positionEvent,owner:state.owner,claimed:state.claimed,amount:state.positionAmount,outcome:'2',poolKind:'2'};
  if(name==='eventConfigs')return {eventConfigs:{'73':{platformPercent:'2'}}};
  if(name==='getOutcomePools')return {privatePool:'0',publicPool:'200'};
  throw new Error('UNEXPECTED_GETTER_'+name);
 }};
 snapshot.claim=(wallet,eventId)=>nativeQuote(snapshot,wallet,eventId);
 return {event,state,calls,snapshot};
}
async function fixture(route=0){
 const f=quoteFixture(route),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:'0',shell:'0',usdc:'0'}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Private original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=f=>f.service.prepare('73',{action:'claim',selection:{betId:'101'}});




function full(param,value){
 if(param.type.startsWith('map(')){return Object.fromEntries(Object.entries(value||{}).map(([key,item])=>[key,full({type:'tuple',components:param.components},item)]));}
 if(param.type==='tuple')return Object.fromEntries(param.components.map(p=>[p.name,full(p,value?.[p.name])]));
 if(value!==undefined)return value;
 if(param.type==='bool')return false;if(param.type==='address')return Z;if(param.type==='string')return '';return '0';
}
async function nativeQuote(snapshot,wallet,eventId){
 const getters=[];
 for(let i=0;i<100;i++){
  const result=JSON.parse(execute(JSON.stringify({op:'nativeClaimQuote',wallet,eventId,getters,decodeAbi:JSON.stringify(contracts.pmDecode)})));
  if(!result.need)return result;
  const {name,input}=result.need,output=await snapshot.get(name,input),schema=contracts.pmDecode.functions.find(f=>f.name===name).outputs;
  getters.push({name,input,output:Object.fromEntries(schema.map(p=>[p.name,full(p,output[p.name])]))});
 }
 throw new Error('NATIVE_TEST_BOUND');
}
test('unchanged native calculation handles ownership, duplicates, claimed and foreign positions without partial totals',async()=>{
 const f=quoteFixture(),q=await positionClaimQuote(f.snapshot,A,'73',NOW,{betId:'101'});assert.equal(q.amountNano,'5');f.state.ids=['101','101'];assert.equal((await nativeQuote(f.snapshot,A,'73')).totalAmountNano,'5');
 for(const patch of [{owner:B},{claimed:true},{positionEvent:'74'},{positionAmount:'0'}]){const f=quoteFixture();Object.assign(f.state,patch);await assert.rejects(positionClaimQuote(f.snapshot,A,'73',NOW,{betId:'101'}));}
 const f2=quoteFixture();delete f2.snapshot.claim;await assert.rejects(positionClaimQuote(f2.snapshot,A,'73',NOW,{betId:'101'}),/CLAIM_UNAVAILABLE/);
});
test('native bridge preserves u64 IDs beyond Number and token amounts beyond safe integers',async()=>{
 const f=quoteFixture();f.state.ids=['9007199254740993'];f.state.positionAmount='9007199254740993';const q=await positionClaimQuote(f.snapshot,A,'73',NOW,{betId:f.state.ids[0]});assert.equal(q.betId,'9007199254740993');assert.equal(q.amountNano,'9007199254740993');
 f.state.ids=['18446744073709551615'];assert.equal((await nativeQuote(f.snapshot,A,'73')).positions[0].betId,f.state.ids[0]);
});
test('claim signature binds selected position and cannot become another financial method',async()=>{
 const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,claim:{token_id:3,bet_id:'101',amount_nano:'5'}},u=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(u.hashToSign,32),key),p=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:'position_claim',entry:p.entry});
 assert.throws(()=>run({...request,claim:{...request.claim,bet_id:'102'},signature,op:'marketActionAttach'}));assert.throws(()=>run({...request,claim:undefined,settlement:{token_id:3,start_index:'0',total:'2',next_index:null},signature,op:'marketActionAttach'}));
});
test('raw claim proof requires exact amount, claimant, event and every auxiliary recipient credit',()=>{
 const errors=['claim-pay-trace-bet','claim-pay-trace-missing','claim-pay-token','claim-pay-preliminary','claim-pay-wrong-event','claim-pay-wrong-owner','claim-pay-wrong-amount','claim-pay-duplicate','call-token','announced','resolved-chosen'];
 for(const [name,v]of Object.entries(fixtures)){if(errors.includes(name)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
 const expected=['claim-pay','claim-pay-trace','claim-pay-aborted'].includes(name)?'credited':name==='claim-empty'?'empty':['rejected','pm-failed','wallet-failed'].includes(name)?'rejected':'pending';const result=run({...v,op:'marketActionReceipt'});assert.equal(result.entry.outcome,expected,name);validateOperation({version:1,kind:'position_claim',entry:result.entry});}
});
test('auth clears before fresh native quote; durable record precedes one POST and blocks transfers',async()=>{
 const f=await fixture(),q=await prepare(f);let cleared=0;const r=await f.service.submit(q,password,{onAuthorized(){cleared++;assert.equal(f.state.reads,1);}});assert.equal(cleared,1);assert.equal(r.record.kind,'position_claim');assert.equal(f.state.sent,1);assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f),/MARKET_PENDING/);
});
test('fresh ownership, amount, claimed state, currency, title or missing data invalidates a reviewed payout',async()=>{
 for(const patch of [{owner:B},{claimed:true},{positionAmount:'6'},{token:'2'},{title:'Changed'},{missing:'getPosition'},{reserve:'0'}]){const f=await fixture(),q=await prepare(f);Object.assign(f.state,patch);await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);}
});
test('wrong password, closing, session lock and storage failure do not send a claim',async()=>{
 const f=await fixture(),q=await prepare(f);await assert.rejects(f.service.submit(q,'wrong'));const c=new AbortController();c.abort();await assert.rejects(f.service.submit(q,password,{signal:c.signal}));const reserve=f.vault.reserveOperation;f.vault.reserveOperation=async()=>{throw new Error('STORAGE_UNAVAILABLE');};await assert.rejects(f.service.submit(q,password));f.vault.reserveOperation=reserve;f.session.lock();await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);
});
test('lost response recovers original claim after unlocking without repeating payment',async()=>{
 const f=await fixture(),raw=fixtures['claim-pay'];f.dependencies.send=async()=>{f.state.sent++;throw new Error('LOST');};f.dependencies.history=async()=>({message:raw.message});f.dependencies.messages=async ids=>ids.map(id=>[...raw.calls,...raw.refunds].find(m=>m.id===id)||null);let service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:'claim',selection:{betId:'101'}}),r=await service.submit(q,password);assert.equal(r.record.entry.message_id,raw.entry.message_id);f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.dependencies);r=await service.recheck(r.record.entry.message_id);assert.equal(r.entry.outcome,'credited');assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,false);
});
test('partial auxiliary credit keeps the claim blocked even when the user already received the selected payout',async()=>{
 const f=await fixture(),partial=fixtures['claim-pay-no-credit'],complete=fixtures['claim-pay'];let credited=false;f.dependencies.messages=async ids=>{const raw=credited?complete:partial;return ids.map(id=>[raw.message,...raw.calls,...raw.refunds].find(m=>m.id===id)||null);};const service=new WalletMarketActions(f.dependencies),q=await service.prepare('73',{action:'claim',selection:{betId:'101'}}),r=await service.submit(q,password);assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'pending');assert.equal((await f.vault.operationState(A)).blocked,false);credited=true;assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'credited');assert.equal(f.state.sent,1);
});
test('confirmed personal payout cannot change amount, position or terminal outcome in journal',()=>{
 const entry=run({...fixtures['claim-pay'],op:'marketActionReceipt'}).entry,record={version:1,kind:'position_claim',entry};for(const patch of [{outcome:'empty'},{claim:{...entry.claim,bet_id:'102'}},{claim:{...entry.claim,amount_nano:'6'}}])assert.throws(()=>validOperationUpdate(record,{...record,entry:{...entry,...patch}}));
});
