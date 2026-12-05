import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {creationOptions,creationQuote,creationDraft,resultSource} from '../src/core/event-creation.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const fixtures=JSON.parse(await readFile(new URL('fixtures/event-creation.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),NOW=1800000000,MAX=(1n<<128n)-1n;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase);
const form=(tokenId=3)=>({title:'Synthetic event',outcomes:['Yes','No'],category:'other',source:'https://example.org/result',conditions:'Synthetic conditions',bettingDeadline:NOW+300,deadline:NOW+600,tokenId,wantsFee:true});
function quoteFixture(){
 const state={now:NOW,reputation:'500',ban:false,until:'0',active:'0',missing:'',config:{1:'30',2:'20',3:'10',4:'8',5:'2',10:'1',11:'0',22:'100',24:'300',25:'700',26:'10',28:'10',29:'1000',30:'300',31:'400',54:'200',55:'64',56:'512',65:'1',66:'2',67:'3',68:'0',69:'0',70:'0',1070:'0',2070:'0'}};
 for(const shift of [1000,2000])for(const k of [1,2,3,4,10,11])state.config[k+shift]=state.config[k];
 const calls=[];const snapshot={async get(name,input){calls.push([name,input]);if(name===state.missing)throw new Error('MISSING');
  if(name==='getCreatorStats')return {reputation:state.reputation,permanentBan:state.ban,tempBanUntil:state.until};
  if(name==='getConfig'){if(!Object.hasOwn(state.config,input.key))throw new Error('MISSING_CONFIG');return {value0:state.config[input.key]};}
  if(name==='activeEventCount')return {activeEventCount:state.active===null?{}:{[A]:state.active}};
  if(name==='getAddressByWalletName')return {value0:A};throw new Error('UNEXPECTED_GETTER');}};
 return {state,snapshot,calls};
}
async function fixture(){
 const f=quoteFixture(),vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);Object.assign(f.state,{reads:0,sent:0,balance:'9007199254740993',reserve:MARKET_RESERVE});
 const dependencies={vault,session,reader:{async resolveNames(){return new Map();},async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:f.state.balance,shell:f.state.balance,usdc:f.state.balance}};}},
 chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
 send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body,'Synthetic conditions','Synthetic event'])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=(f,draft=form())=>f.service.prepare('0',{action:'create',selection:{tokenId:draft.tokenId,wantsFee:draft.wantsFee,draft}});
