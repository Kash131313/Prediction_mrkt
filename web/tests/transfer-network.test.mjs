import test from 'node:test';
import assert from 'node:assert/strict';
import { readMessages, readFinalized, submitTransfer } from '../src/core/transfer-network.js';
import { recipientList, transferIntent, humanAmount } from '../src/core/transfer-model.js';
import { CONFIG } from '../src/config.js';
const A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64);
const entry = { message_id: 'd'.repeat(64), body_hash: 'e'.repeat(64), signer: 'f'.repeat(64), wallet: A, recipients: [B], token: 'NACKL',
  amount_each_nano: '1', batch_mode: false, created_at: 1_800_000_000, expires_at: 1_800_000_030, execution: null,
  progress: [{ address: B, message_id: null, status: 'pending' }], outcome: 'pending' };

test('recipient separators, foreign DApp labels and exact amounts are preserved without a fake registry address', () => {
  const foreign = 'c'.repeat(64) + '::' + 'b'.repeat(64);
  const refs = recipientList(`${foreign}, OtherName;\n${A}`, true);
  assert.equal(refs[0].dapp, 'c'.repeat(64)); assert.equal(refs[0].address, B); assert.equal(refs[0].value, foreign);
  assert.equal(refs[1].name, 'OtherName'); assert.equal(refs[1].address, undefined); assert.equal(refs[2].dapp, null);
  assert.throws(() => transferIntent(A, [B, B], 'NACKL', '1', true), /DUPLICATE/);
  assert.equal(humanAmount('0.000001', 'USDC'), '1'); assert.throws(() => humanAmount('0.0000001', 'USDC'));
  assert.throws(() => recipientList(B + ',' + A, false), /COUNT/);
});

test('receipt queries are fixed, chunked and reject missing aliases instead of claiming absence', async () => {
  const ids = Array.from({ length: 33 }, (_, n) => n.toString(16).padStart(64, '0')); let calls = 0;
  const result = await readMessages(ids, { pause: async () => {}, fetchImpl: async (_, options) => {
    calls++; const query = JSON.parse(options.body).query;
    const count = (query.match(/:message\(/g) || []).length; assert.ok(count <= 32);
    return Response.json({ data: { blockchain: Object.fromEntries(Array.from({ length: count }, (_, i) => ['m' + i, null])) } });
  } });
  assert.equal(calls, 2); assert.equal(result.length, 33);
  await assert.rejects(readMessages(['" injection'], { fetchImpl: async () => { throw new Error('MUST_NOT_FETCH'); } }));
  await assert.rejects(readMessages([ids[1]], { pause: async () => {}, fetchImpl: async () => Response.json({ data: { blockchain: {} } }) }));
  assert.equal(await readFinalized({ fetchImpl: async () => Response.json({ data: { blockchain: { finalizedTimestamp: 1_800_000_000 } } }) }), 1_800_000_000);
});

test('a REST acknowledgement is only node acceptance; lost replies resend the same signature, explicit rejection does not', async () => {
  let calls = 0;
  const fetchImpl = async (url, options) => {
    calls++; assert.equal(url, 'https://mainnet.ackinacki.org/v2/messages'); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
    const [body] = JSON.parse(options.body); assert.equal(body.id, entry.message_id); assert.equal(body.dapp_id, CONFIG.dapp);
    assert.equal(body.account_id, A.slice(2)); assert.equal(body.thread_id, null); assert.equal(body.ext_message_token, null);
    return Response.json([{ id: entry.message_id, error: false }]);
  };
  const prepared = { entry, body: 'YWJj' }, now = () => 1_800_000_000_000;
  assert.deepEqual(await submitTransfer(prepared, { fetchImpl, now }), { acceptedByNode: true });
  assert.equal(entry.execution, null); assert.equal(entry.outcome, 'pending');
  const pause = async () => {};
  await assert.rejects(submitTransfer(prepared, { now, pause, fetchImpl: async () => { calls++; throw new Error('lost'); } }), /SUBMISSION_UNKNOWN/);
  assert.equal(calls, 5);
  // Сбой связи, затем успех: та же подпись, без новой операции.
  let flaky = 0; const ids = new Set();
  assert.deepEqual(await submitTransfer(prepared, { now, pause, fetchImpl: async (url, options) => { flaky++; ids.add(JSON.parse(options.body)[0].id); if (flaky < 3) throw new TypeError('network'); return Response.json([{ id: entry.message_id, error: false }]); } }), { acceptedByNode: true });
  assert.equal(flaky, 3); assert.equal(ids.size, 1);
  // Временная ошибка сервера ноды — повторяем; явный отказ — нет.
  let busy = 0; await submitTransfer(prepared, { now, pause, fetchImpl: async () => { busy++; return busy < 2 ? new Response('', { status: 503 }) : Response.json([{ id: entry.message_id, error: false }]); } }); assert.equal(busy, 2);
  let rejected = 0; await assert.rejects(submitTransfer(prepared, { now, pause, fetchImpl: async () => { rejected++; return Response.json([{ result: 'queued', error: 'rejected' }]); } }), /SUBMISSION_UNKNOWN/); assert.equal(rejected, 1);
  await assert.rejects(submitTransfer(prepared, { now: () => 1_800_000_030_000, fetchImpl }), /TRANSFER_EXPIRED/); assert.equal(calls, 5);
});

test('one-attempt confirmation reads do not hide nested retries on HTTP or GraphQL errors',async()=>{
 for(const graphqlError of [false,true]){let calls=0;await assert.rejects(readMessages(['a'.repeat(64)],{maxAttempts:1,pause:async()=>assert.fail('hidden retry'),fetchImpl:async()=>{calls++;return graphqlError?Response.json({errors:[{message:'All BK API endpoints failed'}]}):new Response('',{status:503});}}));assert.equal(calls,1);}
});
