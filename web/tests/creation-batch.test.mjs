import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {batchDrafts,validateCreationBatch} from '../src/core/creation-batch.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const cells=JSON.parse(await readFile(new URL('fixtures/event-creation-batch.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),NOW=1800000000,AMOUNT='9007199254740993',MAX=((1n<<128n)-1n).toString();
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
const form=()=>({title:'Synthetic event',outcomes:['Yes','No'],category:'other',source:'https://example.org/result',conditions:'Synthetic conditions',bettingDeadline:NOW+300,deadline:NOW+600,tokenId:1,wantsFee:true});
async function fixture(){
 const state={now:NOW,active:'0',reserve:'30000000',balance:MAX,balance3:MAX,sent:[],receipts:[],reads:0,accounts:0,signed:0,waits:0,results:{1:'ok',2:'ok',3:'ok'},unknown:false,config:{1:AMOUNT,2:(BigInt(AMOUNT)-8n).toString(),3:'1',4:'8',5:'2',10:'1',11:'0',22:'100',24:'300',25:'700',26:'10',28:'10',29:'1000',30:'300',31:'400',54:'200',55:'64',56:'512',65:'1',66:'2',67:'3',68:'0',69:'0',70:'0',1070:'0',2070:'0'}};
 for(const shift of [1000,2000])for(const k of [1,2,3,4,10,11])state.config[k+shift]=state.config[k];
 const calls=[];const snapshot={async get(name,input={}){calls.push([name,input]);
  if(name==='getCreatorStats')return {reputation:'500',permanentBan:false,tempBanUntil:'0'};
  if(name==='getConfig')return {value0:state.config[input.key]};
  if(name==='activeEventCount')return {activeEventCount:{[A]:state.active}};
  if(name==='getAddressByWalletName')return {value0:A};throw new Error('UNEXPECTED');}};
 const vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));const session=new VaultSession(vault);await session.unlock(password);
 const deps={vault,session,reader:{async snapshot(){state.reads++;return {balances:{vmshell:state.reserve,nackl:state.balance,shell:state.balance,usdc:state.balance3}};}},chain:{call:async r=>{if(r.op==='inspect')return {active:true,codeHash:'d'.repeat(64)};if(r.op==='marketActionAttach')state.signed++;return run(r);}},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>{state.accounts++;return 'synthetic';},snapshot:()=>snapshot,now:()=>state.now*1000+123,pause:async()=>{state.waits++;},history:async()=>null,
 messages:async ids=>ids.map(id=>{if(state.unknown)return null;for(const raw of state.receipts){for(const message of [raw.message,...raw.calls,...raw.refunds])if(message.id===id)return message;}return null;}),
 send:async prepared=>{
  const token=prepared.entry.creation.token_id;state.sent.push(token);assert.ok(state.signed>=3,'all batch signatures prepared before the first irreversible send');
  const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.batch.status,'active');assert.equal(saved.records.find(r=>r.entry.message_id===prepared.entry.message_id).entry.outcome,'pending');
  for(const secret of [phrase,password,prepared.body,'Synthetic conditions','Synthetic event'])assert.ok(!JSON.stringify(saved).includes(secret));
  const raw=cells[`${token}-${state.results[token]}`];assert.equal(prepared.entry.message_id,raw.entry.message_id);
  state.receipts.push(raw);if(state.results[token]==='ok')state.active=String(Number(state.active)+1);return {acceptedByNode:true};
 }};
 return {state,calls,vault,session,deps,service:new WalletMarketActions(deps)};
}
const review=f=>f.service.prepareBatch(form(),[1,2,3]);
const plan=()=>validateCreationBatch({version:1,id:'e'.repeat(64),wallet:A,signer:key,createdAt:NOW,status:'active',reason:null,items:[1,2,3].map(tokenId=>({tokenId,messageId:cells[`${tokenId}-ok`].entry.message_id}))});

