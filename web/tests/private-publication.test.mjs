import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {publicationQuote} from '../src/core/private-publication.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/private-publication.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),NOW=1800000000,AMOUNT='9007199254740993',MAX=(1n<<128n)-1n;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
function quoteFixture(){
 const state={now:NOW,creator:A,opponent:B,private:true,accepted:true,published:false,status:'1',mine:false,other:false,deposit:(BigInt(AMOUNT)*2n+1n).toString(),end:String(NOW+300),token:'3',title:'Synthetic private bet',conditions:'Original rules',source:'https://example.org/result',missing:'',texts:0};
 const calls=[];const snapshot={async get(name,input){calls.push([name,input]);if(name===state.missing)throw new Error('MISSING');
  if(name==='getAddressByWalletName')return {value0:A};
  if(name==='events')return {events:{'73':{creator:state.creator,opponent:state.opponent,isPrivate:state.private,inviteAccepted:state.accepted,isPublished:state.published,status:state.status,creatorPublicationApproved:state.mine,opponentPublicationApproved:state.other,requiredPublicDeposit:state.deposit}}};
  if(name==='getEventTimingV2')return {bettingDeadline:state.end};
  if(name==='getEventToken')return {value0:state.token};
  if(name==='getEventText'){state.texts++;return {title:state.title,conditions:state.conditions,sources:state.source};}
  throw new Error('UNEXPECTED_GETTER');}};
 return {state,snapshot,calls};
}
async function fixture(){
 const f=quoteFixture(),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);Object.assign(f.state,{reads:0,sent:0,balance:AMOUNT,reserve:MARKET_RESERVE});
 const dependencies={vault,session,reader:{async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:f.state.balance,shell:f.state.balance,usdc:f.state.balance}};}},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Original rules'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=f=>f.service.prepare('73',{action:'publish'});

