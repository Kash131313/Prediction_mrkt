import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp, mkdir, writeFile, rm, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseUnits, formatUnits } from '../src/core/bytes.js';
import { createCatalogView, eventPhase, personalRowMatches } from '../src/core/native-market-view.js';
import { primaryBetAvailable } from '../src/generated/native/market-stage.js';
import { nativeMarketEvent } from '../src/core/native-market-view.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const event = (changes = {}) => ({ id: '13', title: 'Original event', category: 'crypto', status: 1,
  isPrivate: false, isPublished: false, refundable: false, tokenId: 3, betCount: 2,
  createdAt: 1, bettingDeadline: 100, deadline: 200, resolveBy: 300,
  coolingEnd: 400, disputeExpiresAt: 500, winner: 255, ...changes });

test('shared payment parser retains exact token units, zero estimates and strict web input', () => {
  const max = (2n ** 128n - 1n).toString();
  for (const decimals of [6, 9]) {
    for (const units of ['0', '1', '9007199254740993', max]) assert.equal(parseUnits(formatUnits(units, decimals), decimals), units);
    for (const bad of ['01', '1e3', '-1', ' 1', '1,2', '1.', `0.${'0'.repeat(decimals)}1`, {}, null]) assert.throws(() => parseUnits(bad, decimals), /INVALID_AMOUNT/);
    assert.throws(() => parseUnits(formatUnits(max, decimals).replace(/.$/, '9') + '9', decimals));
  }
  // Generic non-token scales are also used by read-only utilities.
  assert.equal(formatUnits(parseUnits('12.34', 2), 2), '12.34');
  assert.equal(formatUnits(parseUnits('12', 0), 0), '12');
  assert.throws(() => formatUnits((2n ** 128n).toString(), 9), /INVALID_AMOUNT/);
});

test('catalog phases follow app timing boundaries, including the extra second for timeout', () => {
  const ev = event();
  for (const [now, phase] of [[99, 'betting'], [100, 'betting-closed'], [199, 'betting-closed'],
    [200, 'result'], [300, 'result'], [301, 'timeout']]) assert.equal(eventPhase(ev, now), phase);
  assert.equal(eventPhase(event({ status: 3, winner: 1 }), 399), 'cooling');
  assert.equal(eventPhase(event({ status: 3, winner: 1 }), 400), 'finalize');
  assert.equal(eventPhase(event({ status: 4 }), 400), 'disputed');
  assert.equal(eventPhase(event({ status: 7 }), 400), 'frozen');
  assert.equal(eventPhase(event({ status: 5, winner: 2 }), 400), 'finished');
  for (const ev of [event({ status: 6, refundable: true }), event({ status: 5, winner: 0, refundable: true })]) assert.equal(eventPhase(ev, 400), 'refund');
});

test('private agreement never becomes a public timeout or anonymous betting opportunity', () => {
  for (const status of [1, 2]) {
    const ev = event({ isPrivate: true, status });
    assert.equal(eventPhase(ev, 99), 'agreement');
    assert.equal(primaryBetAvailable(nativeMarketEvent(ev), false, false, 99), false);
  }
  assert.equal(eventPhase(event({ isPrivate: true, isPublished: true }), 99), 'betting');
  assert.equal(eventPhase(event({ isPrivate: true, isPublished: true }), 301), 'result');
  assert.equal(eventPhase(event({ bettingDeadline: 0 }), 99), 'unknown');
});

test('shared catalog search supports #ID and hides unpublished private records for every filter', () => {
  const events = [event(), event({ id: '12', title: 'Second event', isPrivate: true }),
    event({ id: '11', title: 'Third event', bettingDeadline: 80 }), event({ id: '10', status: 6, refundable: true })];
  const select = createCatalogView();
  assert.deepEqual(select(events, {}, 99).map(ev => ev.id), ['13', '11']);
  assert.deepEqual(select(events, { filter: 'done' }, 99).map(ev => ev.id), ['10']);
  assert.deepEqual(select(events, { filter: 'open' }, 99).map(ev => ev.id), ['13']);
  assert.deepEqual(select(events, { filter: 'closed' }, 99).map(ev => ev.id), ['11']);
  assert.deepEqual(select(events, { search: ' #13 ' }, 99).map(ev => ev.id), ['13']);
  assert.deepEqual(select(events, { search: 'oRiGiNaL' }, 99).map(ev => ev.id), ['13', '10']);
  assert.deepEqual(select(events, { search: '#12' }, 99), []);
  const result = select(events, {}, 99); result.splice(0);
  assert.equal(select(events, {}, 99).length, 2);
});

test('catalog selection refreshes when time, publication, title or input membership changes', () => {
  const events = [event()], select = createCatalogView();
  assert.equal(select(events, { filter: 'open' }, 99).length, 1);
  assert.equal(select(events, { filter: 'open' }, 100).length, 0);
  events[0].isPrivate = true;
  assert.equal(select(events, {}, 99).length, 0);
  events[0].isPublished = true;
  assert.equal(select(events, {}, 99).length, 1);
  events[0].title = 'Updated';
  assert.equal(select(events, { search: 'Original' }, 99).length, 0);
  assert.equal(select(events, { search: 'Updated' }, 99).length, 1);
  events.splice(0, 1, event({ id: '14' }));
  assert.equal(select(events, {}, 99)[0].id, '14');
});

test('personal app filters keep invitation, refund, sold and current ownership distinct', () => {
  for (const status of [1, 2, 3]) assert.equal(personalRowMatches(event({ status }), [{ owned: true }], { status: 'active' }), true);
  const refund = event({ status: 5, winner: 0, refundable: true });
  assert.equal(personalRowMatches(refund, [], { status: 'finished' }), false);
  assert.equal(personalRowMatches(refund, [], { status: 'refund' }), true);
  const mixed = [{ owned: true }, { owned: false }];
  assert.equal(personalRowMatches(event(), mixed, { status: 'sold', query: '#13' }), true);
  assert.equal(personalRowMatches(event(), [{ owned: true }], { status: 'sold' }), false);
  assert.equal(personalRowMatches(event(), mixed, { status: 'all', query: '#12' }), false);
});
