import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { BrowserVault, VaultSession } from '../src/core/vault.js';
import { sealWallet, publicKey, signBytes } from '../src/core/wallet-crypto.js';
import { WalletMarketActions, MARKET_RESERVE } from '../src/core/wallet-market-actions.js';
import { acceptanceQuote } from '../src/core/invitation-acceptance.js';
import { validateMarketAction } from '../src/core/market-action-model.js';
import { validateOperation, validOperationUpdate } from '../src/core/transfer-model.js';
import { unhex } from '../src/core/bytes.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const fixtures = JSON.parse(await readFile(new URL('fixtures/invitation-acceptance.json', import.meta.url)));
const run = request => JSON.parse(execute(JSON.stringify({ ...request, abi: JSON.stringify(contracts.wallet), pmAbi: JSON.stringify(contracts.pm) })));
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', password = 'WebTest123';
const A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64), AMOUNT = '9007199254740993', NOW = 1_800_000_000;
const key = await publicKey(phrase);
function quoteFixture() {
  const state = { now: NOW, private: true, published: false, accepted: false, status: '2', opponent: A, creator: B,
    amount: AMOUNT, total: AMOUNT, outcome: '2', creatorOutcome: '1', count: '2', token: '3', pool: '0', fee: '7', end: String(NOW+300),
    name: 'No', title: 'Synthetic invitation', conditions: 'Rules', source: 'https://example.org/result', missing: '', texts: 0 };
  const calls = [];
  const snapshot = { async get(name, input) {
    calls.push([name,input]); if (state.missing === name) throw new Error('MISSING');
    const result = {
      getAddressByWalletName: { value0: A },
      getEventMeta: { isPrivate: state.private, isPublished: state.published, inviteAccepted: state.accepted, status: state.status,
        opponent: state.opponent, creator: state.creator, privatePool: state.amount, totalPool: state.total, outcomeCount: state.count },
      getPrivateBetMeta: { opponentOutcome: state.outcome, creatorOutcome: state.creatorOutcome },
      getEventTimingV2: { bettingDeadline: state.end }, getEventToken: { value0: state.token },
      getOutcomePools: { privatePool: state.pool }, eventConfigs: { eventConfigs: { '73': { platformPercent: state.fee, minBet: '99999999999999999999', maxBet: '1' } } },
      getOutcomeName: { value0: state.name }, getEventText: { title: state.title, conditions: state.conditions, sources: state.source },
    };
    if (!result[name]) throw new Error('UNEXPECTED_GETTER'); if (name === 'getEventText') state.texts++;
    return structuredClone(result[name]);
  } };
  return { state, snapshot, calls };
}
async function fixture() {
  const f = quoteFixture(), vault = new BrowserVault({ indexedDB: new IDBFactory() });
  await vault.create(await sealWallet({ phrase, name: 'Synthetic_1', binding: { address: A, codeHash: 'c'.repeat(64), kind: 'existing' } }, password));
  const session = new VaultSession(vault); await session.unlock(password);
  Object.assign(f.state, { balance: AMOUNT, reserve: MARKET_RESERVE, reads: 0, sent: 0 });
  const reader = { async snapshot() { f.state.reads++; return { account: 'synthetic', balances: {
    vmshell: f.state.reserve, nackl: f.state.balance, shell: f.state.balance, usdc: f.state.balance } }; } };
  const dependencies = { vault, session, reader, chain: { call: async request => request.op === 'inspect' ? { active: true, codeHash: 'd'.repeat(64) } : run(request) },
    abi: contracts.wallet, pmAbi: contracts.pm, account: async () => 'synthetic', snapshot: () => f.snapshot,
    now: () => f.state.now * 1000 + 123, messages: async () => [null], history: async () => null,
    send: async prepared => { f.state.sent++; const saved = await vault.operationState(A); assert.equal(saved.blocked, true);
      assert.equal(saved.records.at(-1).entry.message_id, prepared.entry.message_id);
      for (const secret of [phrase, password, prepared.body]) assert.ok(!JSON.stringify(saved).includes(secret)); return { acceptedByNode: true }; } };
  return { ...f, vault, session, dependencies, service: new WalletMarketActions(dependencies) };
}
const prepare = f => f.service.prepare('73', { action: 'accept' });

