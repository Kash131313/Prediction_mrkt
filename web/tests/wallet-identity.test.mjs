import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { walletReader, verifyWalletAccount } from '../src/core/wallet-identity.js';
import { CONFIG } from '../src/config.js';

await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const fixtures = JSON.parse(await readFile(new URL('./fixtures/wallet-notification-identity.json', import.meta.url)));
const run = value => JSON.parse(execute(JSON.stringify(value)));
const chain = { call: async request => run(request) };
const accountInfo = f => run({ op: 'account', address: f.address, account: f.boc, abi: JSON.stringify(contracts.wallet) });
const templates = f => [contracts.walletCurrent, contracts.walletLegacy].map(tvc => run({ op: 'derive', tvc, abi: JSON.stringify(contracts.wallet), name: f.name, publicKey: f.publicKey }));

test('restoring historical wallet preserves its registered address and verifies both owner keys', async () => {
  for (const f of fixtures) {
    assert.ok(templates(f).every(t => t.address !== f.address));
    const reader = walletReader({ chain, contracts, config: CONFIG,
      fetchAccount: async address => address === CONFIG.market ? 'public market snapshot' : (assert.equal(address, f.address), f.boc),
      marketSnapshot: () => ({ get: async (name, input) => { assert.equal(name, 'getAddressByWalletName'); assert.equal(input.walletName, f.name); return { value0: f.address }; } }),
    });
    const binding = await reader.restore(f.publicKey, f.name);
    assert.equal(binding.address, f.address); assert.equal(binding.kind, 'existing'); assert.equal(binding.codeHash, f.codeHash);
    const overview = await reader.overview({ name: f.name, publicKey: f.publicKey, binding });
    assert.equal(overview.state, 'active'); assert.match(overview.nativeBalance, /^\d+(\.\d+)?$/);
    await assert.rejects(reader.restore('f'.repeat(64), f.name), /IDENTITY_MISMATCH/);
  }
});

test('inactive, foreign, unfinished, wrong name/market and unknown runtime never become owned wallets', async () => {
  const f = fixtures[0], original = accountInfo(f);
  const options = { address: f.address, publicKey: f.publicKey, name: f.name, market: CONFIG.market, codeHashes: templates(f).map(t => t.codeHash) };
  for (const change of [i => i.active = false, i => i.address = '0:' + 'f'.repeat(64), i => i.codeHash = 'f'.repeat(64),
    i => i.fields._ownerPubkey = '1', i => i.fields._pubkey = '1', i => i.fields._constructorFlag = false,
    i => i.fields._walletNameHash = '0', i => i.fields.predictionMarket = '0:' + 'f'.repeat(64)]) {
    const info = structuredClone(original); change(info);
    await assert.rejects(verifyWalletAccount(info, options));
  }
  await assert.rejects(verifyWalletAccount(original, { ...options, name: f.name.toUpperCase() }));
});

test('missing registration differs from an unavailable network; no guessed restore address', async () => {
  let result = '0:' + '0'.repeat(64), calls = 0;
  const reader = walletReader({ chain: { call: async () => { calls++; throw new Error('UNEXPECTED'); } }, contracts, config: CONFIG,
    fetchAccount: async () => { if (result === 'network') throw new Error('CHAIN_NETWORK'); return 'market'; },
    marketSnapshot: () => ({ get: async () => ({ value0: result }) }),
  });
  await assert.rejects(reader.restore(fixtures[0].publicKey, fixtures[0].name), /WALLET_RESTORE_NOT_FOUND/);
  assert.equal(calls, 0);
  result = 'network';
  await assert.rejects(reader.restore(fixtures[0].publicKey, fixtures[0].name), /CHAIN_NETWORK/);
  result = 'f'.repeat(64) + '::' + 'a'.repeat(64);
  await assert.rejects(reader.restore(fixtures[0].publicKey, fixtures[0].name), /INVALID_ADDRESS/);
});

test('new wallet availability is checked, and a prepared wallet is not shown as active', async () => {
  let registered = false;
  const f = fixtures[0];
  const reader = walletReader({ chain, contracts, config: CONFIG, fetchAccount: async () => 'market',
    marketSnapshot: () => ({ get: async () => ({ value0: registered ? f.address : '0:' + '0'.repeat(64) }) }),
  });
  const binding = await reader.create(f.publicKey, 'Synthetic_1');
  assert.equal(binding.kind, 'new');
  const identity = { publicKey: f.publicKey, name: 'Synthetic_1', binding };
  assert.equal((await reader.overview(identity)).state, 'unregistered');
  registered = true;
  await assert.rejects(reader.create(f.publicKey, 'Synthetic_1'), /WALLET_NAME_TAKEN/);
  await assert.rejects(reader.overview(identity), /IDENTITY_MISMATCH/);
});

test('registration requires the pinned live market code and exact current creation address', async () => {
  const f = fixtures[0];
  const [current] = templates(f); let codeHash = 'c'.repeat(64);
  const reader = walletReader({ contracts, config: CONFIG, fetchAccount: async () => 'market', marketSnapshot: () => {},
    chain: { call: async request => request.op === 'inspect' ? { active: true, codeHash } : chain.call(request) },
  });
  const identity = { name: f.name, publicKey: f.publicKey, binding: { address: current.address, codeHash: current.codeHash, kind: 'new' } };
  const trust = { enabled: true, version: 1, origin: CONFIG.api, marketCodeHash: codeHash };
  const context = await reader.registrationContext(identity, trust);
  assert.equal(context.walletCodeHash, current.codeHash);
  codeHash = 'f'.repeat(64);
  await assert.rejects(reader.registrationContext(identity, trust), /CODE_MISMATCH/);
  await assert.rejects(reader.registrationContext({ ...identity, binding: { ...identity.binding, address: f.address } }, trust), /IDENTITY_MISMATCH/);
  await assert.rejects(reader.registrationContext(identity, { ...trust, enabled: false }), /REGISTRATION_DISABLED/);
});

test('known owned wallet shares one balance snapshot, avoids registry reads, and signing forces a fresh account',async()=>{
 const f=fixtures[0];let reads=0,registry=0;
 const reader=walletReader({chain,contracts,config:CONFIG,fetchAccount:async address=>{assert.equal(address,f.address);reads++;await new Promise(r=>setTimeout(r,5));return f.boc;},marketSnapshot:()=>{registry++;throw Error('UNNECESSARY_REGISTRY');}});
 const identity={name:f.name,publicKey:f.publicKey,binding:{address:f.address,codeHash:f.codeHash,kind:'existing'}};
 const values=await Promise.all(Array.from({length:20},()=>reader.overview(identity)));assert.equal(reads,1);assert.equal(registry,0);assert.ok(values.every(v=>v.state==='active'));
 await reader.overview(identity);assert.equal(reads,1);await reader.snapshot(identity);assert.equal(reads,2);reader.invalidate(identity);await reader.overview(identity);assert.equal(reads,3);
 const cancelled=AbortSignal.abort();await assert.rejects(reader.overview(identity,cancelled));
});
