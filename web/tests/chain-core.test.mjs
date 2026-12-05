import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
const bytes = await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url));
await init({ module_or_path: bytes });
const assets = new URL('../../contracts/', import.meta.url);
const walletAbi = await readFile(new URL('PrivateNoteV3.abi.json', assets), 'utf8');
const run = request => JSON.parse(execute(JSON.stringify(request)));

test('WASM reads the real historical wallet identity without changing its address', async () => {
  const fixtures = JSON.parse(await readFile(new URL('./fixtures/wallet-notification-identity.json', import.meta.url)));
  for (const f of fixtures) {
    const info = run({ op: 'account', address: f.address, account: f.boc, abi: walletAbi });
    assert.equal(info.address, f.address); assert.equal(info.codeHash, f.codeHash);
    assert.equal(info.active, true);
    assert.deepEqual(run({ op: 'inspect', address: f.address, account: f.boc }), { address: f.address, active: true, codeHash: f.codeHash });
    assert.equal(BigInt(info.fields._ownerPubkey), BigInt('0x' + f.publicKey));
    assert.throws(() => run({ op: 'account', address: '0:' + 'f'.repeat(64), account: f.boc, abi: walletAbi }));
  }
});

test('derivation is case sensitive, deterministic, and depends on the approved creation template', async () => {
  const current = (await readFile(new URL('PrivateNoteV3-resource.tvc', assets))).toString('base64');
  const legacy = (await readFile(new URL('PrivateNoteV3.tvc', assets))).toString('base64');
  const request = { op: 'derive', publicKey: '1'.repeat(64), name: 'Synthetic_1', tvc: current, abi: walletAbi };
  const a = run(request); assert.match(a.address, /^0:[0-9a-f]{64}$/); assert.deepEqual(a, run(request));
  assert.notEqual(a.address, run({ ...request, name: 'synthetic_1' }).address);
  assert.notEqual(a.address, run({ ...request, tvc: legacy }).address);
  assert.throws(() => run({ ...request, name: 'invalid name' }));
  assert.throws(() => run({ ...request, publicKey: '1'.repeat(62) }));
});

test('browser chain core rejects sending, signing and malformed requests', () => {
  for (const op of ['send', 'sign', 'deploy', 'wallet_seed']) assert.throws(() => run({ op }));
  assert.throws(() => execute('{invalid'));
});
