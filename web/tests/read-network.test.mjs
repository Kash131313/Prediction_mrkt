import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchAccount } from '../src/core/read-network.js';
import { CONFIG } from '../src/config.js';
test('read-only account loading retries a GraphQL queue error on the sole primary endpoint', async () => {
  const calls = [], waits = [];
  const account = await fetchAccount(CONFIG.market, {
    pause: async ms => waits.push(ms),
    fetchImpl: async (url, options) => {
      calls.push({ url, options });
      return Response.json(calls.length === 1 ? { errors: [{ message: 'queue is full' }] }
        : { data: { blockchain: { account: { info: { boc: 'synthetic-public-boc' } } } } });
    },
  });
  assert.equal(account, 'synthetic-public-boc'); assert.deepEqual(waits, [500]);
  assert.equal(calls[1].url, CONFIG.graphql[0]); assert.equal(calls[0].options.credentials, 'omit');
  assert.ok(calls[0].options.body.includes(CONFIG.dapp));
});
test('failed reads are bounded, do not become empty data, and cancellation prevents new requests', async () => {
  let calls = 0;
  await assert.rejects(fetchAccount(CONFIG.market, { pause: async () => {}, fetchImpl: async () => { calls++; return new Response('unavailable', { status: 503 }); } }));
  assert.equal(calls, 8);
  await assert.rejects(fetchAccount(CONFIG.market, { signal: AbortSignal.abort(), fetchImpl: async () => { calls++; } }));
  assert.equal(calls, 8);
});
