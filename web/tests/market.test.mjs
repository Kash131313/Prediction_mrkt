import test from 'node:test';
import assert from 'node:assert/strict';
import { readPublicCatalog, safeSource } from '../src/core/market.js';

function fixture(override = {}) {
  const responses = { getTotalEvents: { value0: '2' }, getEventMeta: { status: '1', outcomeCount: '2', isPrivate: false,
    isPublished: false, creator: '0:' + 'a'.repeat(64), createdAt: '1', deadline: '200', totalPool: '1234567', winner: '255' },
    getEventText: { title: '<script>test</script>', category: 'Crypto', sources: 'javascript:alert(1)', conditions: 'Original' },
    getEventTimingV2: { bettingDeadline: '100', coolingEnd: '0', resolveBy: '300', disputeExpiresAt: '0' },
    getEventToken: { value0: '3' }, getEventBetCount: { value0: '0' }, getOutcomeName: { value0: 'Yes' },
    getOutcomePools: { privatePool: '1', publicPool: '2' }, ...override };
  return { get: async name => structuredClone(responses[name]) };
}
test('guest catalog preserves original text and exact USDC amounts, without floating point', async () => {
  const events = await readPublicCatalog(fixture());
  assert.deepEqual(events.map(e => e.id), ['2', '1']);
  assert.equal(events[0].totalPool, '1.234567');
  assert.equal(events[0].outcomes[0].pool, '0.000003');
  assert.equal(events[0].title, '<script>test</script>');
  assert.equal(safeSource(events[0].source), null);
});
test('unpublished private records are excluded before reading their contents', async () => {
  let privateTextRead = false;
  const events = await readPublicCatalog({ get: async name => {
    if (name === 'getTotalEvents') return { value0: '1' };
    if (name === 'getEventMeta') return { isPrivate: true, isPublished: false };
    privateTextRead = true; throw new Error('PRIVATE_DATA_READ');
  } });
  assert.deepEqual(events, []); assert.equal(privateTextRead, false);
});
test('incomplete chain data is not silently displayed as a zero balance or skipped event', async () => {
  for (const change of [{ getEventToken: { value0: '4' } }, { getEventMeta: { status: '1' } },
    { getEventText: { title: 'Missing fields' } }, { getTotalEvents: { value0: '100001' } }]) {
    await assert.rejects(readPublicCatalog(fixture(change)));
  }
  const signal = AbortSignal.abort();
  await assert.rejects(readPublicCatalog(fixture(), { signal }), { name: 'AbortError' });
});
test('source links reject executable URLs and credentials', () => {
  assert.equal(safeSource('https://example.com/result?q=1'), 'https://example.com/result?q=1');
  for (const raw of ['javascript:alert(1)', 'data:text/html,x', 'file:///tmp/a', 'https://a:b@example.com', 'letters']) assert.equal(safeSource(raw), null);
});

test('a resolved no-winner event is a refund; invalid winners and overflowing pools fail validation', async () => {
  const meta = { status: '5', outcomeCount: '2', isPrivate: false, isPublished: false,
    creator: '0:' + 'a'.repeat(64), createdAt: '1', deadline: '200', totalPool: '1234567', winner: '0' };
  const events = await readPublicCatalog(fixture({ getEventMeta: meta }));
  assert.equal(events[0].refundable, true); assert.equal(events[0].winner, 0);
  await assert.rejects(readPublicCatalog(fixture({ getEventMeta: { ...meta, winner: '3' } })), /INVALID_EVENT_RESULT/);
  await assert.rejects(readPublicCatalog(fixture({ getOutcomePools: { privatePool: (2n ** 128n - 1n).toString(), publicPool: '1' } })), /INVALID_CHAIN_INTEGER/);
});
