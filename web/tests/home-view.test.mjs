import test from 'node:test';
import assert from 'node:assert/strict';
import {homeTasks, homeHtml, paintEvents} from '../src/home-view.js';

const me = '0:' + '1'.repeat(64);
const event = (id, changes = {}) => ({id, title: 'Event ' + id, category: 'crypto', status: 1, winner: 255, isPrivate: false, isPublished: false,
  refundable: false, createdAt: 1, bettingDeadline: 100, deadline: 200, resolveBy: 300, coolingEnd: 0, disputeExpiresAt: 0,
  totalPool: '2', tokenId: 3, betCount: 2, outcomes: [{index: 1, name: 'Yes', pool: '1'}, {index: 2, name: 'No', pool: '1'}], ...changes});
const position = (betId, eventId, outcome, changes = {}) => ({betId, eventId, owner: me, owned: true, outcome, amountNano: '1000000', amount: '1', claimed: false, ...changes});

test('home separates active bets from claimable winnings and refunds', () => {
  const data = {created: [], invited: [], events: [event('1'), event('2', {status: 5, winner: 1}), event('3', {status: 5, winner: 2}), event('4', {status: 6, refundable: true}), event('5', {status: 5, winner: 1})],
    positions: [position('10', '1', 1), position('11', '2', 1), position('12', '3', 1), position('13', '4', 2), position('14', '5', 1, {claimed: true}), position('15', '2', 1)]};
  const {tasks, bets} = homeTasks(data, 50);
  assert.deepEqual(bets.map(b => b.event.id), ['1']);
  assert.deepEqual(tasks.map(t => [t.kind, t.event.id]), [['win', '2'], ['refund', '4']]);
});

test('home asks the creator to announce a result and the opponent to answer an invitation', () => {
  const data = {created: ['6'], invited: ['7', '8'], positions: [],
    events: [event('6'), event('7', {isPrivate: true, inviteAccepted: false}), event('8', {isPrivate: true, inviteAccepted: true})]};
  assert.deepEqual(homeTasks(data, 250).tasks.map(t => [t.kind, t.event.id]), [['announce', '6']]);
  assert.deepEqual(homeTasks(data, 50).tasks.map(t => [t.kind, t.event.id]), [['invite', '7']]);
});

test('home markup escapes the wallet name and has both languages', () => {
  assert.ok(homeHtml({lang: 'ru', name: '<b>x</b>', unread: 0}).includes('&lt;b&gt;x&lt;/b&gt;'));
  assert.ok(homeHtml({lang: 'en', name: 'a', unread: 2}).includes('Top up'));
  assert.ok(homeHtml({lang: 'ru', name: 'a', unread: 0}).includes('Пополнить'));
});

test('open event cards show only total pool and total people, nothing per outcome', () => {
  const box = {innerHTML: '', className: '', style: {}}, root = {querySelector: () => box};
  paintEvents(root, [event('1', {outcomes: [{index: 1, name: 'Yes', pool: '0.06'}, {index: 2, name: 'No', pool: '2.02'}]})], 'ru', 50, {counts: {1: {total: 3, outcomes: [1, 2]}}});
  assert.match(box.innerHTML, /Пул 2 USDC · 3 чел\./);
  assert.match(box.innerHTML, /<div class="h4-out">Yes<\/div>/);
  assert.doesNotMatch(box.innerHTML, /Yes · |No · |%|0\.06|2\.02/);
});

test('balance shows at most 4 decimals and never rounds up', async () => {
  const {shortAmount} = await import('../src/ui-kit.js');
  assert.equal(shortAmount('137.357997999'), '137.3579');
  assert.equal(shortAmount('7.000001'), '7');
  assert.equal(shortAmount('13'), '13');
  assert.equal(shortAmount('0.00009'), '0');
  assert.equal(shortAmount('12.5'), '12.5');
});

test('device transfer journal hides operations already present in wallet history', async () => {
  const {pendingOperations} = await import('../src/core/transfer-journal.js');
  const op = id => ({entry: {message_id: id, progress: [{message_id: 'p' + id}]}});
  const ops = [op('a'), op('b'), op('c')];
  assert.deepEqual(pendingOperations(ops, [{id: 'a'}, {id: 'pb'}]).map(x => x.record.entry.message_id), ['c']);
});

test('history order: only waiting transfers on top, failed attempts by date, hidden ones removed', async () => {
  const {historyItems} = await import('../src/core/transfer-journal.js');
  const op = (id, created, execution, status) => ({entry: {message_id: id, created_at: created, execution, progress: [{message_id: id, status}]}});
  const ops = [op('failed', 100, false, 'not_sent'), op('waiting', 50, null, 'sent'), op('gone', 300, false, 'not_sent')];
  const rows = [{id: 'new', timestamp: 400}, {id: 'mid', timestamp: 200}, {id: 'old', timestamp: 10}];
  assert.deepEqual(historyItems(ops, rows, new Set(['gone', 'mid'])).map(x => x.id), ['waiting', 'new', 'failed', 'old']);
  assert.deepEqual(historyItems([op('ms', 250000, false, 'not_sent')].map(o => ({entry: {...o.entry, created_at: 250 * 1000 * 1e9}})), rows).map(x => x.id)[0], 'ms');
});

test('home balance always shows exactly two decimals and never rounds up', async () => {
  const {balanceAmount} = await import('../src/ui-kit.js');
  assert.equal(balanceAmount('52.131399'), '52.13');
  assert.equal(balanceAmount('52.139999'), '52.13');
  assert.equal(balanceAmount('9'), '9.00');
  assert.equal(balanceAmount('4.5'), '4.50');
  assert.equal(balanceAmount('0'), '0.00');
  assert.equal(balanceAmount('0.004'), '<0.01');
  assert.equal(balanceAmount('0.01'), '0.01');
});
