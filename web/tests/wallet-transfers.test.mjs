import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { BrowserVault, VaultSession } from '../src/core/vault.js';
import { sealWallet } from '../src/core/wallet-crypto.js';
import { WalletTransfers } from '../src/core/wallet-transfers.js';
import { validUpdate, validateOperation } from '../src/core/transfer-model.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const abi = JSON.parse(await readFile(new URL('../../contracts/PrivateNoteV3.abi.json', import.meta.url)));
const run = request => JSON.parse(execute(JSON.stringify({ ...request, abi: JSON.stringify(abi) })));
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const password = 'WebTest123', A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64), C = '0:' + 'c'.repeat(64);
async function fixture() {
  const vault = new BrowserVault({ indexedDB: new IDBFactory() });
  await vault.create(await sealWallet({ phrase, name: 'Synthetic_1', binding: { address: A, codeHash: 'c'.repeat(64), kind: 'existing' } }, password));
  const session = new VaultSession(vault); await session.unlock(password);
  const state = { now: 1_800_000_000_000, reserve: '100', tokenBalance: '999999999999999999999', snapshots: 0, sent: 0, auth: 0 };
  const reader = { resolveNames: async names => new Map(names.map(name => [name, B])),
    snapshot: async () => { state.snapshots++; return { account: 'synthetic', snapshotHash: 'd'.repeat(64), codeHashes: ['c'.repeat(64)],
      balances: { vmshell: '1000000', nackl: state.tokenBalance, shell: state.tokenBalance, usdc: state.tokenBalance } }; },
    codeHashes: async () => ['c'.repeat(64)] };
  const chain = { call: async request => request.op === 'getter' ? { value0: state.reserve } : run(request) };
  const dependencies = { vault, session, reader, chain, abi, now: () => state.now, send: async prepared => {
    state.sent++; const saved = await vault.operationState(A); assert.equal(saved.blocked, true);
    assert.equal(saved.records[0].entry.message_id, prepared.entry.message_id);
    assert.ok(!JSON.stringify(saved).includes(phrase)); assert.ok(!JSON.stringify(saved).includes(password));
    assert.ok(!JSON.stringify(saved).includes(prepared.body));
    return { acceptedByNode: true };
  }, messages: async () => [null], finalized: async () => Math.floor(state.now / 1000), history: async () => null,
    account: async () => { throw new Error('NO_ACCOUNT_PROOF'); } };
  const service = new WalletTransfers(dependencies);
  return { vault, session, state, dependencies, service };
}
const intent = { recipients: B, token: 'NACKL', amount: '1.5', batchMode: false };

test('transfer prepares from fresh balances, authorizes after action, and persists before its one POST', async () => {
  const { service, state } = await fixture();
  const review = await service.prepare(intent);
  assert.equal(review.totalNano, '1500000000'); assert.equal(review.reserveNano, '100');
  const result = await service.submit(review, password, { onAuthorized: () => { state.auth++; assert.equal(state.snapshots, 1, 'auth form closes before network revalidation'); } });
  assert.equal(state.snapshots, 2); assert.equal(state.auth, 1); assert.equal(state.sent, 1);
  assert.equal(result.acceptedByNode, true); assert.equal(result.record.entry.execution, null);
  assert.equal((await service.state()).blocked, true);
  await assert.rejects(service.submit(review, password), /TRANSFER_PENDING/); assert.equal(state.sent, 1);
});

test('wrong password, expired quote, increased fee or reduced balance cannot sign or send', async () => {
  for (const scenario of ['password', 'expired', 'fee', 'balance']) {
    const { service, state, vault } = await fixture(); const review = await service.prepare(intent);
    if (scenario === 'expired') state.now += 120_000;
    if (scenario === 'fee') state.reserve = '101';
    if (scenario === 'balance') state.tokenBalance = '1';
    await assert.rejects(service.submit(review, scenario === 'password' ? 'wrong' : password));
    assert.equal(state.sent, 0); assert.equal((await vault.operationState(A)).records.length, 0);
  }
});

