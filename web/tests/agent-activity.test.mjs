import test from 'node:test';
import assert from 'node:assert/strict';
import { describeEntry, amountText, logTime } from '../src/agent-activity.js';

const JON = '0:07b4a18b45654ff40f57caec127b4672aed218418944589bcb3edd43ef015b00';
const base = { id: 'a'.repeat(64), grantId: 'b'.repeat(64), label: 'Gosha', state: 'done', createdAt: 1794436693000, outcome: 'ok', money: false, brief: {} };

test('amounts are shown in whole tokens', () => {
  assert.equal(amountText('1000000000', 'NACKL'), '1'); assert.equal(amountText('7000001', 'USDC'), '7.000001');
  assert.equal(amountText('1500000000', 'SHELL'), '1.5'); assert.equal(amountText('bad', 'NACKL'), 'bad');
});

test('log: the real test transfer is readable and marked as money', () => {
  const sent = describeEntry({ ...base, operation: 'transfer.execute', money: true, brief: { recipients: 'Jon', token: 'NACKL', amount: '1', batchMode: false }, review: { recipients: [JON], token: 'NACKL', totalNano: '1000000000' } });
  assert.equal(sent.title, 'ПЕРЕВОД'); assert.equal(sent.money, true); assert.equal(sent.ok, true); assert.equal(sent.status, 'выполнено');
  assert.equal(sent.details, '1 NACKL → Jon (0:07b4a1…5b00)');
  const prepared = describeEntry({ ...base, operation: 'transfer.prepare', brief: { recipients: 'Jon', token: 'NACKL', amount: '1' } });
  assert.match(prepared.title, /деньги не ушли/); assert.equal(prepared.money, false);
  assert.equal(describeEntry({ ...base, operation: 'transfer.execute', money: true, outcome: 'AGENT_EXECUTION_UNCERTAIN' }).status, 'ошибка: результат неизвестен — проверьте операции в кошельке');
  assert.equal(describeEntry({ ...base, operation: 'transfer.execute', money: true, outcome: null, state: 'running' }).status, 'выполняется');
});

test('log: exchange, market, likes, reads and English', () => {
  const swap = describeEntry({ ...base, operation: 'exchange.execute', money: true, review: { quote: { from_token: 'USDC', to_token: 'SHELL', amount_in_nano: '100000', amount_out_nano: '9000000000' } } });
  assert.equal(swap.title, 'ОБМЕН'); assert.equal(swap.details, '0.1 USDC → 9 SHELL');
  const bet = describeEntry({ ...base, operation: 'market.execute', money: true, brief: { action: 'bet', eventId: '13', selection: { tokenId: 3, outcomeIndex: 1, amountNano: '50000' } }, review: { title: 'BTC' } });
  assert.equal(bet.details, 'ставка · #13 · 0.05 USDC · «BTC»');
  assert.equal(describeEntry({ ...base, operation: 'community.like', brief: { eventId: '13' } }).details, '#13');
  assert.equal(describeEntry({ ...base, operation: 'wallet.overview' }).title, 'Посмотрел баланс');
  assert.equal(describeEntry({ ...base, operation: 'wallet.overview' }, true).title, 'Viewed the balance');
  assert.equal(describeEntry({ ...base, operation: 'transfer.execute', money: true, review: { recipients: [JON], token: 'NACKL', totalNano: '1000000000' } }, true).title, 'TRANSFER');
  assert.equal(describeEntry({ ...base, operation: 'something.new' }).title, 'something.new', 'неизвестная операция показывается как есть');
  assert.match(logTime(1794436693000), /\d{2}\.\d{2}/);
});
