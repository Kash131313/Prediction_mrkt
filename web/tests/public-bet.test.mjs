import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { BrowserVault, VaultSession } from '../src/core/vault.js';
import { sealWallet, publicKey, signBytes } from '../src/core/wallet-crypto.js';
import { WalletMarketActions, MARKET_RESERVE } from '../src/core/wallet-market-actions.js';
import { WalletTransfers } from '../src/core/wallet-transfers.js';
import { publicBetOptions, publicBetQuote } from '../src/core/public-bet.js';
import { validateOperation, validOperationUpdate } from '../src/core/transfer-model.js';
import { unhex, parseUnits, formatUnits } from '../src/core/bytes.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const fixtures = JSON.parse(await readFile(new URL('fixtures/public-bet.json', import.meta.url)));
const run = request => JSON.parse(execute(JSON.stringify({ ...request, abi: JSON.stringify(contracts.wallet), pmAbi: JSON.stringify(contracts.pm) })));
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', password = 'WebTest123';
const A='0:'+'a'.repeat(64), B='0:'+'b'.repeat(64), AMOUNT='9007199254740993', MAX=(1n<<128n)-1n, NOW=1800000000;
const key=await publicKey(phrase), selection={tokenId:3,amountNano:AMOUNT,outcomeIndex:2};
function quoteFixture() {
  const state={now:NOW,status:'1',creator:B,opponent:B,private:false,published:false,count:'2',end:String(NOW+300),token:'3',
    min:'1',max:'0',fee:'7',creatorFee:'3',pool:'0',publicPool:'0',total:'0',creatorBetSupport:'0',name:'No',title:'Synthetic public event',conditions:'Rules',source:'https://example.org',missing:'',texts:0};
  const snapshot={async get(name,input){
    if(state.missing===name)throw new Error('MISSING');
    const result={getAddressByWalletName:{value0:A},getEventMeta:{status:state.status,creator:state.creator,opponent:state.opponent,isPrivate:state.private,isPublished:state.published,outcomeCount:state.count,creatorFeePercent:state.creatorFee,publicPool:state.publicPool,totalPool:state.total},
      getEventTimingV2:{bettingDeadline:state.end},getEventToken:{value0:state.token},eventConfigs:{eventConfigs:{'73':{minBet:state.min,maxBet:state.max,platformPercent:state.fee}}},
      getOutcomePools:input?.outcomeIndex==='0'?{publicPool:'0',publicBets:state.creatorBetSupport}:{publicPool:state.pool},getOutcomeName:{value0:input?.outcomeIndex==='1'?'Yes':state.name},getEventText:{title:state.title,conditions:state.conditions,sources:state.source}};
    if(!result[name])throw new Error('UNEXPECTED_GETTER');if(name==='getEventText')state.texts++;return structuredClone(result[name]);
  }};
  return {state,snapshot};
}
async function fixture(){
  const f=quoteFixture(),vault=new BrowserVault({indexedDB:new IDBFactory()});
  await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
  const session=new VaultSession(vault);await session.unlock(password);
  Object.assign(f.state,{balance:AMOUNT,reserve:MARKET_RESERVE,reads:0,sent:0});
  const dependencies={vault,session,reader:{async resolveNames(){return new Map();},async snapshot(){f.state.reads++;return {balances:{vmshell:f.state.reserve,nackl:f.state.balance,shell:f.state.balance,usdc:f.state.balance}};}},
    chain:{call:async request=>request.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(request)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=>'synthetic',snapshot:()=>f.snapshot,
    now:()=>f.state.now*1000+123,messages:async()=>[null],history:async()=>null,
    send:async prepared=>{f.state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);
      for(const secret of [phrase,password,prepared.body])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
  return {...f,vault,session,dependencies,service:new WalletMarketActions(dependencies)};
}
const prepare=(f,pick=selection)=>f.service.prepare('73',{action:'bet',selection:pick});
test('public quote matches original limits for all tokens, both outcomes, one unit and unlimited maximum',async()=>{
  const f=quoteFixture();
  for(const tokenId of [1,2,3])for(const outcomeIndex of [1,2]){
    f.state.token=String(tokenId);f.state.min=AMOUNT;f.state.max=(BigInt(AMOUNT)+1n).toString();
    const o=await publicBetOptions(f.snapshot,A,'73',NOW);
    for(const amountNano of [AMOUNT,f.state.max])assert.equal(publicBetQuote(o,{tokenId,outcomeIndex,amountNano}).amountNano,amountNano);
    for(const amountNano of [(BigInt(AMOUNT)-1n).toString(),(BigInt(AMOUNT)+2n).toString()])assert.throws(()=>publicBetQuote(o,{tokenId,outcomeIndex,amountNano}),/BET_LIMIT/);
    f.state.min='1';f.state.max='0';const unlimited=await publicBetOptions(f.snapshot,A,'73',NOW);
    assert.equal(publicBetQuote(unlimited,{tokenId,outcomeIndex,amountNano:MAX.toString()}).amountNano,MAX.toString());
    const decimals=tokenId===3?6:9;assert.equal(parseUnits(formatUnits('1',decimals),decimals),'1');
  }
});
test('creators can stake when supported on a public event, and private restrictions still apply',async()=>{
  for(const change of [{status:'2'},{creator:A},{end:String(NOW)},{end:'0'},{private:true,published:false},
    {private:true,published:true,opponent:A},{private:true,published:true,creator:A,creatorBetSupport:'1'}]){
    const f=quoteFixture();Object.assign(f.state,change);await assert.rejects(publicBetOptions(f.snapshot,A,'73',NOW));assert.equal(f.state.texts,0);
  }
  const f=quoteFixture();Object.assign(f.state,{private:true,published:true});assert.equal((await publicBetOptions(f.snapshot,A,'73',NOW)).tokenId,3);
  const creator=await fixture();Object.assign(creator.state,{creator:A,creatorBetSupport:'1'});
  const review=await prepare(creator);
  await creator.service.submit(review,password);
  assert.equal(creator.state.sent,1);
});
test('missing configuration, currency, outcome, fees and pool overflow fail closed',async()=>{
  for(const change of [{count:'1'},{token:'4'},{min:'0'},{min:'2',max:'1'},{fee:'98'},{creatorFee:'101'},{name:''}]){
    const f=quoteFixture();Object.assign(f.state,change);await assert.rejects(publicBetOptions(f.snapshot,A,'73',NOW));
  }
  for(const missing of ['getEventMeta','getEventTimingV2','getEventToken','eventConfigs','getOutcomeName','getOutcomePools','getEventText']){
    const f=quoteFixture();f.state.missing=missing;await assert.rejects(publicBetOptions(f.snapshot,A,'73',NOW));
  }
  for(const field of ['pool','publicPool','total']){const f=quoteFixture();f.state[field]=MAX.toString();const o=await publicBetOptions(f.snapshot,A,'73',NOW);assert.throws(()=>publicBetQuote(o,selection),/OVERFLOW/);}
  const o=await publicBetOptions(quoteFixture().snapshot,A,'73',NOW);
  for(const bad of [{...selection,tokenId:1},{...selection,outcomeIndex:0},{...selection,outcomeIndex:3},{...selection,amountNano:'0'},{...selection,amountNano:'01'}])assert.throws(()=>publicBetQuote(o,bad));
});
test('WASM signatures bind public method, event, outcome and exact token amount',async()=>{
  for(const token_id of [1,2,3])for(const outcome_index of [1,2]){
    const bet={token_id,amount_nano:AMOUNT,outcome_index,bet_id:null,refund_id:null}, request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,bet};
    const signature=await signBytes(phrase,unhex(run({...request,op:'marketActionPrepare'}).hashToSign,32),key);
    const prepared=run({...request,signature,op:'marketActionAttach'});validateOperation({version:1,kind:'public_bet',entry:prepared.entry});
    for(const change of [{amount_nano:'1'},{outcome_index:3-outcome_index},{token_id:token_id===3?1:3}])assert.throws(()=>run({...request,bet:{...bet,...change},signature,op:'marketActionAttach'}));
    assert.throws(()=>run({...request,bet:undefined,acceptance:bet,signature,op:'marketActionAttach'}));
    assert.throws(()=>run({...request,bet:undefined,signature,op:'marketActionAttach'}));
    assert.throws(()=>run({...request,eventId:'74',signature,op:'marketActionAttach'}));
    assert.throws(()=>run({...request,acceptance:bet,signature,op:'marketActionAttach'}));
  }
});
test('raw public receipts reject substitutions, private signals and partial/unfinalized refunds',()=>{
  for(const [name,f] of Object.entries(fixtures)){
    if(['call-amount','owner','event','outcome','amount','pool','duplicate','unexpected-invitation','refund-preliminary','refund-token','refund-partial','contradiction'].includes(name)){assert.throws(()=>run({...f,op:'marketActionReceipt'}),name);continue;}
    const r=run({...f,op:'marketActionReceipt'});assert.equal(r.entry.outcome,['ok','only-bet'].includes(name)?'accepted':['refund','refund-aborted','refund-pm-failed','bounced'].includes(name)?'refunded':name==='wallet-failed'?'rejected':'pending',name);
  }
});
test('password confirmation precedes fresh reads and exactly one durable public stake',async()=>{
  const f=await fixture(),review=await prepare(f);let authorized=0;
  const r=await f.service.submit(review,password,{onAuthorized(){authorized++;assert.equal(f.state.reads,1);}});
  assert.equal(authorized,1);assert.equal(f.state.reads,2);assert.equal(f.state.sent,1);assert.equal(r.record.kind,'public_bet');assert.equal(r.record.entry.bet.amount_nano,AMOUNT);
  await assert.rejects(prepare(f),/MARKET_PENDING/);
});
test('changes to reviewed terms, state or available balance cancel before signing/submission',async()=>{
  for(const change of [{token:'1'},{min:'2'},{max:AMOUNT},{fee:'8'},{creatorFee:'4'},{end:String(NOW+301)},{name:'Changed'},{title:'Changed'},{conditions:'Changed'},{source:'https://example.org/changed'},
    {status:'3'},{creator:A},{now:NOW+120},{balance:'1'},{reserve:'9999999'},{pool:MAX.toString()}]){
    const f=await fixture(),review=await prepare(f);Object.assign(f.state,change);await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
  }
  const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'),/DECRYPT/);assert.equal(f.state.sent,0);
});
test('pool growth within capacity is allowed and the same user may make another independent stake',async()=>{
  const f=await fixture(),review=await prepare(f);f.state.pool='1';f.state.total='1';f.state.publicPool='1';await f.service.submit(review,password);assert.equal(f.state.sent,1);
  // Terminal history is not a one-stake-per-event restriction.
  const g=await fixture(),row=validateOperation({version:1,kind:'public_bet',entry:fixtures.ok.entry});await g.vault.reserveOperation(row,await g.vault.read());
  const done={...row,entry:run({...fixtures.ok,op:'marketActionReceipt'}).entry};await g.vault.updateOperation(row,done);
  assert.equal((await prepare(g,{...selection,outcomeIndex:1})).outcomeIndex,1);
});
test('two browser tabs cannot send concurrent public stakes',async()=>{
  const f=await fixture(),second=new VaultSession(f.vault);await second.unlock(password);
  const other=new WalletMarketActions({...f.dependencies,session:second}),a=await prepare(f),b=await other.prepare('73',{action:'bet',selection:{...selection,outcomeIndex:1}});
  const results=await Promise.allSettled([f.service.submit(a,password),other.submit(b,password)]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.sent,1);
});
test('a storage failure prevents send, while lost HTTP replies survive lock/unlock without resend',async()=>{
  const f=await fixture(),review=await prepare(f);f.vault.reserveOperation=async()=>{throw new Error('FULL');};await assert.rejects(f.service.submit(review,password),/FULL/);assert.equal(f.state.sent,0);
  const g=await fixture(),review2=await prepare(g),losing=new WalletMarketActions({...g.dependencies,send:async()=>{g.state.sent++;throw new Error('LOST');}});
  const sent=await losing.submit(review2,password);assert.equal(sent.acceptedByNode,false);g.session.lock();await g.session.unlock(password);g.state.now+=1000;
  assert.equal((await new WalletMarketActions(g.dependencies).recheck(sent.record.entry.message_id)).entry.outcome,'pending');assert.equal(g.state.sent,1);
});
test('recovery preserves the PM call and exact refund, unlocking only after credited proof',async()=>{
  for(const variant of ['ok','refund']){
    const f=await fixture(),raw=fixtures[variant],row=validateOperation({version:1,kind:'public_bet',entry:raw.entry});await f.vault.reserveOperation(row,await f.vault.read());let credit=false;
    const service=new WalletMarketActions({...f.dependencies,history:async()=>({message:raw.message}),messages:async ids=>ids[0]===row.entry.message_id?[null]:ids[0]===raw.calls[0].id?raw.calls:credit?raw.refunds:[null]});
    const first=await service.recheck(row.entry.message_id);assert.equal(first.entry.outcome,variant==='ok'?'accepted':'pending');
    if(variant==='ok'){assert.equal(first.entry.bet.bet_id,'91');assert.equal((await f.vault.operationState(A)).blocked,false);}
    else {assert.ok(first.entry.bet.refund_id);assert.equal((await f.vault.operationState(A)).blocked,false);credit=true;const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'refunded');assert.equal((await f.vault.operationState(A)).blocked,false);assert.throws(()=>validOperationUpdate(done,first));}
    assert.equal(f.state.sent,0);
  }
});
test('ledger cannot reinterpret a public stake as an invitation or alter its payment',()=>{
  const row={version:1,kind:'public_bet',entry:fixtures.ok.entry};validateOperation(row);
  for(const change of [r=>r.kind='invitation_acceptance',r=>r.entry.acceptance=r.entry.bet,r=>r.entry.bet=null]){const bad=structuredClone(row);change(bad);assert.throws(()=>validateOperation(bad));}
  for(const change of [e=>e.bet.amount_nano='1',e=>e.bet.token_id=1,e=>e.bet.outcome_index=1]){const next=structuredClone(row);change(next.entry);assert.throws(()=>validOperationUpdate(row,next));}
});
test('sender-executed stake permits transfer but not another market action; unknown transfer still blocks payment',async()=>{
  const f=await fixture(),row=validateOperation({version:1,kind:'public_bet',entry:fixtures.ok.entry});await f.vault.reserveOperation(row,await f.vault.read());
  const progress=run({...fixtures.ok,calls:[],refunds:[],op:'marketActionReceipt'}).entry;await f.vault.updateOperation(row,{...row,entry:progress});
  assert.equal(progress.execution,true);assert.equal((await f.service.state()).blocked,false);
  const transfers=new WalletTransfers(f.dependencies);assert.deepEqual((await transfers.state()).records,[]);
  await assert.rejects(f.service.prepare('73',{action:'bet',selection:{tokenId:3,outcomeIndex:0,amountNano:'1'}}),/MARKET_PENDING/);
  const g=await fixture(),transfer={version:1,kind:'transfer',entry:{message_id:'1'.repeat(64),body_hash:'2'.repeat(64),signer:key,wallet:A,recipients:[B],token:'USDC',amount_each_nano:'1',batch_mode:false,
    expires_at:NOW+180,created_at:NOW,execution:null,progress:[{address:B,message_id:null,status:'pending'}],outcome:'pending'}};
  await g.vault.reserveOperation(transfer,await g.vault.read());await assert.rejects(prepare(g),/MARKET_PENDING/);assert.equal(g.state.sent,0);
});
test('preliminary, wrong-hash or altered raw transactions cannot confirm a public stake',()=>{
  for(const change of [v=>v.message.dst_transaction.status_name='Preliminary',v=>v.calls[0].dst_transaction.status_name='Preliminary',
    v=>v.message.dst_transaction.id='f'.repeat(64),v=>v.calls[0].id='f'.repeat(64),v=>v.entry.bet.outcome_index=1]){
    const v=structuredClone(fixtures.ok);change(v);assert.throws(()=>run({...v,op:'marketActionReceipt'}));
  }
});
test('lock followed by same-wallet unlock revokes a late public stake preparation',async()=>{
  const f=await fixture(),review=await prepare(f);let finish;f.dependencies.reader.snapshot=()=>new Promise(resolve=>{finish=resolve;});
  const waiting=f.service.submit(review,password);while(!finish)await new Promise(resolve=>setTimeout(resolve,0));f.session.lock();await f.session.unlock(password);
  finish({balances:{vmshell:MARKET_RESERVE,usdc:AMOUNT}});await assert.rejects(waiting);assert.equal(f.state.sent,0);
});