test('cancel, lock, and lock→unlock to the same identity revoke an already confirmed action', async () => {
  for (const scenario of ['cancel', 'lock', 'same-wallet']) {
    const { service, session, state, vault, dependencies } = await fixture();
    const review = await service.prepare(intent), controller = new AbortController();
    let finish;
    dependencies.reader.snapshot = () => new Promise(resolve => { finish = resolve; });
    const submitting = service.submit(review, password, { signal: controller.signal });
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    if (scenario === 'cancel') controller.abort(); else { session.lock(); if (scenario === 'same-wallet') await session.unlock(password); }
    finish({ account: 'synthetic', snapshotHash: 'd'.repeat(64), balances: { vmshell: '1000000', nackl: state.tokenBalance } });
    await assert.rejects(submitting); assert.equal(state.sent, 0); assert.equal((await vault.operationState(A)).records.length, 0);
  }
});

test('a failed durable write prevents POST; a lost POST result stays pending through a fresh session', async () => {
  const a = await fixture(), review = await a.service.prepare(intent);
  a.vault.reserveOperation = async () => { throw new Error('DISK_FULL'); };
  await assert.rejects(a.service.submit(review, password), /DISK_FULL/); assert.equal(a.state.sent, 0);
  const b = await fixture(); const prepared = await b.service.prepare(intent);
  const losing = new WalletTransfers({ ...b.dependencies, send: async () => { b.state.sent++; throw new Error('NETWORK_TIMEOUT'); } });
  const result = await losing.submit(prepared, password); assert.equal(result.acceptedByNode, false); assert.equal(b.state.sent, 1);
  b.session.lock(); await b.session.unlock(password);
  const restarted = new WalletTransfers(b.dependencies);
  assert.equal((await restarted.state()).blocked, true);
  await assert.rejects(restarted.prepare(intent), /TRANSFER_PENDING/); assert.equal(b.state.sent, 1);
});

test('two tabs can sign but only one can reserve and submit; expiry alone cannot release the wallet', async () => {
  const { vault, session, state, dependencies } = await fixture();
  const second = new VaultSession(vault); await second.unlock(password);
  const firstClient = new WalletTransfers(dependencies), secondClient = new WalletTransfers({ ...dependencies, session: second });
  const [a, b] = await Promise.all([firstClient.prepare(intent), secondClient.prepare(intent)]);
  const results = await Promise.allSettled([firstClient.submit(a, password), secondClient.submit(b, password)]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1); assert.equal(state.sent, 1);
  const saved = await firstClient.state(), id = saved.records[0].entry.message_id;
  state.now += 300_000;
  await assert.rejects(firstClient.recheck(id)); assert.equal((await firstClient.state()).blocked, true);
  assert.equal(session.identity.publicKey, second.identity.publicKey);
});

test('history-only receipt recovery stops at sender proof and never queries recipient indexes', async () => {
  const historical = JSON.parse(await readFile(new URL('./fixtures/georgy-jon-transfer.json', import.meta.url)));
  const entry = run({ op: 'transferDecode', message: historical.values[0] });
  let record = { version: 1, kind: 'transfer', entry }, release;
  const access = new AbortController();
  const session = { identity: { name: 'PublicFixture', publicKey: entry.signer, binding: { address: entry.wallet, codeHash: 'c'.repeat(64), kind: 'existing' } }, actionSignal: access.signal };
  const vault = { operationState: async () => ({ records: [structuredClone(record)], blocked: record.entry.execution === null }),
    updateOperation: async (old, next) => { assert.deepEqual(old, record); validUpdate(old.entry, next.entry); record = structuredClone(next); } };
  const deps = { vault, session, reader: {}, chain: { call: async request => run(request) }, abi, send: async () => { throw new Error('MUST_NEVER_SEND'); },
    history: async () => ({ message: historical.values[0] }), messages: async ids => {
      assert.deepEqual(ids,[entry.message_id]);return [null];
    } };
  const service = new WalletTransfers(deps);const result=await service.recheck(entry.message_id);
  assert.equal(record.entry.execution, true); assert.equal(record.entry.outcome, 'pending'); assert.equal((await service.state()).blocked, false);
  assert.equal(result.entry.execution,true);assert.equal(result.entry.outcome,'pending');await service.recheck(entry.message_id);assert.equal((await service.state()).blocked,false);
});

