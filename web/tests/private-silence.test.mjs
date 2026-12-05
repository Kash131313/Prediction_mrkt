// PM5 v12 (22.11.2026) «молчание = согласие»: у частного пари с предложенным
// результатом сайт не предлагает «возврат по сроку» — контракт примет предложение.
import test from 'node:test';
import assert from 'node:assert/strict';
import { timeoutDetails } from '../src/generated/app/utils/market-timeout.js';

const event = (raw) => ({ status: 'active', cancelled: false, resolved: false, disputed: false,
  _raw: { status_code: 1, is_private: true, resolve_by: 1000, pending_winner: 255, ...raw } });

test('частное пари без предложения: возврат по сроку доступен', () => {
  const details = timeoutDetails(event({}), 1001);
  assert.equal(details.refund_mode, 1);
  assert.equal(details.ready, true);
});

test('частное пари с предложенным результатом: возврата по сроку нет', () => {
  assert.equal(timeoutDetails(event({ pending_winner: 1 }), 1001), null);
  assert.equal(timeoutDetails(event({ pending_winner: 2 }), 1001), null);
});

test('публичное событие: правило не меняется', () => {
  const details = timeoutDetails(event({ is_private: false, pending_winner: 1 }), 1001);
  assert.equal(details.refund_mode, 1);
});