test('batch selection is public-only and preserves one shared draft with exact distinct currencies',()=>{
 const d=form(),rows=batchDrafts(d,[3,1]);assert.deepEqual(rows.map(r=>r.tokenId),[3,1]);assert.equal(rows[1].conditions,d.conditions);assert.equal(d.tokenId,1);
 for(const tokens of [[],[1,1],[1,2,3,1],[0],[4],['1']])assert.throws(()=>batchDrafts(d,tokens));
 assert.throws(()=>batchDrafts({...d,category:'private',wantsFee:false,privateBet:{opponent:A,creatorOutcome:1,stakeNano:'1'}},[1,2]));
});
test('all currencies use one immutable PM snapshot and the full network reserve before authorization',async()=>{
 const f=await fixture(),q=await review(f);assert.equal(f.state.accounts,1);assert.equal(f.state.reads,1);assert.equal(q.reserveNano,'30000000');assert.deepEqual(q.quotes.map(r=>r.amountNano),[AMOUNT,AMOUNT,AMOUNT]);
 assert.equal(f.calls.filter(([n])=>n==='activeEventCount').length,1);assert.equal(f.calls.filter(([n,i])=>n==='getConfig'&&i.key==='5').length,1);assert.equal(f.state.signed,0);
});
test('insufficient last-currency funds, combined reserve or active slots prevent any batch send',async()=>{
 for(const change of [{balance3:'1'},{reserve:'29999999'},{active:'8'}]){const f=await fixture();Object.assign(f.state,change);await assert.rejects(review(f));assert.equal(f.state.signed,0);assert.deepEqual(f.state.sent,[]);}
});
test('one authorization signs all events, journals before each POST and proves every separate event',async()=>{
 const f=await fixture(),q=await review(f);let auth=0;
 const result=await f.service.submitBatch(q,password,{onAuthorized(){auth++;assert.equal(f.state.reads,1);}});
 assert.equal(auth,1);assert.deepEqual(f.state.sent,[1,2,3]);assert.equal(result.batch.status,'completed');assert.equal(result.blocked,false);
 assert.deepEqual(result.records.map(r=>r.entry.outcome),['created','created','created']);assert.ok(result.records.every(r=>r.entry.creation.created_event_id==='91'));
 assert.equal((await new WalletTransfers(f.deps).state()).blocked,false);
});
test('one failed/refunded currency is not a rollback of already created events',async()=>{
 for(const outcome of ['refund','wallet-failed']){const f=await fixture();f.state.results[2]=outcome;const r=await f.service.submitBatch(await review(f),password);assert.deepEqual(f.state.sent,[1,2,3]);assert.equal(r.batch.status,'completed');assert.equal(r.records.find(row=>row.entry.creation.token_id===2).entry.outcome,outcome==='refund'?'refunded':'rejected');assert.equal(r.records.filter(row=>row.entry.outcome==='created').length,2);}
});
test('an unknown first result stops other currencies and remains locked through a new session',async()=>{
 const f=await fixture();f.state.unknown=true;const result=await f.service.submitBatch(await review(f),password);assert.deepEqual(f.state.sent,[1]);assert.equal(result.batch.status,'stopped');assert.equal(result.batch.reason,'unconfirmed');assert.equal(result.blocked,true);assert.equal(result.records.length,1);
 f.session.lock();await f.session.unlock(password);const service=new WalletMarketActions(f.deps);await assert.rejects(service.prepareBatch(form(),[2,3]),/MARKET_PENDING/);assert.equal((await service.state()).creationBatches[0].items.length,3);assert.deepEqual(f.state.sent,[1]);
 f.state.unknown=false;const done=await service.recheck(result.records[0].entry.message_id);assert.equal(done.entry.outcome,'created');assert.equal((await service.state()).blocked,false);assert.deepEqual(f.state.sent,[1],'receipt recovery never resumes unsent events');
});
test('a lost POST reply is recovered from its saved proof rather than automatically resent',async()=>{
 const f=await fixture(),send=f.deps.send,service=new WalletMarketActions({...f.deps,send:async p=>{await send(p);throw new Error('LOST');}});
 const r=await service.submitBatch(await review(f),password);assert.equal(r.batch.status,'completed');assert.deepEqual(f.state.sent,[1,2,3]);
});
test('changed last-currency conditions after review stop before all sends and journal reservation',async()=>{
 const f=await fixture(),q=await review(f);f.state.config[2004]='9';await assert.rejects(f.service.submitBatch(q,password),/MARKET_REVIEW_CHANGED/);assert.deepEqual(f.state.sent,[]);assert.equal((await f.vault.operationState(A)).creationBatches,undefined);
});
test('conditions changing after the first event stop the rest without recreating the first',async()=>{
 const f=await fixture(),send=f.deps.send,service=new WalletMarketActions({...f.deps,send:async p=>{const r=await send(p);f.state.config[1004]='9';return r;}});
 const r=await service.submitBatch(await review(f),password);assert.deepEqual(f.state.sent,[1]);assert.equal(r.records[0].entry.outcome,'created');assert.equal(r.batch.reason,'changed');assert.equal(r.blocked,false);
});
test('expiry, close or lock after the first proven event cannot send remaining prepared signatures',async()=>{
 for(const mode of ['expire','close','lock']){const f=await fixture(),q=await review(f),c=new AbortController();
  const promise=f.service.submitBatch(q,password,{signal:c.signal,onProgress:s=>{if(s.records.some(r=>r.entry.outcome==='created')){if(mode==='expire')f.state.now=NOW+121;else if(mode==='close')c.abort();else f.session.lock();}}});
  if(mode==='expire'){const r=await promise;assert.equal(r.batch.reason,'expired');}else await assert.rejects(promise);
  assert.deepEqual(f.state.sent,[1]);const saved=await f.vault.operationState(A);assert.equal(saved.blocked,false);assert.equal(saved.creationBatches[0].status,'stopped');
 }
});
test('wrong password, storage failure and changed encrypted wallet prevent all batch POSTs',async()=>{
 const f=await fixture(),q=await review(f);await assert.rejects(f.service.submitBatch(q,'wrong'),/DECRYPT/);assert.equal(f.state.signed,0);
 f.vault.startCreationBatch=async()=>{throw new Error('FULL');};await assert.rejects(f.service.submitBatch(q,password),/FULL/);assert.deepEqual(f.state.sent,[]);
 const g=await fixture(),r=await review(g);g.vault.reserveOperation=async()=>{throw new Error('FULL');};const stopped=await g.service.submitBatch(r,password);assert.equal(stopped.batch.status,'stopped');assert.deepEqual(g.state.sent,[]);assert.equal(stopped.blocked,false);
 const h=await fixture(),q2=await review(h),start=h.vault.startCreationBatch.bind(h.vault);
 h.vault.startCreationBatch=async(p,expected,options)=>{await h.vault.forget(expected);await h.vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));return start(p,expected,options);};
 await assert.rejects(h.service.submitBatch(q2,password));assert.deepEqual(h.state.sent,[]);
});
test('two tabs can authorize but only one batch owns the wallet and sends each currency once',async()=>{
 const f=await fixture(),session=new VaultSession(f.vault);await session.unlock(password);const service=new WalletMarketActions({...f.deps,session}),a=await review(f),b=await service.prepareBatch(form(),[1,2,3]);
 // Both tabs sign three commands; only the atomic batch reservation may send.
 const rs=await Promise.allSettled([f.service.submitBatch(a,password),service.submitBatch(b,password)]);
 assert.equal(rs.filter(r=>r.status==='fulfilled').length,1);assert.ok(new Set(f.state.sent).size===f.state.sent.length);assert.equal(f.state.sent.length,3);
});
test('orphaned batch recovery cancels only unsent work and never clears a pending payment lock',async()=>{
 const f=await fixture(),p=plan(),encrypted=await f.vault.read();await f.vault.startCreationBatch(p,encrypted);assert.equal((await new WalletTransfers(f.deps).state()).blocked,true);
 const first={version:1,kind:'public_event_creation',entry:cells['1-ok'].entry};await f.vault.reserveOperation(first,encrypted,{batchId:p.id});
 await f.service.cancelCreationBatch(p.id);assert.equal((await f.vault.operationState(A)).blocked,true);await assert.rejects(f.vault.reserveOperation({version:1,kind:'public_event_creation',entry:cells['2-ok'].entry},encrypted,{batchId:p.id}));
 f.state.receipts.push(cells['1-ok']);const r=await f.service.recheck(first.entry.message_id);assert.equal(r.entry.outcome,'created');assert.equal((await f.vault.operationState(A)).blocked,false);assert.deepEqual(f.state.sent,[]);
});
test('another action and an out-of-order or repeated child cannot bypass an active batch reservation',async()=>{
 const f=await fixture(),p=plan(),encrypted=await f.vault.read();await f.vault.startCreationBatch(p,encrypted);
 await assert.rejects(f.service.prepare('0',{action:'create',selection:{tokenId:1,wantsFee:true,draft:form()}}),/MARKET_PENDING/);
 const first={version:1,kind:'public_event_creation',entry:cells['1-ok'].entry},second={version:1,kind:'public_event_creation',entry:cells['2-ok'].entry};
 await assert.rejects(f.vault.reserveOperation(first,encrypted));await assert.rejects(f.vault.reserveOperation(second,encrypted,{batchId:p.id}));
 await f.vault.reserveOperation(first,encrypted,{batchId:p.id});await assert.rejects(f.vault.reserveOperation(first,encrypted,{batchId:p.id}));
});
test('batch records reject duplicate currencies, forged IDs, foreign signer and invalid lifecycle states',async()=>{
 const original=plan();for(const change of [p=>p.items[1].tokenId=1,p=>p.items[1].messageId=p.items[0].messageId,p=>p.items[0].messageId=p.id,p=>p.status='completed',p=>p.reason='done',p=>p.extra=true,p=>p.signer='0'.repeat(64)]){const p=structuredClone(original);change(p);assert.throws(()=>validateCreationBatch(p));}
 const f=await fixture(),p=plan();p.signer='b'.repeat(64);await assert.rejects(f.vault.startCreationBatch(p,await f.vault.read()));
});
test('a cancelled unsent signed command cannot silently migrate into another batch history',async()=>{
 const f=await fixture(),p=plan(),encrypted=await f.vault.read();await f.vault.startCreationBatch(p,encrypted);await f.service.cancelCreationBatch(p.id);
 await assert.rejects(f.vault.startCreationBatch({...p,id:'f'.repeat(64)},encrypted));assert.equal((await f.vault.operationState(A)).creationBatches.length,1);assert.deepEqual(f.state.sent,[]);
});