test('preliminary or damaged message indexes cannot prevent recovery from a finalized raw history transaction', async () => {
  const f = JSON.parse(await readFile(new URL('./fixtures/georgy-jon-transfer.json', import.meta.url)));
  for (const variant of ['preliminary', 'missing-transaction', 'damaged']) {
    const entry = run({ op: 'transferDecode', message: f.values[0] });
    let record = { version: 1, kind: 'transfer', entry }, historyReads = 0;
    const indexed = structuredClone(f.values[0]);
    if (variant === 'preliminary') indexed.dst_transaction.status_name = 'Preliminary';
    if (variant === 'missing-transaction') indexed.dst_transaction = null;
    if (variant === 'damaged') indexed.boc = 'bad';
    const session = { identity: { publicKey: entry.signer, binding: { address: entry.wallet } }, actionSignal: new AbortController().signal };
    const service = new WalletTransfers({ session, abi, reader: {}, chain: { call: async request => run(request) },
      vault: { operationState: async () => ({ records: [structuredClone(record)], blocked: record.entry.execution === null }),
        updateOperation: async (old, next) => { assert.deepEqual(old, record); validUpdate(old.entry, next.entry); record = structuredClone(next); } },
      messages: async ids => ids.map(id => id === entry.message_id ? indexed : f.values.find(value => value.id === id)),
      history: async () => { historyReads++; return { message: f.values[0] }; },
      send: async () => { assert.fail('Recovery must never submit a transfer'); },
    });
    const result=await service.recheck(entry.message_id);assert.equal(result.entry.execution,true);assert.ok(result.entry.progress.every(p=>p.message_id));assert.equal(historyReads,1);
  }
});

test('an incomplete index needs real non-execution proof; local expiry and missing history cannot unlock it', async () => {
  const f = JSON.parse(await readFile(new URL('./fixtures/jon-georgy-transfer-not-executed.json', import.meta.url)));
  const account = f.accountResponse.data.blockchain.account.info.boc;
  const code = run({ op: 'inspect', address: f.operation.wallet, account }).codeHash;
  for (const validAccount of [false, true]) {
    let record = { version: 1, kind: 'transfer', entry: structuredClone(f.operation) };
    const session = { identity: { publicKey: record.entry.signer, binding: { address: record.entry.wallet } }, actionSignal: new AbortController().signal };
    const service = new WalletTransfers({ session, abi, chain: { call: async request => run(request) },
      reader: { codeHashes: async () => [code] }, account: async () => validAccount ? account : 'bad', finalized: async () => f.finalizedTimestamp,
      vault: { operationState: async () => ({ records: [structuredClone(record)], blocked: record.entry.execution === null }),
        updateOperation: async (old, next) => { validUpdate(old.entry, next.entry); record = structuredClone(next); } },
      messages: async () => [{ id: record.entry.message_id, boc: 'bad', dst_transaction: null }], history: async () => null,
      send: async () => { assert.fail('Recovery must never submit a transfer'); },
    });
    const result = await service.recheck(record.entry.message_id);
    assert.equal(result.entry.execution, validAccount ? false : null);
    assert.equal((await service.state()).blocked, !validAccount);
  }
});