test('acceptance quotes the exact creator stake, opposite outcome and event fee snapshot for all three tokens', async () => {
  const f = quoteFixture();
  for (const token of ['1','2','3']) {
    f.state.token = token; const quote = await acceptanceQuote(f.snapshot,A,'73',NOW);
    assert.equal(quote.amountNano,AMOUNT); assert.equal(quote.tokenId,Number(token)); assert.equal(quote.outcomeIndex,2); assert.equal(quote.platformPercent,7);
  }
  f.state.amount = '1'; f.state.total = '1'; assert.equal((await acceptanceQuote(f.snapshot,A,'73',NOW)).amountNano,'1');
  assert.ok(!f.calls.some(([name]) => name === 'getConfig'));
});
test('wrong roles, private state or deadline fail before private text is read', async () => {
  for (const change of [{ private:false },{ published:true },{ accepted:true },{ status:'1' },{ opponent:B },{ creator:A },{ end:String(NOW) },{ end:'0' }]) {
    const f = quoteFixture(); Object.assign(f.state,change);
    await assert.rejects(acceptanceQuote(f.snapshot,A,'73',NOW)); assert.equal(f.state.texts,0);
  }
});
test('invalid or incomplete stake, outcomes, token, fee and overflowing pools cannot become a quote', async () => {
  for (const change of [{ amount:'0' },{ amount:((1n<<128n)-1n).toString() },{ total:((1n<<128n)-1n).toString() },
    { pool:((1n<<128n)-1n).toString() },{ outcome:'0' },{ outcome:'3' },{ creatorOutcome:'2' },{ count:'1' },{ token:'4' },{ fee:'101' },{ name:'' }]) {
    const f=quoteFixture();Object.assign(f.state,change);await assert.rejects(acceptanceQuote(f.snapshot,A,'73',NOW));
  }
  for (const missing of ['getEventMeta','getPrivateBetMeta','getEventTimingV2','getEventToken','getOutcomePools','eventConfigs','getOutcomeName']) {
    const f=quoteFixture();f.state.missing=missing;await assert.rejects(acceptanceQuote(f.snapshot,A,'73',NOW));
  }
});
test('WASM acceptance signs the exact amount/token/event and cannot reuse a rejection signature', async () => {
  for (const token_id of [1,2,3]) {
    const request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,acceptance:{token_id,amount_nano:AMOUNT,outcome_index:2,bet_id:null,refund_id:null}};
    const unsigned=run({...request,op:'marketActionPrepare'}), signature=await signBytes(phrase,unhex(unsigned.hashToSign,32),key);
    const prepared=run({...request,signature,op:'marketActionAttach'});
    validateOperation({version:1,kind:'invitation_acceptance',entry:prepared.entry}); assert.equal(prepared.entry.acceptance.amount_nano,AMOUNT);
    for(const change of [{amount_nano:(BigInt(AMOUNT)-1n).toString()},{token_id:token_id===3?1:3}])
      assert.throws(()=>run({...request,acceptance:{...request.acceptance,...change},signature,op:'marketActionAttach'}));
    assert.throws(()=>run({...request,acceptance:undefined,signature,op:'marketActionAttach'}));
    assert.throws(()=>run({...request,eventId:'74',signature,op:'marketActionAttach'}));
  }
});
test('raw acceptance needs both business signals, while refunds need exact finalized wallet credit', () => {
  for(const [name,f] of Object.entries(fixtures)) {
    if(['owner','outcome','amount','pool','duplicate','call-amount','refund-token','refund-partial','refund-preliminary'].includes(name)) {assert.throws(()=>run({...f,op:'marketActionReceipt'}),name);continue;}
    const result=run({...f,op:'marketActionReceipt'});
    assert.equal(result.entry.outcome,['ok','reverse'].includes(name)?'accepted':['refund','refund-aborted','bounced'].includes(name)?'refunded':name==='wallet-failed'?'rejected':'pending',name);
  }
  const pending=run({...fixtures.refund,refunds:[],op:'marketActionReceipt'});
  assert.equal(pending.entry.outcome,'pending'); assert.equal(pending.follow[0],pending.entry.acceptance.refund_id);
});
test('password authorization closes before fresh reads, and acceptance is durable before its only POST', async () => {
  const f=await fixture(),review=await prepare(f);let authorized=0;
  const result=await f.service.submit(review,password,{onAuthorized(){authorized++;assert.equal(f.state.reads,1);}});
  assert.equal(authorized,1);assert.equal(f.state.reads,2);assert.equal(f.state.sent,1);
  assert.equal(result.record.kind,'invitation_acceptance');assert.equal(result.record.entry.acceptance.amount_nano,AMOUNT);
  assert.equal((await f.service.state()).blocked,true);await assert.rejects(f.service.submit(review,password),/MARKET_PENDING/);
});
test('changed payment, outcome, fees, deadline or conditions cannot be paid after review', async () => {
  for(const change of [{amount:'9007199254740992'},{token:'2'},{outcome:'1',creatorOutcome:'2'},{fee:'8'},
    {end:String(NOW+301)},{name:'Changed'},{title:'Changed'},{conditions:'Changed'},{source:'https://example.org/changed'},{accepted:true},{now:NOW+120},{balance:'9007199254740992'},{reserve:'9999999'}]) {
    const f=await fixture(),review=await prepare(f);Object.assign(f.state,change);
    await assert.rejects(f.service.submit(review,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
  }
  const f=await fixture(),review=await prepare(f);await assert.rejects(f.service.submit(review,'wrong'),/DECRYPT/);assert.equal(f.state.sent,0);
});
test('storage failure prevents payment; a lost reply survives lock/unlock without automatic resubmission', async () => {
  const f=await fixture(),review=await prepare(f);f.vault.reserveOperation=async()=>{throw new Error('FULL');};
  await assert.rejects(f.service.submit(review,password),/FULL/);assert.equal(f.state.sent,0);
  const g=await fixture(),review2=await prepare(g);
  const losing=new WalletMarketActions({...g.dependencies,send:async()=>{g.state.sent++;throw new Error('LOST');}});
  const result=await losing.submit(review2,password);assert.equal(result.acceptedByNode,false);g.session.lock();await g.session.unlock(password);g.state.now+=1000;
  const reopened=new WalletMarketActions(g.dependencies);assert.equal((await reopened.recheck(result.record.entry.message_id)).entry.outcome,'pending');
  await assert.rejects(reopened.prepare('73',{action:'accept'}),/MARKET_PENDING/);assert.equal(g.state.sent,1);
});
test('accept and reject in separate tabs share the same atomic wallet lock', async () => {
  const f=await fixture(),second=new VaultSession(f.vault);await second.unlock(password);
  const other=new WalletMarketActions({...f.dependencies,session:second}), accept=await prepare(f),reject=await other.prepare('73');
  const result=await Promise.allSettled([f.service.submit(accept,password),other.submit(reject,password)]);
  assert.equal(result.filter(r=>r.status==='fulfilled').length,1);assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,true);
});
test('recovery persists the known PM call and refund separately, unlocking only after credited proof', async () => {
  const f=await fixture(),raw=fixtures.refund,row=validateOperation({version:1,kind:'invitation_acceptance',entry:raw.entry});
  await f.vault.reserveOperation(row,await f.vault.read());let credited=false,sent=0;
  const service=new WalletMarketActions({...f.dependencies,send:async()=>{sent++;},history:async()=>({message:raw.message}),messages:async ids=>{
    if(ids[0]===row.entry.message_id)return [null];if(ids[0]===raw.calls[0].id)return raw.calls;
    return credited?raw.refunds:[null];
  }});
  const pending=await service.recheck(row.entry.message_id);assert.equal(pending.entry.outcome,'pending');assert.ok(pending.entry.acceptance.refund_id);
  assert.equal((await f.vault.operationState(A)).blocked,false);credited=true;
  const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'refunded');assert.equal((await f.vault.operationState(A)).blocked,false);assert.equal(sent,0);
  assert.throws(()=>validOperationUpdate(done,pending));
});
test('acceptance result preserves the position ID, and schema/method substitutions cannot bypass the common journal', async () => {
  const f=await fixture(),row=validateOperation({version:1,kind:'invitation_acceptance',entry:fixtures.ok.entry});await f.vault.reserveOperation(row,await f.vault.read());
  const service=new WalletMarketActions({...f.dependencies,messages:async ids=>ids[0]===row.entry.message_id?[fixtures.ok.message]:fixtures.ok.calls});
  const done=await service.recheck(row.entry.message_id);assert.equal(done.entry.outcome,'accepted');assert.equal(done.entry.acceptance.bet_id,'91');assert.equal((await f.vault.operationState(A)).blocked,false);
  assert.throws(()=>validateOperation({...row,kind:'invitation_rejection'}));
  for(const change of [e=>e.acceptance.amount_nano='1',e=>e.acceptance.outcome_index=1,e=>e.acceptance.token_id=1]) {
    const bad=structuredClone(done);change(bad.entry);assert.throws(()=>validOperationUpdate(row,bad));
  }
  for(const change of [e=>e.acceptance=null,e=>e.acceptance.refund_id='bad',e=>e.acceptance.bet_id='0',e=>e.outcome='refunded']) {
    const bad=structuredClone(row.entry);change(bad);assert.throws(()=>validateMarketAction(bad));
  }
});
test('locking and reopening the same wallet revokes a late acceptance preparation', async () => {
  const f=await fixture(),review=await prepare(f);let finish;
  f.dependencies.reader.snapshot=()=>new Promise(resolve=>{finish=resolve;});
  const waiting=f.service.submit(review,password);while(!finish)await new Promise(resolve=>setTimeout(resolve,0));
  f.session.lock();await f.session.unlock(password);finish({account:'synthetic',balances:{vmshell:MARKET_RESERVE,usdc:AMOUNT}});
  await assert.rejects(waiting);assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
});
