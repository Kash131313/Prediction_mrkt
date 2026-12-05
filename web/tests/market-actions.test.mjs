import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { IDBFactory } from 'fake-indexeddb';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { BrowserVault, VaultSession } from '../src/core/vault.js';
import { sealWallet, publicKey, signBytes } from '../src/core/wallet-crypto.js';
import { WalletMarketActions, invitationQuote, MARKET_RESERVE } from '../src/core/wallet-market-actions.js';
import { WalletTransfers } from '../src/core/wallet-transfers.js';
import { validateOperation, validOperationUpdate } from '../src/core/transfer-model.js';
import { submitMarketAction } from '../src/core/transfer-network.js';
import { unhex } from '../src/core/bytes.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const fixtures = JSON.parse(await readFile(new URL('fixtures/invitation-rejection.json', import.meta.url)));
const abi = JSON.stringify(contracts.wallet), pmAbi = JSON.stringify(contracts.pm);
const run = request => JSON.parse(execute(JSON.stringify({ ...request, abi, pmAbi })));
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const password = 'WebTest123', A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64);
const key = await publicKey(phrase);

test('market signer fixes PM5 destination, execute value, empty currencies and rejectInvitation payload', async () => {
  const request = { address: A, publicKey: key, eventId: '73', nowMs: 1_800_000_000_123 };
  const unsigned = run({ ...request, op: 'marketActionPrepare' });
  const signature = await signBytes(phrase, unhex(unsigned.hashToSign, 32), key);
  const prepared = run({ ...request, op: 'marketActionAttach', signature });
  assert.equal(prepared.entry.expires_at, 1_800_000_180); assert.equal(prepared.entry.event_id, '73');
  validateOperation({ version: 1, kind: 'invitation_rejection', entry: prepared.entry });
  for (const changed of [{ eventId: '74' }, { address: B }, { signature: '00'.repeat(64) }, { nowMs: request.nowMs + 1 }])
    assert.throws(() => run({ ...request, op: 'marketActionAttach', signature, ...changed }));
  for (const eventId of ['0', '01', '-1', '9007199254740992']) assert.throws(() => run({ ...request, eventId, op: 'marketActionPrepare' }));
});

test('WASM requires both finalized raw transactions and both exact PM5 events, not an acknowledgement', () => {
  for (const kind of ['ok', 'missing', 'wallet-failed', 'pm-failed']) {
    const result = run({ ...fixtures[kind], op: 'marketActionReceipt' });
    assert.equal(result.entry.outcome, kind === 'missing' ? 'pending' : kind.endsWith('failed') ? 'rejected' : 'declined');
  }
  const source = run({ ...fixtures.ok, calls: [], op: 'marketActionReceipt' });
  assert.equal(source.entry.execution, true); assert.equal(source.entry.outcome, 'pending'); assert.equal(source.follow.length, 1);
  for (const kind of ['cc', 'event', 'owner', 'refund', 'duplicate', 'preliminary']) assert.throws(() => run({ ...fixtures[kind], op: 'marketActionReceipt' }), kind);
  for (const key of ['message', 'calls']) {
    const v = structuredClone(fixtures.ok); if (key === 'message') v.message.dst_transaction.id = 'f'.repeat(64); else v.calls[0].boc = 'bad';
    assert.throws(() => run({ ...v, op: 'marketActionReceipt' }));
  }
});

