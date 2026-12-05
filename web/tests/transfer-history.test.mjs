import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { readTransferHistory, finalizedCursor } from '../src/core/transfer-history.js';
import { CONFIG } from '../src/config.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const run = request => JSON.parse(execute(JSON.stringify(request)));
const f = JSON.parse(await readFile(new URL('./fixtures/jon-transfer-expired-history.json', import.meta.url)));
const historical = JSON.parse(await readFile(new URL('./fixtures/georgy-jon-transfer.json', import.meta.url)));
const historicalAbi = await readFile(new URL('../../contracts/PrivateNoteV3.abi.json', import.meta.url), 'utf8');
const retention = { data: { blockchain: { transactions: { edges: [{ node: historical.values[0].dst_transaction }] } } } };
const request = { op: 'transferHistory', entry: f.operation, finalized: f.finalizedTimestamp, pages: f.pages, dapp: CONFIG.dapp };

test('explicit exhausted finalized history plus an older retained transaction proves non-execution', () => {
  assert.equal(run(request).state, 'needRetention');
  const proof = run({ ...request, retention }); assert.equal(proof.state, 'absent'); assert.equal(proof.entry.execution, false);
  assert.equal(proof.entry.outcome, 'rejected');
  assert.throws(() => run({ ...request, finalized: f.operation.expires_at + 1, retention }));
  assert.throws(() => run({ ...request, pages: [], retention }));
  const missingInfo = structuredClone(f.pages); missingInfo[0].data.blockchain.account.transactions.pageInfo = null;
  assert.throws(() => run({ ...request, pages: missingInfo, retention }));
  const badRetention = structuredClone(retention); badRetention.data.blockchain.transactions.edges[0].node.id = 'f'.repeat(64);
  assert.throws(() => run({ ...request, retention: badRetention }));
});

test('the signed input embedded in account history recovers a missing message index; false pageInfo never proves exhaustion', () => {
  const abi = JSON.stringify(JSON.parse(historicalAbi));
  const entry = run({ op: 'transferDecode', message: historical.values[0], abi });
  const page = { data: { blockchain: { account: { transactions: { edges: [{ cursor: 'next', node: { ...historical.values[0].dst_transaction, account_addr: entry.wallet } }], pageInfo: { hasNextPage: false } } } } } };
  const base = { op: 'transferHistory', entry, finalized: entry.expires_at + 2, dapp: CONFIG.dapp, pages: [page] };
  const found = run(base); assert.equal(found.state, 'found'); assert.equal(found.message.id, entry.message_id);
  assert.equal(run({ ...base, entry: { ...entry, message_id: 'f'.repeat(64) } }).state, 'continue');
  const foreign = structuredClone(page); foreign.data.blockchain.account.transactions.edges[0].node.account_addr = 'f'.repeat(64) + '::' + entry.wallet.slice(2);
  assert.throws(() => run({ ...base, pages: [foreign] }));
});

test('history fetch pins finality, every page and retention to one node and escapes the time range', async () => {
  const calls = [];
  const result = await readTransferHistory(f.operation, { chain: { call: async request => run(request) }, pause: async () => {}, fetchImpl: async (url, options) => {
    calls.push(url); const query = JSON.parse(options.body).query;
    if (query.includes('finalizedTimestamp')) return Response.json({ data: { blockchain: { finalizedTimestamp: f.finalizedTimestamp } } });
    if (query.includes('account(account_id')) {
      assert.ok(query.includes(CONFIG.dapp)); assert.ok(query.includes('allow_latest_inconsistent_data:false'));
      assert.ok(query.includes('after:' + JSON.stringify(finalizedCursor(f.operation.created_at - 1801))));
      return Response.json(f.pages[0]);
    }
    return Response.json(retention);
  } });
  assert.equal(result.entry.outcome, 'rejected'); assert.deepEqual(new Set(calls), new Set([CONFIG.graphql[0]]));
});