test('publication uses stored half-deposit for both roles and all currencies, including odd/max uint128',async()=>{
 for(const token of ['1','2','3'])for(const wallet of [A,B])for(const deposit of ['2','3',(BigInt(AMOUNT)*2n+1n).toString(),MAX.toString()]){
  const f=quoteFixture();Object.assign(f.state,{token,deposit});const q=await publicationQuote(f.snapshot,wallet,'73',NOW);
  assert.equal(q.amountNano,(BigInt(deposit)/2n).toString());assert.equal(q.tokenId,Number(token));assert.equal(q.otherApproved,false);
  assert.ok(!f.calls.some(([name])=>name==='getConfig'),'new creator rating must not reprice stored deposit');
 }
});
test('wrong participant, unaccepted/closed/published state and zero deposit fail before reading private text',async()=>{
 for(const change of [{creator:C},{opponent:A},{private:false},{accepted:false},{published:true},{mine:true},{status:'2'},{status:'3'},{status:'5'},{end:String(NOW)},{end:'0'},{deposit:'0'},{deposit:'1'},{other:'false'}]){
  const f=quoteFixture();Object.assign(f.state,change);await assert.rejects(publicationQuote(f.snapshot,A,'73',NOW));assert.equal(f.state.texts,0);
 }
 for(const missing of ['events','getEventTimingV2','getEventToken','getEventText']){const f=quoteFixture();f.state.missing=missing;await assert.rejects(publicationQuote(f.snapshot,A,'73',NOW));}
});
test('publication signs fixed method, event, currency and exact deposit; other action signatures cannot substitute',async()=>{
 for(const token_id of [1,2,3]){
  const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,publication:{token_id,amount_nano:AMOUNT,refund_id:null,published:null}};
  const unsigned=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(unsigned.hashToSign,32),key);
  const prepared=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:'private_publication',entry:prepared.entry});
  for(const change of [{amount_nano:'1'},{token_id:token_id===3?1:3}])assert.throws(()=>run({...request,publication:{...request.publication,...change},signature,op:'marketActionAttach'}));
  assert.throws(()=>run({...request,eventId:'74',signature,op:'marketActionAttach'}));
  assert.throws(()=>run({...request,publication:undefined,signature,op:'marketActionAttach'}));
 }
});
test('raw publication proof distinguishes first/second consent and requires full finalized refund credit',()=>{
 for(const [name,v]of Object.entries(fixtures)){
  if(['call-amount','wrong-event','duplicate-published','unknown-signal','refund-token','refund-partial','refund-preliminary','refund-published','refund-sync-preliminary'].includes(name)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const r=run({...v,op:'marketActionReceipt'});assert.equal(r.entry.outcome,['first','second','native-service'].includes(name)?'approved':name==='wallet-failed'?'rejected':['refund','refund-aborted','refund-pm-failed','bounced','refund-sync','refund-sync-trace'].includes(name)?'refunded':'pending',name);
  if(r.entry.outcome==='approved')assert.equal(r.entry.publication.published,name==='second');validateOperation({version:1,kind:'private_publication',entry:r.entry});
 }
 const r=run({...fixtures['refund-sync'],refunds:[],op:'marketActionReceipt'});assert.equal(r.entry.outcome,'pending');assert.equal(r.follow.length,2);
});
test('publication removes password before fresh reads and persists a single request before POST',async()=>{
 const f=await fixture(),review=await prepare(f);let authorized=0;
 const r=await f.service.submit(review,password,{onAuthorized(){authorized++;assert.equal(f.state.reads,1);}});
 assert.equal(authorized,1);assert.equal(f.state.reads,2);assert.equal(f.state.sent,1);assert.equal(r.record.kind,'private_publication');assert.equal(r.record.entry.publication.amount_nano,AMOUNT);
 assert.equal((await new WalletTransfers(f.dependencies).state()).blocked,true);await assert.rejects(prepare(f),/MARKET_PENDING/);
});
test('changed deposit, currency, identity, own consent, deadline or text cannot be paid after review',async()=>{
 for(const change of [{deposit:'2'},{token:'2'},{creator:C,opponent:A},{mine:true},{end:String(NOW+301)},{title:'Changed'},{conditions:'Changed'},{source:'https://example.org/changed'},{published:true},{now:NOW+120},{reserve:'9999999'},{balance:'1'}]){
  const f=await fixture(),review=await prepare(f);Object.assign(f.state,change);await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
 }
});
test('other participant consent can arrive concurrently without duplicating or repricing our payment',async()=>{
 const f=await fixture(),review=await prepare(f);f.state.other=true;await f.service.submit(review,password);assert.equal(f.state.sent,1);
});
test('wrong password or unavailable durable storage prevents sending; lost response preserves pending request',async()=>{
 const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'),/DECRYPT/);assert.equal(f.state.sent,0);
 f.vault.reserveOperation=async()=>{throw new Error('FULL');};await assert.rejects(f.service.submit(review,password),/FULL/);assert.equal(f.state.sent,0);
 const g=await fixture(),r=await prepare(g),service=new WalletMarketActions({...g.dependencies,send:async()=>{g.state.sent++;throw new Error('LOST');}});
 const saved=await service.submit(r,password);assert.equal(saved.acceptedByNode,false);g.session.lock();await g.session.unlock(password);g.state.now+=1000;
 assert.equal((await new WalletMarketActions(g.dependencies).recheck(saved.record.entry.message_id)).entry.outcome,'pending');assert.equal(g.state.sent,1);await assert.rejects(prepare(g),/MARKET_PENDING/);
});
test('two publication tabs share one atomic wallet lock',async()=>{
 const f=await fixture(),session=new VaultSession(f.vault);await session.unlock(password);const other=new WalletMarketActions({...f.dependencies,session});
 const a=await prepare(f),b=await other.prepare('73',{action:'publish'}),rs=await Promise.allSettled([f.service.submit(a,password),other.submit(b,password)]);
 assert.equal(rs.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.sent,1);
});
test('history recovery proves both publication phases without resending or using current flags',async()=>{
 for(const phase of ['first','second']){
  const f=await fixture(),raw=fixtures[phase],row=validateOperation({version:1,kind:'private_publication',entry:raw.entry});await f.vault.reserveOperation(row,await f.vault.read());
  const service=new WalletMarketActions({...f.dependencies,history:async()=>({message:raw.message}),messages:async ids=>ids[0]===raw.calls[0].id?raw.calls:[null]});
  const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'approved');assert.equal(done.entry.publication.published,phase==='second');assert.equal((await f.vault.operationState(A)).blocked,false);assert.equal(f.state.sent,0);
 }
});
test('sync refunds wait for every associated credit; one delivered refund cannot hide an undelivered auxiliary payment',async()=>{
 const f=await fixture(),raw=fixtures['refund-sync'],row=validateOperation({version:1,kind:'private_publication',entry:raw.entry});await f.vault.reserveOperation(row,await f.vault.read());let all=false;
 const service=new WalletMarketActions({...f.dependencies,history:async()=>({message:raw.message}),messages:async ids=>ids[0]===raw.calls[0].id?raw.calls:ids.map(id=>raw.refunds.find((r,i)=>r.id===id&&(all||i===0))||null)});
 const pending=await service.recheck(row.entry.message_id);assert.equal(pending.entry.outcome,'pending');assert.equal((await f.vault.operationState(A)).blocked,false);
 all=true;const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'refunded');assert.equal((await f.vault.operationState(A)).blocked,false);assert.equal(f.state.sent,0);assert.throws(()=>validOperationUpdate(done,pending));
});
test('publication journal rejects mixed action, tampered payment and orphaned approval/refund',()=>{
 const row={version:1,kind:'private_publication',entry:fixtures.first.entry};validateOperation(row);
 for(const change of [r=>r.kind='invitation_rejection',r=>r.entry.publication=null,r=>r.entry.publication.published=false,r=>r.entry.publication.refund_id='b'.repeat(64),r=>{r.entry.outcome='rejected';r.entry.execution=true;r.entry.call_id='b'.repeat(64);},r=>r.entry.acceptance={token_id:3,amount_nano:'1',outcome_index:1,bet_id:null,refund_id:null}]){const bad=structuredClone(row);change(bad);assert.throws(()=>validateOperation(bad));}
 for(const change of [r=>r.entry.publication.amount_nano='1',r=>r.entry.publication.token_id=1,r=>r.entry.event_id='74']){const bad=structuredClone(row);change(bad);assert.throws(()=>validOperationUpdate(row,bad));}
});
test('publication recovery batches more than 100 related credits within the network reader limit',async()=>{
 const f=await fixture(),raw=fixtures.refund,row=validateOperation({version:1,kind:'private_publication',entry:raw.entry});await f.vault.reserveOperation(row,await f.vault.read());
 const ids=Array.from({length:101},(_,i)=>(1000+i).toString(16).padStart(64,'0')),sizes=[];
 const service=new WalletMarketActions({...f.dependencies,chain:{call:async r=>{
  if(r.op!=='marketActionReceipt')throw new Error('UNEXPECTED');
  const entry={...row.entry,execution:true,call_id:raw.calls[0].id,publication:{...row.entry.publication,refund_id:raw.refunds[0].id}};
  return {entry,follow:r.calls.length?ids:[raw.calls[0].id]};
 }},messages:async requested=>{
  assert.ok(requested.length<=100);sizes.push(requested.length);
  if(requested[0]===row.entry.message_id)return [raw.message];if(requested[0]===raw.calls[0].id)return raw.calls;
  return requested.map(id=>({id}));
 }});
 const r=await service.recheck(row.entry.message_id);assert.equal(r.entry.outcome,'pending');assert.deepEqual(sizes,[1,1,100,1]);assert.equal(f.state.sent,0);
});
test('locking and unlocking same wallet revokes a late publication review',async()=>{
 const f=await fixture();let finish;const service=new WalletMarketActions({...f.dependencies,reader:{snapshot:()=>new Promise(resolve=>finish=resolve)}}),pending=service.prepare('73',{action:'publish'});
 while(!finish)await new Promise(resolve=>setTimeout(resolve,0));f.session.lock();await f.session.unlock(password);finish({balances:{vmshell:MARKET_RESERVE,usdc:AMOUNT}});await assert.rejects(pending);assert.equal(f.state.sent,0);
});