test('journal cannot replace immutable intent, regress credit, or let a late receipt clear a newer wallet lock', async () => {
  const { service, vault, dependencies, state } = await fixture();
  const first = (await service.submit(await service.prepare(intent), password)).record;
  const executed = validateOperation({ ...first, entry: { ...first.entry, execution: true,
    progress: [{ address: B, message_id: 'e'.repeat(64), status: 'pending' }] } });
  await vault.updateOperation(first, executed); assert.equal((await vault.operationState(A)).blocked, false);
  state.now += 1000;
  const secondService = new WalletTransfers(dependencies);
  const next = (await secondService.submit(await secondService.prepare({ ...intent, recipients: C }), password)).record;
  const completed = { ...executed, entry: { ...executed.entry, outcome: 'delivered', progress: [{ address: B, message_id: 'e'.repeat(64), status: 'credited' }] } };
  await vault.updateOperation(executed, completed); assert.equal((await vault.operationState(A)).blocked, true);
  await assert.rejects(vault.updateOperation(completed, executed), /PROOF_CONFLICT/);
  await assert.rejects(vault.updateOperation(next, { ...next, entry: { ...next.entry, amount_each_nano: '1' } }), /PROOF_CONFLICT/);
});

test('transfer review rechecks a shared lock and rereads it; an unresolved lock cannot authorize a transfer',async()=>{
 for(const confirmed of [false,true]){
  const f=await fixture();let blocked=true,rechecks=0;
  const vault={operationState:async()=>({records:[],blocked})};
  const service=new WalletTransfers({...f.dependencies,vault,recover:async()=>{rechecks++;if(confirmed)blocked=false;}});
  if(confirmed){const review=await service.prepare(intent);assert.equal(review.totalNano,'1500000000');}
  else await assert.rejects(service.prepare(intent),/TRANSFER_PENDING/);
  assert.equal(rechecks,1);assert.equal(f.state.sent,0);f.session.lock();
 }
});

test('automatic checks stop after seven missing results, never read history or resend, and stop immediately on sender proof',async()=>{
 for(const confirmed of [false,true]){
  const f=await fixture(),review=await f.service.prepare(intent),sent=await f.service.submit(review,password);let calls=0,history=0,waits=0;
  const service=new WalletTransfers({...f.dependencies,messages:async(ids,o)=>{calls++;assert.equal(o.maxAttempts,1);return [null];},history:async()=>{history++;},pause:async(ms)=>{assert.equal(ms,500);waits++;}});
  if(confirmed){const record=sent.record,next=structuredClone(record);next.entry.execution=true;next.entry.progress[0].message_id='f'.repeat(64);await f.vault.updateOperation(record,next);}
  const result=await service.checkAutomatic(sent.record.entry.message_id);assert.equal(calls,confirmed?0:7);assert.equal(waits,confirmed?0:6);assert.equal(history,0);assert.equal(f.state.sent,1);assert.equal(result.entry.execution,confirmed?true:null);f.session.lock();
 }
});
test('manual verification tries one fast identifier lookup first, then one history scan; never polls or retransmits',async()=>{
 const f=await fixture(),review=await f.service.prepare(intent),sent=await f.service.submit(review,password);let history=0,lookups=0;
 const service=new WalletTransfers({...f.dependencies,messages:async(ids,o)=>{lookups++;assert.deepEqual(ids,[sent.record.entry.message_id]);assert.equal(o.maxAttempts,1);return [null];},history:async(_entry,o)=>{history++;assert.equal(o.maxAttempts,1);return null;}});
 const result=await service.recheck(sent.record.entry.message_id,{mode:'history'});assert.equal(result.entry.execution,null);assert.equal(lookups,1);assert.equal(history,1);assert.equal(f.state.sent,1);f.session.lock();
});

test('a nonresponsive network stops automatic checking within its overall ten-second budget and retains the lock',async()=>{
 const f=await fixture(),review=await f.service.prepare(intent),sent=await f.service.submit(review,password);let calls=0;
 const service=new WalletTransfers({...f.dependencies,messages:async(_ids,{signal})=>{calls++;return new Promise((resolve,reject)=>{const fail=()=>reject(signal.reason);signal.addEventListener('abort',fail,{once:true});if(signal.aborted)fail();});}});
 const start=Date.now(),result=await service.checkAutomatic(sent.record.entry.message_id);assert.ok(Date.now()-start<11500);assert.ok(calls<=7);assert.equal(result.entry.execution,null);assert.equal((await service.state()).blocked,true);assert.equal(f.state.sent,1);f.session.lock();
});
