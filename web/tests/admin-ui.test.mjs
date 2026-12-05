import test from 'node:test';
import assert from 'node:assert/strict';
import {rateToFraction, fractionToRate, adminReviewHTML, adminSettingsHTML} from '../src/admin-ui.js';

test('exchange rate converts between "1 FROM = X TO" and contract fraction with token decimals', () => {
  // 1 NACKL = 0.5 USDC: amountOut(nano USDC) = 1e9 * num / den = 500000
  const f = rateToFraction('0.5', 1, 3);
  assert.equal(BigInt(1_000_000_000) * BigInt(f.num) / BigInt(f.den), 500000n);
  assert.equal(fractionToRate(f.num, f.den, 1, 3), '0.5');
  assert.deepEqual(rateToFraction('2', 1, 2), {num: '2', den: '1'});
  assert.equal(fractionToRate('2', '1', 1, 2), '2');
  assert.equal(fractionToRate('1', '3', 2, 1), '0.333333333');
  assert.deepEqual(rateToFraction('1,25', 3, 1), {num: '1250', den: '1'});
  for (const bad of ['0', '', 'abc', '-1', '1e3']) assert.throws(() => rateToFraction(bad, 1, 2));
  assert.equal(fractionToRate('0', '1', 1, 2), '—');
});

test('review shows human amounts, public-comment warning and escapes text', () => {
  const html = adminReviewHTML({kind: 'withdraw', request: {source: 'msig', token: 'USDC', amount: '1500000', dest: '0:' + 'b'.repeat(64)}});
  assert.match(html, /1\.5 USDC/);
  const rate = adminReviewHTML({kind: 'exchange', request: {kind: 'rate', from: 1, to: 2, num: '3', den: '2'}, reviewed: {before: ['1', '1', '1', '0', '0']}});
  assert.match(rate, /Было<\/span><strong>1 NACKL = 1 SHELL/);
  assert.match(rate, /1 NACKL = 1\.5 SHELL/);
  const decision = adminReviewHTML({kind: 'resolution', request: {event_id: 5, pay_winners: true, winner: 2, return_deposit: true, comment: '<b>x</b>'}});
  assert.match(decision, /Выплатить победителям: исход 2/);
  assert.match(decision, /виден всем/);
  assert.doesNotMatch(decision, /<b>x/);
});

test('settings list hides retired screenshot switch', () => {
  const html = adminSettingsHTML({configs: [{key: 64, value: '0'}, {key: 10, value: '100000000'}]}, 'ru');
  assert.doesNotMatch(html, /data-admin-config="64"/);
  assert.match(html, /data-admin-config="10"/);
});

test('node rejection reason is kept short and printable for the admin', async () => {
  const {nodeReason} = await import('../src/core/admin-actions.js');
  assert.equal(nodeReason({message: 'Contract execution failed', data: {exit_code: 100}}), 'Contract execution failed · exit code 100');
  assert.equal(nodeReason('bad\nline'), 'bad line');
  assert.ok(nodeReason({message: 'x'.repeat(500)}).length <= 300);
});

test('public events list survives two network failures', async () => {
  const {EventsClient} = await import('../src/core/events-client.js');
  let calls = 0;
  const body = JSON.stringify({version: 1, revision: 'a'.repeat(64), catalog: {events: []}, counts: {}});
  const client = new EventsClient({storage: null, fetchImpl: async () => { calls++; if (calls < 3) throw new TypeError('network'); return new Response(body, {status: 200, headers: {ETag: '"x"'}}); }});
  const out = await client.publicRead();
  assert.equal(calls, 3);
  assert.deepEqual(out.catalog.events, []);
  client.close();
});

test('site engine (/engine/<id>) is the same module as the freshly built public/sdk', async () => {
  const {readFile} = await import('node:fs/promises');
  const engine = JSON.parse(await readFile(new URL('../src/generated/engine.json', import.meta.url)));
  for (const [file, rel] of [['fourall_web_chain_bg.wasm', engine.wasm], ['fourall_web_chain.js', engine.module]]) {
    const built = await readFile(new URL('../public/sdk/' + file, import.meta.url));
    const served = await readFile(new URL('../public' + rel, import.meta.url));
    assert.ok(built.equals(served), file + ': public/engine отстаёт от public/sdk — запустите node scripts/build-chain.mjs');
  }
});

test('node "redirection to the Block Producer has failed" is a transient error: same signature is resent', async () => {
  const {isTransientNodeError} = await import('../src/core/transfer-network.js');
  const redirect = {message: 'The message redirection to the Block Producer has failed: error sending request for url (http://x145725.mainbk.ackinacki.org/v2/messages) (source: client error (Connect))', code: 'INTERNAL_ERROR'};
  assert.equal(isTransientNodeError(redirect), true);
  assert.equal(isTransientNodeError({message: 'Contract execution failed', data: {exit_code: 100}}), false);
  const {submitAdminAction} = await import('../src/core/admin-actions.js');
  const {readFile} = await import('node:fs/promises');
  const f = JSON.parse(await readFile(new URL('./fixtures/admin-actions.json', import.meta.url))).config.prepared;
  let calls = 0;
  const out = await submitAdminAction(f, {now: () => 1800000000123, pause: async () => {}, fetchImpl: async () => { calls++; return new Response(JSON.stringify(calls < 3 ? [{error: redirect}] : [{id: f.entry.message_id, result: 'ok'}])); }});
  assert.deepEqual(out, {acceptedByNode: true}); assert.equal(calls, 3);
});

test('screen config dependencies match the chain module for every setting', async () => {
  const {CONFIG_DEPENDENCIES} = await import('../src/generated/admin-config-view.js');
  const {readFile} = await import('node:fs/promises');
  const rs = await readFile(new URL('../chain-core/src/generated/admin-config.rs', import.meta.url), 'utf8');
  const body = rs.slice(rs.indexOf('pub(super) fn dependencies'), rs.indexOf('fn validate_bounds'));
  const fromRust = Object.fromEntries([...body.matchAll(/^\s+(\d+) => vec!\[([\d, ]*)\]/gm)].map(m => [m[1], m[2].split(',').map(x => Number(x.trim())).filter(Number.isFinite)]));
  assert.deepEqual(fromRust, Object.fromEntries(Object.entries(CONFIG_DEPENDENCIES).map(([k, v]) => [k, [...v]])));
});

test('event payouts: own claim shows one amount button, general settlement only when others still wait', async () => {
  const {settlementMarkup} = await import('../src/generated/app/utils/market-settlement.js');
  const pending = {event_id: 28, status: 6, bet_token: 1, next_index: 0, total: 1, batch_size: 8, completed: false, frozen: false, can_continue: true};
  assert.equal(settlementMarkup(pending, false, 'ru', true), '');
  assert.match(settlementMarkup(pending, false, 'ru', false), /Отправить выплаты остальным участникам/);
  assert.match(settlementMarkup(pending, false, 'ru', false), /бесплатно/);
  assert.doesNotMatch(settlementMarkup({...pending, next_index: 1, completed: true, can_continue: false}, false, 'ru'), /<button/);
});