async function fixture() {
  const vault = new BrowserVault({ indexedDB: new IDBFactory() });
  await vault.create(await sealWallet({ phrase, name: 'Synthetic_1', binding: { address: A, codeHash: 'c'.repeat(64), kind: 'existing' } }, password));
  const session = new VaultSession(vault); await session.unlock(password);
  const state = { now: 1_800_000_000_000, reserve: MARKET_RESERVE, private: true, accepted: false, status: '2', opponent: A, token: '1', title: 'Synthetic invitation', sent: 0, reads: 0, texts: 0 };
  const snapshot = () => ({ async get(name) {
    if (name === 'getAddressByWalletName') return { value0: A };
    if (name === 'getEventMeta') return { isPrivate: state.private, inviteAccepted: state.accepted, status: state.status, opponent: state.opponent };
    if (name === 'getEventToken') return { value0: state.token };
    if (name === 'getEventText') { state.texts++; return { title: state.title }; }
    throw new Error('UNEXPECTED_GETTER');
  } });
  const chain = { call: async request => request.op === 'inspect' ? { active: true, codeHash: 'd'.repeat(64) }
    : request.op === 'getter' ? { value0: '100' } : run(request) };
  const reader = { snapshot: async () => { state.reads++; return { account: 'synthetic', balances: { vmshell: state.reserve, nackl: '1000000000' } }; }, resolveNames: async () => new Map() };
  const dependencies = { vault, session, reader, chain, abi: contracts.wallet, pmAbi: contracts.pm, account: async () => 'synthetic', snapshot,
    now: () => state.now, messages: async () => [null], history: async () => null,
    send: async prepared => { state.sent++; const saved = await vault.operationState(A); assert.equal(saved.blocked, true);
      assert.equal(saved.records[0].entry.message_id, prepared.entry.message_id);
      for (const secret of [phrase, password, prepared.body]) assert.ok(!JSON.stringify(saved).includes(secret));
      return { acceptedByNode: true }; } };
  return { vault, session, state, dependencies, service: new WalletMarketActions(dependencies), snapshot };
}

test('invitation checks roles and current state before reading private text, without inventing an expiry restriction', async () => {
  for (const change of [{ private: false }, { accepted: true }, { status: '1' }, { opponent: B }, { token: '4' }]) {
    const f = await fixture(); Object.assign(f.state, change);
    await assert.rejects(invitationQuote(f.snapshot(), A, '73')); assert.equal(f.state.texts, 0);
  }
  const f = await fixture(); assert.equal((await f.service.prepare('73')).eventId, '73');
  assert.equal(f.state.reads, 1);
});

test('market action closes password before fresh network validation, saves intent before one POST and survives a lost reply', async () => {
  const f = await fixture(), review = await f.service.prepare('73'); let authorized = 0;
  const losing = new WalletMarketActions({ ...f.dependencies, send: async () => { f.state.sent++; throw new Error('LOST_REPLY'); } });
  const result = await losing.submit(review, password, { onAuthorized: () => { authorized++; assert.equal(f.state.reads, 1); } });
  assert.equal(authorized, 1); assert.equal(f.state.reads, 2); assert.equal(f.state.sent, 1); assert.equal(result.acceptedByNode, false);
  f.session.lock(); await f.session.unlock(password); f.state.now += 999_000;
  const reopened = new WalletMarketActions(f.dependencies); assert.equal((await reopened.state()).blocked, true);
  assert.equal((await reopened.recheck(result.record.entry.message_id)).entry.outcome, 'pending');
  await assert.rejects(reopened.prepare('73'), /MARKET_PENDING/); assert.equal(f.state.sent, 1);
});

test('bad password, stale review, changed token/title/state, insufficient reserve and durable-write failure prevent sending', async () => {
  for (const scenario of ['password', 'expired', 'token', 'title', 'accepted', 'reserve', 'storage']) {
    const f = await fixture(), review = await f.service.prepare('73');
    if (scenario === 'expired') f.state.now += 120_000;
    if (scenario === 'token') f.state.token = '2'; if (scenario === 'title') f.state.title = 'Changed';
    if (scenario === 'accepted') f.state.accepted = true; if (scenario === 'reserve') f.state.reserve = '9999999';
    if (scenario === 'storage') f.vault.reserveOperation = async () => { throw new Error('FULL'); };
    await assert.rejects(f.service.submit(review, scenario === 'password' ? 'wrong' : password));
    assert.equal(f.state.sent, 0); assert.equal((await f.vault.operationState(A)).records.length, 0);
  }
});