test('App batch form decrypts before one fresh preflight; next currencies recheck after preceding sends',async()=>{
 const f=await fixture();let authorized=0,validated=0;
 const r=await f.service.submitBatchFromForm(form(),[1,2,3],password,{onAuthorized(){authorized++;assert.equal(f.state.reads,0);assert.equal(f.state.accounts,0);},validateReview(q){validated++;assert.equal(f.state.signed,0);assert.deepEqual(q.tokenIds,[1,2,3]);assert.equal(q.quotes.length,3);}});
 assert.equal(authorized,1);assert.equal(validated,1);assert.equal(r.batch.status,'completed');assert.deepEqual(f.state.sent,[1,2,3]);assert.equal(f.state.reads,3);assert.equal(f.state.accounts,3);
});
test('App batch wrong password reads no network; changed displayed terms stop before signatures and sends',async()=>{
 const f=await fixture();await assert.rejects(f.service.submitBatchFromForm(form(),[1,2,3],'wrong',{validateReview(){assert.fail();}}),/DECRYPT/);assert.equal(f.state.reads,0);assert.equal(f.state.accounts,0);assert.equal(f.state.signed,0);
 await assert.rejects(f.service.submitBatchFromForm(form(),[1,2,3],password,{validateReview(){throw Error('MARKET_REVIEW_CHANGED');}}),/MARKET_REVIEW_CHANGED/);assert.equal(f.state.signed,0);assert.equal(f.state.sent.length,0);
});
test('first currency rechecks if signing/storage takes longer than the 500ms reuse window',async()=>{
 const f=await fixture(),call=f.deps.chain.call;f.deps.chain.call=async request=>{const value=await call(request);if(request.op==='marketActionAttach'&&f.state.signed===3)f.state.now++;return value;};
 const service=new WalletMarketActions(f.deps);await service.submitBatchFromForm(form(),[1,2,3],password,{validateReview(){}});assert.deepEqual(f.state.sent,[1,2,3]);assert.equal(f.state.reads,4);assert.equal(f.state.accounts,4);
});
test('creation balance and PM5 reads begin together after the journal check',async()=>{
 const f=await fixture();let release;const wait=new Promise(resolve=>{release=resolve;});f.deps.reader.snapshot=async()=>{await wait;return {balances:{vmshell:f.state.reserve,nackl:MAX,shell:MAX,usdc:MAX}};};
 const service=new WalletMarketActions(f.deps),pending=service.prepareBatch(form(),[1,2,3]);
 for(let i=0;i<20&&!f.state.accounts;i++)await new Promise(resolve=>setTimeout(resolve,5));assert.equal(f.state.accounts,1);release();await pending;
});
