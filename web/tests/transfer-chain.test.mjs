import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { publicKey, signBytes } from '../src/core/wallet-crypto.js';
import { unhex } from '../src/core/bytes.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const abi = await readFile(new URL('../../contracts/PrivateNoteV3.abi.json', import.meta.url), 'utf8');
const run = request => JSON.parse(execute(JSON.stringify({ ...request, abi })));
const historical = JSON.parse(await readFile(new URL('./fixtures/georgy-jon-transfer.json', import.meta.url)));
const expired = JSON.parse(await readFile(new URL('./fixtures/jon-georgy-transfer-not-executed.json', import.meta.url)));
const phrase = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';
const key = await publicKey(phrase), A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64), C = '0:' + 'c'.repeat(64);

test('WASM prepares and verifies single/batch signatures with exact uint128 amounts and native headers', async () => {
  for (const batchMode of [false, true]) {
    const input = { address: A, publicKey: key, recipients: batchMode ? [B, C] : [B], token: 'NACKL',
      amountEachNano: '9007199254740993001', batchMode, nowMs: 1_800_000_000_123 };
    const unsigned = run({ ...input, op: 'transferPrepare' });
    const signature = await signBytes(phrase, unhex(unsigned.hashToSign, 32), key);
    const prepared = run({ ...input, op: 'transferAttach', signature });
    assert.equal(prepared.entry.amount_each_nano, input.amountEachNano);
    assert.equal(prepared.entry.expires_at, 1_800_000_030); assert.equal(prepared.entry.created_at, 1_800_000_000);
    assert.deepEqual(run({ op: 'transferDecode', message: { id: prepared.entry.message_id, boc: prepared.body } }), prepared.entry);
    assert.throws(() => run({ ...input, recipients: [C], op: 'transferAttach', signature }));
    assert.throws(() => run({ ...input, op: 'transferAttach', signature: '00'.repeat(64) }));
  }
});

test('real historical Georgy → Jon transfer is verified from signed BOC and finalized credit', () => {
  const entry = run({ op: 'transferDecode', message: historical.values[0] });
  assert.equal(entry.amount_each_nano, '1500000000'); assert.equal(entry.token, 'NACKL');
  const source = run({ op: 'transferReceipt', entry, message: historical.values[0], recipients: [] });
  assert.equal(source.execution, true); assert.equal(source.outcome, 'pending');
  const receipt = run({ op: 'transferReceipt', entry: source, message: historical.values[0], recipients: historical.values.slice(1) });
  assert.equal(receipt.outcome, 'delivered'); assert.equal(receipt.progress[0].status, 'credited');
  // Index omission cannot undo an earlier credit proof for the identical output.
  assert.equal(run({ op: 'transferReceipt', entry: receipt, message: historical.values[0], recipients: [] }).outcome, 'delivered');
});

test('substituted amount, recipient, signer, raw cells, or non-finalized transactions cannot prove delivery', () => {
  const original = run({ op: 'transferDecode', message: historical.values[0] });
  for (const change of [e => e.amount_each_nano = '1', e => e.signer = 'f'.repeat(64), e => e.body_hash = 'f'.repeat(64),
    e => { e.recipients[0] = C; e.progress[0].address = C; }, e => e.created_at++]) {
    const entry = structuredClone(original); change(entry);
    assert.throws(() => run({ op: 'transferReceipt', entry, message: historical.values[0], recipients: historical.values.slice(1) }));
  }
  const pending = structuredClone(historical.values[0]); pending.dst_transaction.status_name = 'Preliminary';
  assert.throws(() => run({ op: 'transferReceipt', entry: original, message: pending, recipients: [] }));
  const replaced = structuredClone(historical.values[0]); replaced.dst_transaction.id = 'f'.repeat(64);
  assert.throws(() => run({ op: 'transferReceipt', entry: original, message: replaced, recipients: [] }));
  const missingCredit = structuredClone(historical.values[2]); missingCredit.dst_transaction = null;
  assert.equal(run({ op: 'transferReceipt', entry: original, message: historical.values[0], recipients: [missingCredit] }).outcome, 'pending');
});

test('expired unused transfer needs finalized network time, known code and later account timestamp proof', () => {
  const account = expired.accountResponse.data.blockchain.account.info.boc;
  const info = run({ op: 'inspect', account, address: expired.operation.wallet });
  const request = { op: 'transferExpired', entry: expired.operation, account, codeHashes: [info.codeHash], finalized: expired.finalizedTimestamp };
  assert.equal(run(request).outcome, 'rejected'); assert.equal(run(request).execution, false);
  for (const invalid of [{ ...request, finalized: expired.operation.expires_at + 29 }, { ...request, codeHashes: ['f'.repeat(64)] },
    { ...request, entry: { ...expired.operation, signer: 'f'.repeat(64) } }, { ...request, account: 'bad' }]) assert.throws(() => run(invalid));
});

test('transfer builder rejects zero/duplicate/self recipients, wrong tokens and amount overflow', () => {
  const request = { op: 'transferPrepare', address: A, publicKey: key, recipients: [B], token: 'USDC', amountEachNano: '1', batchMode: false, nowMs: 1_800_000_000_000 };
  for (const change of [r => r.recipients = [A], r => r.recipients = ['0:' + '0'.repeat(64)], r => { r.recipients = [B, B]; r.batchMode = true; },
    r => r.token = 'VMSHELL', r => r.amountEachNano = '0', r => r.amountEachNano = '340282366920938463463374607431768211456', r => r.nowMs = -1]) {
    const value = structuredClone(request); change(value); assert.throws(() => run(value));
  }
});
