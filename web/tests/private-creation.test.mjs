import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {creationOptions,creationQuote,creationDraft} from '../src/core/event-creation.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {CONFIG} from '../src/config.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const proofs=JSON.parse(await readFile(new URL('fixtures/private-creation.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),ZERO='0:'+'0'.repeat(64),NOW=1800000000,STAKE='9007199254740985',MAX=(1n<<128n)-1n;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
const form=(tokenId=3,opponent='Opponent_1')=>({title:'Synthetic private event',outcomes:['Yes','No'],category:'private',source:'https://example.org/result',conditions:'Synthetic private conditions',bettingDeadline:NOW+300,deadline:NOW+600,tokenId,wantsFee:false,privateBet:{opponent,creatorOutcome:2,stakeNano:STAKE}});
function quoteFixture(){
 const state={now:NOW,opponent:B,active:'0',ban:false,reputation:'500',config:{1:'31',2:'21',3:'11',4:'999',9:'8',5:'2',10:'1',11:'0',22:'100',24:'300',25:'700',26:'10',28:'10',29:'1000',30:'300',31:'400',54:'200',55:'64',56:'512',65:'1',66:'2',67:'3',68:'0',69:'0',70:'0',1070:'0',2070:'0'}};
 for(const shift of [1000,2000])for(const k of [1,2,3,4,9,10,11])state.config[k+shift]=state.config[k];
 const calls=[];const snapshot={async get(name,input){calls.push([name,input]);
  if(name==='getCreatorStats')return {reputation:state.reputation,permanentBan:state.ban,tempBanUntil:'0'};
  if(name==='getConfig'){if(!Object.hasOwn(state.config,input.key))throw new Error('MISSING_CONFIG');return {value0:state.config[input.key]};}
  if(name==='activeEventCount')return {activeEventCount:{[A]:state.active}};
  if(name==='getAddressByWalletName')return {value0:input.walletName==='Synthetic_1'?A:input.walletName==='Opponent_1'?state.opponent:ZERO};throw new Error('UNEXPECTED_GETTER');}};
 return {state,snapshot,calls};
}
async function fixture(){
 const f=quoteFixture(),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);Object.assign(f.state,{reads:0,sent:0,balance:'9007199254740993',reserve:MARKET_RESERVE});
 const dependencies={vault,session,reader:{async resolveNames(){throw new Error('MUST_USE_SAME_PM_SNAPSHOT');},async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:f.state.balance,shell:f.state.balance,usdc:f.state.balance}};}},
 chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Synthetic private conditions','Synthetic private event'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=(f,draft=form())=>f.service.prepare('0',{action:'create-private',selection:{tokenId:draft.tokenId,wantsFee:false,draft}});
test('private creation charges only the exact stake plus private fee in each token, not publication collateral',async()=>{
 for(const token of [1,2,3]){
  const f=quoteFixture(),q=await creationOptions(f.snapshot,A,token,false,NOW,undefined,{privateMode:true});
  assert.equal(q.depositNano,'0');assert.equal(q.publicationHalfNano,'10');assert.equal(q.feeNano,'8');assert.equal(q.creatorPercent,0);
  const r=creationQuote(q,form(token,B),NOW);assert.equal(r.amountNano,'9007199254740993');
  assert.ok(f.calls.some(([name,input])=>name==='getConfig'&&input.key===String((token-1)*1000+9)));
  assert.ok(!f.calls.some(([name,input])=>name==='getConfig'&&input.key===String((token-1)*1000+4)));
 }
});
test('private stake limits preserve one unit, uint128 boundaries and overflow checks',async()=>{
 const f=quoteFixture();f.state.config[2010]=STAKE;f.state.config[2011]=(BigInt(STAKE)+1n).toString();
 let q=await creationOptions(f.snapshot,A,3,false,NOW,undefined,{privateMode:true});
 for(const stakeNano of [STAKE,f.state.config[2011]])assert.equal(creationQuote(q,{...form(3,B),privateBet:{opponent:B,creatorOutcome:1,stakeNano}},NOW).amountNano,(BigInt(stakeNano)+8n).toString());
 for(const stakeNano of [(BigInt(STAKE)-1n).toString(),(BigInt(STAKE)+2n).toString()])assert.throws(()=>creationQuote(q,{...form(3,B),privateBet:{opponent:B,creatorOutcome:1,stakeNano}},NOW),/BET_LIMIT/);
 f.state.config[2010]='1';f.state.config[2011]='0';f.state.config[2009]='0';f.state.config[2002]=MAX.toString();q=await creationOptions(f.snapshot,A,3,false,NOW,undefined,{privateMode:true});
 assert.equal(creationQuote(q,{...form(3,B),privateBet:{opponent:B,creatorOutcome:1,stakeNano:MAX.toString()}},NOW).amountNano,MAX.toString());
 q.feeNano='1';assert.throws(()=>creationQuote(q,{...form(3,B),privateBet:{opponent:B,creatorOutcome:1,stakeNano:MAX.toString()}},NOW));
});
test('private form requires no creator commission, private category, exact stake and two valid outcomes',()=>{
 const d=form();assert.deepEqual(creationDraft(d),d);
 for(const change of [{wantsFee:true},{category:'other'},{privateBet:null},{privateBet:{...d.privateBet,creatorOutcome:0}},{privateBet:{...d.privateBet,stakeNano:'0'}},{privateBet:{...d.privateBet,stakeNano:'01'}},{privateBet:{...d.privateBet,extra:true}},{privateBet:{...d.privateBet,opponent:' '}},{source:'letters'}])assert.throws(()=>creationDraft({...d,...change}));
});
test('opponent names resolve on the same PM snapshot, own-DApp SDK3 and unnamed addresses are preserved',async()=>{
 const f=await fixture(),r=await prepare(f);assert.equal(r.opponentRef,'Opponent_1');assert.equal(r.draft.privateBet.opponent,B);
 for(const ref of [B,CONFIG.dapp+'::'+B.slice(2),C]){
  const q=await prepare(f,form(3,ref));assert.equal(q.opponentRef,ref);assert.equal(q.draft.privateBet.opponent,ref===C?C:B);
 }
});
test('self, missing name, zero or foreign-DApp opponent is rejected without address substitution',async()=>{
 for(const ref of [A,'Synthetic_1','Unknown_1',ZERO,'f'.repeat(64)+'::'+B.slice(2),'bad/address']){
  const f=await fixture();await assert.rejects(prepare(f,form(3,ref)));assert.equal(f.state.sent,0);
 }
});
test('WASM private signatures bind recipient, chosen side, token, total, dates and private mode',async()=>{
 for(const token_id of [1,2,3])for(const creatorOutcome of [1,2]){
  const d=form(token_id,B);d.privateBet.creatorOutcome=creatorOutcome;
  const creation={token_id,amount_nano:'9007199254740993',draft:d},request={address:A,publicKey:key,eventId:'0',creation,nowMs:NOW*1000+123};
  const u=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(u.hashToSign,32),key),r=run({...request,signature,op:'marketActionAttach'});
  validateOperation({version:1,kind:'private_event_creation',entry:r.entry});assert.equal(r.entry.creation.private_bet.opponent,B);assert.equal(r.entry.creation.private_bet.creator_outcome,creatorOutcome);
  assert.ok(!JSON.stringify(r.entry).includes('Synthetic private'));
  for(const b of [{opponent:C},{creatorOutcome:3-creatorOutcome}])assert.throws(()=>run({...request,creation:{...creation,draft:{...d,privateBet:{...d.privateBet,...b}}},signature,op:'marketActionAttach'}));
  for(const change of [{wantsFee:true},{deadline:NOW+601},{bettingDeadline:NOW+299},{title:'Different title'}])assert.throws(()=>run({...request,creation:{...creation,draft:{...d,...change}},signature,op:'marketActionAttach'}));
  assert.throws(()=>run({...request,creation:{...creation,amount_nano:'1'},signature,op:'marketActionAttach'}));
  const pub={...d,category:'other'};delete pub.privateBet;assert.throws(()=>run({...request,creation:{...creation,draft:pub},signature,op:'marketActionAttach'}));
 }
});
test('private receipt needs both correct event and position, with exact accounting of the paid amount',()=>{
 for(const [name,v]of Object.entries(proofs)){
  if(['no-fee','bad-fee','fee-event','fee-token','duplicate-fee','duplicate-position','position-owner','position-outcome','position-event','pool','owner','private','deadline','duplicate','call-amount','refund-partial','refund-token','refund-preliminary'].includes(name)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const r=run({...v,op:'marketActionReceipt'});assert.equal(r.entry.outcome,['ok','reverse','changed-stake','fee-zero'].includes(name)?'created':['refund','refund-aborted','refund-pm-failed','bounced'].includes(name)?'refunded':name==='wallet-failed'?'rejected':'pending',name);
  validateOperation({version:1,kind:'private_event_creation',entry:r.entry});
 }
 const r=run({...proofs['changed-stake'],op:'marketActionReceipt'});assert.notEqual(r.entry.creation.private_bet.actual_stake_nano,r.entry.creation.private_bet.stake_nano);assert.equal(r.entry.creation.created_event_id,'91');
});
test('private confirmation precedes fresh reads and saves a single intent before POST',async()=>{
 const f=await fixture(),r=await prepare(f);let authorized=0;
 const sent=await f.service.submit(r,password,{onAuthorized(){authorized++;assert.equal(f.state.reads,1);}});
 assert.equal(authorized,1);assert.equal(f.state.reads,2);assert.equal(f.state.sent,1);assert.equal(sent.record.kind,'private_event_creation');assert.equal(sent.record.entry.creation.amount_nano,'9007199254740993');await assert.rejects(prepare(f),/MARKET_PENDING/);
});
test('changed opponent mapping, private fee, limits, publication quote or balance stops signing',async()=>{
 for(const change of [{opponent:C},{opponent:A},{opponent:ZERO},{balance:STAKE},{reserve:'9999999'},{active:'10'},{ban:true},{now:NOW+120}]){
  const f=await fixture(),r=await prepare(f);Object.assign(f.state,change);await assert.rejects(f.service.submit(r,password));assert.equal(f.state.sent,0);
 }
 for(const [k,v]of [[2009,'9'],[2002,'23'],[2010,'2'],[5,'3'],[28,'11']]){const f=await fixture(),r=await prepare(f);f.state.config[k]=v;await assert.rejects(f.service.submit(r,password));assert.equal(f.state.sent,0);}
});
test('storage failure and a lost reply cannot cause a duplicate private invitation',async()=>{
 const f=await fixture(),r=await prepare(f);f.vault.reserveOperation=async()=>{throw new Error('FULL');};await assert.rejects(f.service.submit(r,password),/FULL/);assert.equal(f.state.sent,0);
 const g=await fixture(),r2=await prepare(g),service=new WalletMarketActions({...g.dependencies,send:async()=>{g.state.sent++;throw new Error('LOST');}});
 const sent=await service.submit(r2,password);assert.equal(sent.acceptedByNode,false);g.session.lock();await g.session.unlock(password);g.state.now+=1000;assert.equal((await new WalletMarketActions(g.dependencies).recheck(sent.record.entry.message_id)).entry.outcome,'pending');assert.equal(g.state.sent,1);
});
test('public and private creations in separate tabs share the atomic financial lock',async()=>{
 const f=await fixture(),otherSession=new VaultSession(f.vault);await otherSession.unlock(password);const other=new WalletMarketActions({...f.dependencies,session:otherSession});
 const a=await prepare(f),d=form();delete d.privateBet;d.category='other';const b=await other.prepare('0',{action:'create',selection:{tokenId:3,wantsFee:false,draft:d}});
 const results=await Promise.allSettled([f.service.submit(a,password),other.submit(b,password)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.sent,1);
});
test('recovery saves created invitation and position or waits for full refund credit without resending',async()=>{
 for(const variant of ['ok','changed-stake','refund']){
  const f=await fixture(),v=proofs[variant],row=validateOperation({version:1,kind:'private_event_creation',entry:v.entry});await f.vault.reserveOperation(row,await f.vault.read());let credited=false;
  const service=new WalletMarketActions({...f.dependencies,history:async()=>({message:v.message}),messages:async ids=>ids[0]===row.entry.message_id?[null]:ids[0]===v.calls[0].id?v.calls:credited?v.refunds:[null]});
  const first=await service.recheck(row.entry.message_id);assert.equal(first.entry.outcome,variant==='refund'?'pending':'created');
  if(variant==='refund'){assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,false);credited=true;const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'refunded');assert.throws(()=>validOperationUpdate(done,first));}
  else{assert.equal(first.entry.creation.private_bet.bet_id,'115');assert.equal(first.entry.creation.created_event_id,'91');}
  assert.equal((await f.vault.operationState(A)).blocked,false);assert.equal(f.state.sent,0);
 }
});
test('private metadata cannot be removed or mutated to bypass the ledger',()=>{
 const row={version:1,kind:'private_event_creation',entry:proofs.ok.entry};validateOperation(row);
 for(const change of [r=>r.kind='public_event_creation',r=>r.entry.creation.private_bet=null,r=>r.entry.creation.private_bet.actual_stake_nano='1',r=>r.entry.creation.private_bet.opponent=A]){const bad=structuredClone(row);change(bad);assert.throws(()=>validateOperation(bad));}
 for(const change of [r=>delete r.entry.creation.private_bet,r=>r.entry.creation.private_bet.opponent=C,r=>r.entry.creation.private_bet.creator_outcome=1,r=>r.entry.creation.private_bet.stake_nano='1']){const bad=structuredClone(row);change(bad);if(!bad.entry.creation.private_bet)bad.kind='public_event_creation';assert.throws(()=>validOperationUpdate(row,bad));}
});
test('lock and same-wallet unlock revoke an already authorized private creation',async()=>{
 const f=await fixture(),r=await prepare(f);let finish;f.dependencies.reader.snapshot=()=>new Promise(resolve=>{finish=resolve;});const waiting=f.service.submit(r,password);
 while(!finish)await new Promise(resolve=>setTimeout(resolve,0));f.session.lock();await f.session.unlock(password);finish({balances:{vmshell:MARKET_RESERVE,usdc:'9007199254740993'}});await assert.rejects(waiting);assert.equal(f.state.sent,0);
});

test('App private creation authorizes first and reads one fresh wallet/PM5 context before signing',async()=>{
 const f=await fixture();let auth=0,checked=0;const result=await f.service.submitPrivateCreationFromForm(form(3,B),password,{onAuthorized(){auth++;assert.equal(f.state.reads,0);},validateReview(q){checked++;assert.equal(q.draft.privateBet.opponent,B);assert.equal(q.amountNano,'9007199254740993');assert.equal(q.creatorPercent,0);}});
 assert.equal(auth,1);assert.equal(checked,1);assert.equal(f.state.reads,1);assert.equal(f.state.sent,1);assert.equal(result.record.kind,'private_event_creation');
});
test('App private creation wrong password or changed quote never sends',async()=>{
 const f=await fixture();await assert.rejects(f.service.submitPrivateCreationFromForm(form(3,B),'wrong',{validateReview(){assert.fail();}}),/DECRYPT/);assert.equal(f.state.reads,0);assert.equal(f.state.sent,0);
 await assert.rejects(f.service.submitPrivateCreationFromForm(form(3,B),password,{validateReview(){throw Error('MARKET_REVIEW_CHANGED');}}),/MARKET_REVIEW_CHANGED/);assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
});