test('cancel and lock→unlock revoke preparation even when an old snapshot resolves late', async () => {
  for (const scenario of ['cancel', 'relock']) {
    const f = await fixture(), review = await f.service.prepare('73'), c = new AbortController(); let finish;
    f.dependencies.reader.snapshot = () => new Promise(resolve => { finish = resolve; });
    const waiting = f.service.submit(review, password, { signal: c.signal });
    while (!finish) await new Promise(resolve => setTimeout(resolve, 0));
    if (scenario === 'cancel') c.abort(); else { f.session.lock(); await f.session.unlock(password); }
    finish({ account: 'synthetic', balances: { vmshell: MARKET_RESERVE } });
    await assert.rejects(waiting); assert.equal(f.state.sent, 0); assert.equal((await f.vault.operationState(A)).records.length, 0);
  }
});

test('market and transfer share a durable lock; sender execution releases wallet while the same PM action stays protected', async () => {
  const f = await fixture(), second = new VaultSession(f.vault); await second.unlock(password);
  const other = new WalletMarketActions({ ...f.dependencies, session: second });
  const a = await f.service.prepare('73'), b = await other.prepare('73');
  const result = await Promise.allSettled([f.service.submit(a, password), other.submit(b, password)]);
  assert.equal(result.filter(r => r.status === 'fulfilled').length, 1); assert.equal(f.state.sent, 1);
  const before = (await f.service.state()).records[0], next = structuredClone(before);
  next.entry.execution = true; next.entry.call_id = 'c'.repeat(64);
  await f.vault.updateOperation(before, next); assert.equal((await f.vault.operationState(A)).blocked,false);
  const transfers = new WalletTransfers({ ...f.dependencies, now: () => f.state.now });
  assert.deepEqual((await transfers.state()).records, []); assert.equal((await transfers.state()).blocked, false);
  await assert.rejects(other.prepare('73'),/MARKET_PENDING/);
  const available=new WalletTransfers({...f.dependencies,reader:{resolveNames:async()=>new Map(),snapshot:async()=>({account:'synthetic',balances:{nackl:'1000000000',vmshell:'1000000'}})},chain:{call:async()=>({value0:'100'})}});
  assert.equal((await available.prepare({recipients:B,token:'NACKL',amount:'0.1',batchMode:false})).totalNano,'100000000');
  const done = structuredClone(next); done.entry.outcome = 'declined'; await f.vault.updateOperation(next, done);
  assert.equal((await f.vault.operationState(A)).blocked, false);
  assert.throws(() => validOperationUpdate(done, next));
  const substituted = structuredClone(done); substituted.entry.event_id = '74'; assert.throws(() => validOperationUpdate(next, substituted));
});

test('saved synthetic intent recovers by source history, proves PM receipt and releases the common lock without sending', async () => {
  const f = await fixture(), { vault, session } = f;
  const row = validateOperation({ version: 1, kind: 'invitation_rejection', entry: fixtures.ok.entry });
  assert.equal(row.entry.signer, session.identity.publicKey);
  await vault.reserveOperation(row, await vault.read());
  let sent = 0, history = 0;
  const service = new WalletMarketActions({ ...f.dependencies, vault, session,
    send: async () => { sent++; }, history: async () => { history++; return { message: fixtures.ok.message }; },
    messages: async ids => ids[0] === row.entry.message_id ? [null] : fixtures.ok.calls });
  const completed = await service.recheck(row.entry.message_id); assert.equal(completed.entry.outcome, 'declined');
  assert.equal((await vault.operationState(A)).blocked, false); assert.equal(history, 1); assert.equal(sent, 0);
});

test('market REST route accepts only validated signed records and retries the same signed POST on network failure', async () => {
  const e = fixtures.ok.entry; let calls = 0;
  const fetchImpl = async (url, options) => { calls++; assert.equal(url, 'https://mainnet.ackinacki.org/v2/messages');
    const [item] = JSON.parse(options.body); assert.equal(item.id, e.message_id); assert.equal(item.account_id, A.slice(2));
    throw new Error('NETWORK'); };
  await assert.rejects(submitMarketAction({ entry: e, body: fixtures.ok.message.boc }, { fetchImpl, now: () => e.created_at * 1000, pause: async () => {} }), /SUBMISSION_UNKNOWN/);
  assert.equal(calls, 4);
});

