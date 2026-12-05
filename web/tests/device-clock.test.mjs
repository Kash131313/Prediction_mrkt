import test from 'node:test';
import assert from 'node:assert/strict';
import { checkDeviceClock, clockWrong, clockMessage, CLOCK_LIMIT_MS } from '../src/core/device-clock.js';

const server = Date.parse('Wed, 11 Nov 2026 18:34:01 GMT');
const reply = date => async (url, options) => {
  assert.equal(options.method, 'HEAD'); assert.equal(options.cache, 'no-store');
  return { headers: new Headers(date ? { date } : {}) };
};

test('device clock: accurate, behind by hours, ahead, and no answer', async () => {
  let s = await checkDeviceClock({ fetchImpl: reply('Wed, 11 Nov 2026 18:34:01 GMT'), now: () => server + 600 });
  assert.equal(clockWrong(s), false);
  s = await checkDeviceClock({ fetchImpl: reply('Wed, 11 Nov 2026 18:34:01 GMT'), now: () => server - 5 * 3600_000 - 2 * 60_000 });
  assert.equal(clockWrong(s), true);
  assert.match(clockMessage('ru', s), /отстают на 5 ч 2 мин/);
  assert.match(clockMessage('ru', s), /Дата и время сети/);
  s = await checkDeviceClock({ fetchImpl: reply('Wed, 11 Nov 2026 18:34:01 GMT'), now: () => server + CLOCK_LIMIT_MS + 5_000 });
  assert.equal(clockWrong(s), true);
  assert.match(clockMessage('en', s), /ahead by 1 min/);
  // Без заголовка или без связи прежний результат не меняется.
  assert.equal(clockWrong(await checkDeviceClock({ fetchImpl: reply(null) })), true);
  assert.equal(clockWrong(await checkDeviceClock({ fetchImpl: async () => { throw new Error('offline'); } })), true);
  assert.equal(clockWrong(await checkDeviceClock({ fetchImpl: reply('Wed, 11 Nov 2026 18:34:01 GMT'), now: () => server })), false);
});