test('creation fees and creator commission follow all token offsets and reputation boundaries',async()=>{
 for(const token of [1,2,3])for(const [rating,deposit,creator] of [[299,'30',1],[300,'20',2],[699,'20',2],[700,'10',3]]){
  const f=quoteFixture();f.state.reputation=String(rating);const q=await creationOptions(f.snapshot,A,token,true,NOW);
  assert.equal(q.depositNano,deposit);assert.equal(q.feeNano,'8');assert.equal(q.creatorPercent,creator);assert.equal(q.amountNano,(BigInt(deposit)+8n).toString());
  assert.ok(f.calls.some(([n,i])=>n==='getConfig'&&i.key===String((token-1)*1000+4)));
  assert.equal((await creationOptions(f.snapshot,A,token,false,NOW)).creatorPercent,0);
 }
 // Даймонд (10.11.2026): свой залог и комиссия, пока не заданы — как у Золота; порог 0 — ранг выключен.
 for(const [rating,diamond,dep,fee,deposit,creator] of [[950,'0','5','4','10',3],[950,'900','5','4','5',4],[899,'900','5','4','10',3],[950,'900','0','0','10',3]]){
  const f=quoteFixture();Object.assign(f.state.config,{68:diamond,69:fee,70:dep});f.state.reputation=String(rating);
  const q=await creationOptions(f.snapshot,A,1,true,NOW);assert.equal(q.depositNano,deposit,'deposit '+rating+'/'+diamond);assert.equal(q.creatorPercent,creator,'fee '+rating+'/'+diamond);
 }
});
test('bans, rating, active count, missing or invalid configuration never use guessed creation prices',async()=>{
 for(const change of [{ban:true},{until:String(NOW+1)},{reputation:'99'},{active:'10'}]){const f=quoteFixture();Object.assign(f.state,change);await assert.rejects(creationOptions(f.snapshot,A,3,true,NOW));}
 for(const [k,v]of [[2010,'0'],[2011,'0'],[5,'99'],[28,'0'],[29,'1'],[30,'0'],[2002,MAX.toString()]]){const f=quoteFixture();f.state.config[k]=v;if(k===2011){f.state.config[2010]='2';f.state.config[2011]='1';}await assert.rejects(creationOptions(f.snapshot,A,3,true,NOW));}
 for(const missing of ['getCreatorStats','getConfig','activeEventCount']){const f=quoteFixture();f.state.missing=missing;await assert.rejects(creationOptions(f.snapshot,A,3,true,NOW));}
 const f=quoteFixture();f.state.active=null;assert.equal((await creationOptions(f.snapshot,A,3,true,NOW)).amountNano,'28');
});
test('public draft preserves English, URL, two outcomes and UTC deadline rules',async()=>{
 const d=form();assert.deepEqual(creationDraft(d),d);assert.equal(resultSource('HTTPS://example.org/result'),true);
 for(const value of ['letters','javascript:alert(1)','https://user:pass@example.org','https://example.org/a b','https://example.org/%zz','https:\\example.org','https:///'])assert.equal(resultSource(value),false,value);
 for(const change of [{title:'Test'},{title:'Событие'},{outcomes:['Yes','Yes']},{outcomes:['Yes','Нет']},{conditions:''},{conditions:'Правило'},{source:'https://пример.ru/result'},{title:'Final Ελλάδα'},{conditions:'Winner 中国'},{source:'letters'},{category:'private'},{deadline:NOW+300},{tokenId:4},{wantsFee:1},{extra:true}])assert.throws(()=>creationDraft({...d,...change}));
 const q=await creationOptions(quoteFixture().snapshot,A,3,true,NOW);
 for(const change of [{bettingDeadline:NOW},{deadline:NOW+1001},{deadline:NOW+9,bettingDeadline:NOW+1}])assert.throws(()=>creationQuote(q,{...d,...change},NOW));
 assert.equal(creationQuote(q,{...d,bettingDeadline:NOW+1,deadline:NOW+10},NOW).amountNano,'28');
 q.lengths.title=5;assert.throws(()=>creationQuote(q,d,NOW));
});
const OWNER_RULE='Outcome “Yes” wins if Max Verstappen is listed as the official race winner of the 2026 Formula 1 Etihad Airways Abu Dhabi Grand Prix.\nOtherwise outcome “No” wins.\nThe result is determined solely by the official race classification published by Formula 1 (after any post-race penalties or protests have been resolved).';
test('only letters must be Latin: quotes, symbols, emoji, accents and line breaks are allowed in every field',async()=>{
 const d=form();
 for(const change of [{conditions:OWNER_RULE},{title:'Will Pérez win — “yes” or ‘no’? … \u{1F3CE}️ 50% & #1'},{outcomes:['Yes ✅','No ❌']},{conditions:'Line 1\n\tLine 2: °C € § № «»'},{source:'https://example.org/été?q=1'}])assert.deepEqual(creationDraft({...d,...change}),{...d,...change},JSON.stringify(change));
 const q=await creationOptions(quoteFixture().snapshot,A,3,true,NOW);
 assert.ok(creationQuote(q,{...d,conditions:OWNER_RULE},NOW));
 q.lengths.conditions=[...OWNER_RULE].length;assert.ok(creationQuote(q,{...d,conditions:OWNER_RULE},NOW),'length counts characters like the contract');q.lengths.conditions-=1;assert.throws(()=>creationQuote(q,{...d,conditions:OWNER_RULE},NOW));
});
test('creation amounts retain uint128 units including zero configuration and overflow',async()=>{
 const f=quoteFixture();f.state.config[2002]='9007199254740993';f.state.config[2004]='1';assert.equal((await creationOptions(f.snapshot,A,3,true,NOW)).amountNano,'9007199254740994');
 f.state.config[2002]='0';f.state.config[2004]='0';assert.equal((await creationOptions(f.snapshot,A,3,true,NOW)).amountNano,'0');
 f.state.config[2002]=MAX.toString();f.state.config[2004]='1';await assert.rejects(creationOptions(f.snapshot,A,3,true,NOW));
});
test('real WASM creation signatures bind every field, currency and amount without storing public draft text',async()=>{
 for(const token_id of [1,2,3]){
  const creation={token_id,amount_nano:'9007199254740993',draft:form(token_id)},request={address:A,publicKey:key,eventId:'0',creation,nowMs:NOW*1000+123};
  assert.ok(run({...request,creation:{...creation,draft:{...creation.draft,source:'HTTPS://example.org/result'}},op:'marketActionPrepare'}).hashToSign);
  const unsigned=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(unsigned.hashToSign,32),key),prepared=run({...request,signature,op:'marketActionAttach'});
  validateOperation({version:1,kind:'public_event_creation',entry:prepared.entry});assert.equal(prepared.entry.creation.payload_hash,unsigned.payloadHash);assert.ok(!JSON.stringify(prepared.entry).includes('Synthetic'));
  for(const change of [{title:'Changed title'},{outcomes:['No','Yes']},{category:'crypto'},{source:'https://example.org/changed'},{conditions:'Changed rules'},{wantsFee:false},{deadline:NOW+601},{bettingDeadline:NOW+299}])assert.throws(()=>run({...request,creation:{...creation,draft:{...creation.draft,...change}},signature,op:'marketActionAttach'}));
  assert.throws(()=>run({...request,creation:{...creation,amount_nano:'1'},signature,op:'marketActionAttach'}));
  assert.throws(()=>run({...request,creation:undefined,eventId:'73',signature,op:'marketActionAttach'}));
 }
});
test('real WASM accepts the owner rule with typographic quotes and line breaks, rejects other alphabets',()=>{
 const creation={token_id:1,amount_nano:'1',draft:{...form(1),conditions:OWNER_RULE,title:'Will Pérez win — “yes”? \u{1F3CE}️'}},request={address:A,publicKey:key,eventId:'0',creation,nowMs:NOW*1000+123,op:'marketActionPrepare'};
 assert.ok(run(request).hashToSign);
 for(const change of [{conditions:'Правило'},{title:'Final Ελλάδα'},{outcomes:['Yes','Да']}])assert.throws(()=>run({...request,creation:{...creation,draft:{...creation.draft,...change}}}),/INVALID_CREATION_DRAFT/);
});
test('raw creation proof rejects wrong owner/private/deadline, duplicates and incomplete refunds',()=>{
 for(const [name,v]of Object.entries(fixtures)){
  if(['call-amount','owner','deadline','private','zero-id','duplicate','unexpected-invitation','refund-preliminary','refund-token','refund-partial','contradiction'].includes(name)){assert.throws(()=>run({...v,op:'marketActionReceipt'}),name);continue;}
  const r=run({...v,op:'marketActionReceipt'});assert.equal(r.entry.outcome,['ok','fee-trace','zero-ok','excess','all-excess'].includes(name)?'created':['refund','refund-aborted','refund-pm-failed','bounced'].includes(name)?'refunded':['wallet-failed','zero-rejected','zero-pm-failed'].includes(name)?'rejected':'pending',name);
  validateOperation({version:1,kind:'public_event_creation',entry:r.entry});
 }
 const v=structuredClone(fixtures.ok);v.entry.creation.payload_hash='f'.repeat(64);assert.throws(()=>run({...v,op:'marketActionReceipt'}));
});
test('creation closes password before fresh reads and saves one command before its only POST',async()=>{
 const f=await fixture(),review=await prepare(f);let authorized=0;const r=await f.service.submit(review,password,{onAuthorized(){authorized++;assert.equal(f.state.reads,1);}});
 assert.equal(authorized,1);assert.equal(f.state.reads,2);assert.equal(f.state.sent,1);assert.equal(r.record.kind,'public_event_creation');assert.equal(r.record.entry.creation.amount_nano,'28');
 await assert.rejects(prepare(f),/MARKET_PENDING/);const transfers=new WalletTransfers(f.dependencies);assert.equal((await transfers.state()).blocked,true);
});
test('changed deposit/fee split, deadlines, commission or limits halt creation before send',async()=>{
 for(const [key,value]of [[2002,'19'],[2004,'9'],[66,'3'],[5,'3'],[2010,'2'],[2011,'100'],[28,'11'],[30,'299']]){
  const f=await fixture(),review=await prepare(f);f.state.config[key]=value;if(key===2002)f.state.config[2004]='9';
  await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
 }
 for(const change of [{ban:true},{active:'10'},{reserve:'9999999'},{balance:'27'},{now:NOW+120}]){const f=await fixture(),r=await prepare(f);Object.assign(f.state,change);await assert.rejects(f.service.submit(r,password));assert.equal(f.state.sent,0);}
});
test('storage failure, wrong password and two-tab race cannot produce duplicate creation',async()=>{
 const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'),/DECRYPT/);assert.equal(f.state.sent,0);
 f.vault.reserveOperation=async()=>{throw new Error('FULL');};await assert.rejects(f.service.submit(review,password),/FULL/);assert.equal(f.state.sent,0);
 const g=await fixture(),second=new VaultSession(g.vault);await second.unlock(password);const other=new WalletMarketActions({...g.dependencies,session:second});
 const a=await prepare(g),b=await other.prepare('0',{action:'create',selection:{tokenId:3,wantsFee:true,draft:form()}}),rs=await Promise.allSettled([g.service.submit(a,password),other.submit(b,password)]);assert.equal(rs.filter(r=>r.status==='fulfilled').length,1);assert.equal(g.state.sent,1);
});
test('lost HTTP acknowledgement survives a new session without creating again',async()=>{
 const f=await fixture(),review=await prepare(f),service=new WalletMarketActions({...f.dependencies,send:async()=>{f.state.sent++;throw new Error('LOST');}});
 const r=await service.submit(review,password);assert.equal(r.acceptedByNode,false);f.session.lock();await f.session.unlock(password);f.state.now+=1000;
 const reopened=new WalletMarketActions(f.dependencies);assert.equal((await reopened.recheck(r.record.entry.message_id)).entry.outcome,'pending');await assert.rejects(prepare(f),/MARKET_PENDING/);assert.equal(f.state.sent,1);
});
test('creation history recovers its actual event ID or credited refund, never global nextEventId',async()=>{
 for(const variant of ['ok','refund']){
  const f=await fixture(),v=fixtures[variant],row=validateOperation({version:1,kind:'public_event_creation',entry:v.entry});await f.vault.reserveOperation(row,await f.vault.read());let credit=false;
  const service=new WalletMarketActions({...f.dependencies,history:async()=>({message:v.message}),messages:async ids=>ids[0]===row.entry.message_id?[null]:ids[0]===v.calls[0].id?v.calls:credit?v.refunds:[null]});
  const first=await service.recheck(row.entry.message_id);assert.equal(first.entry.outcome,variant==='ok'?'created':'pending');
  if(variant==='ok'){assert.equal(first.entry.creation.created_event_id,'91');assert.equal((await f.vault.operationState(A)).blocked,false);}
  else{assert.ok(first.entry.creation.refund_id);assert.equal((await f.vault.operationState(A)).blocked,false);credit=true;const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'refunded');assert.equal((await f.vault.operationState(A)).blocked,false);assert.throws(()=>validOperationUpdate(done,first));}
  assert.equal(f.state.sent,0);
 }
});
test('creation cannot bypass the common ledger by changing action or digest',()=>{
 const row={version:1,kind:'public_event_creation',entry:fixtures.ok.entry};validateOperation(row);
 for(const change of [r=>r.kind='public_bet',r=>r.entry.event_id='73',r=>r.entry.creation=null,r=>r.entry.bet={...r.entry.creation}]){const bad=structuredClone(row);change(bad);assert.throws(()=>validateOperation(bad));}
 for(const field of ['payload_hash','amount_nano','deadline']){const bad=structuredClone(row);bad.entry.creation[field]=field==='payload_hash'?'f'.repeat(64):field==='deadline'?NOW+601:'1';assert.throws(()=>validOperationUpdate(row,bad));}
});
test('locking revokes a late creation even after unlocking the same wallet',async()=>{
 const f=await fixture(),r=await prepare(f);let finish;f.dependencies.reader.snapshot=()=>new Promise(resolve=>{finish=resolve;});const waiting=f.service.submit(r,password);
 while(!finish)await new Promise(resolve=>setTimeout(resolve,0));f.session.lock();await f.session.unlock(password);finish({balances:{vmshell:MARKET_RESERVE,usdc:'28'}});await assert.rejects(waiting);assert.equal(f.state.sent,0);
});