test('market history requires a complete finalized scan and retention floor; expiry alone and a known PM call cannot release it', async () => {
  const f = JSON.parse(await readFile(new URL('./fixtures/jon-transfer-expired-history.json', import.meta.url)));
  const historical = JSON.parse(await readFile(new URL('./fixtures/georgy-jon-transfer.json', import.meta.url)));
  const entry = { ...fixtures.ok.entry, wallet: f.operation.wallet, created_at: f.operation.created_at, expires_at: f.operation.created_at + 180 };
  const request = { op: 'marketActionHistory', entry, finalized: f.finalizedTimestamp, pages: f.pages, dapp: contracts.registrarTrust.dappId };
  // Use the actual configured DApp; registrar trust has a separate schema.
  const { CONFIG } = await import('../src/config.js'); request.dapp = CONFIG.dapp;
  const retention = { data: { blockchain: { transactions: { edges: [{ node: historical.values[0].dst_transaction }] } } } };
  assert.equal(run(request).state, 'needRetention');
  const absent = run({ ...request, retention }); assert.equal(absent.entry.outcome, 'rejected'); assert.equal(absent.entry.execution, false);
  assert.throws(() => run({ ...request, finalized: entry.expires_at + 1, retention }));
  assert.throws(() => run({ ...request, pages: [], retention }));
  assert.throws(() => run({ ...request, entry: { ...entry, execution: true, call_id: 'c'.repeat(64) }, retention }));
});

test('an unresolved transfer blocks even an already reviewed market action before signing or posting', async () => {
  const f = await fixture(), review = await f.service.prepare('73');
  const transfers = new WalletTransfers(f.dependencies);
  const transfer = await transfers.prepare({ recipients: B, token: 'NACKL', amount: '0.1', batchMode: false });
  await transfers.submit(transfer, password);
  assert.equal((await f.service.state()).blocked, true); assert.deepEqual((await f.service.state()).records, []);
  await assert.rejects(f.service.submit(review, password), /MARKET_PENDING/); assert.equal(f.state.sent, 1);
});

test('old downstream-pending marker migrates without losing its receipt; atomic reservation still forbids duplicate market work',async()=>{
 const f=await fixture(),indexedDB=new IDBFactory(),vault=new BrowserVault({indexedDB}),encrypted=await f.vault.read();await vault.create(encrypted);
 const row=validateOperation({version:1,kind:'invitation_rejection',entry:fixtures.ok.entry});await vault.reserveOperation(row,encrypted);
 const next={...row,entry:run({...fixtures.ok,calls:[],op:'marketActionReceipt'}).entry};await vault.updateOperation(row,next);
 // Recreate the marker written by the previous published policy.
 const db=await new Promise((resolve,reject)=>{const r=indexedDB.open('4all-web-wallet-v1');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(r.error);});
 const stores=[...db.objectStoreNames];await new Promise((resolve,reject)=>{const tx=db.transaction(stores[0],'readwrite');tx.objectStore(stores[0]).put(row.entry.message_id,`financial-lock:${A}`);tx.oncomplete=resolve;tx.onabort=()=>reject(tx.error);});db.close();
 const state=await vault.operationState(A);assert.equal(state.blocked,false);assert.deepEqual(state.records,[next]);
 const another=structuredClone(row);another.entry.message_id='1'.repeat(64);await assert.rejects(vault.reserveOperation(another,encrypted));assert.equal((await vault.operationState(A)).records.length,1);
 const transfer={version:1,kind:'transfer',entry:{message_id:'2'.repeat(64),body_hash:'3'.repeat(64),signer:key,wallet:A,recipients:[B],token:'NACKL',amount_each_nano:'1',batch_mode:false,created_at:1800000001,expires_at:1800000031,execution:null,progress:[{address:B,message_id:null,status:'pending'}],outcome:'pending'}};
 await vault.reserveOperation(transfer,encrypted);const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.length,2);assert.equal(saved.records.find(r=>r.kind==='invitation_rejection').entry.outcome,'pending');
 const completed={...next,entry:run({...fixtures.ok,op:'marketActionReceipt'}).entry};await vault.updateOperation(next,completed);assert.equal((await vault.operationState(A)).blocked,true,'late market completion must not clear the newer transfer lock');
});
