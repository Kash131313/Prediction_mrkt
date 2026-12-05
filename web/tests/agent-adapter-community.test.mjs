import test from 'node:test';
import assert from 'node:assert/strict';
import { createAgentAdapter } from '../src/core/agent-adapter.js';
import { AGENT_OPERATIONS } from '../src/core/agent-operations.js';
import { AGENT_HELP } from '../src/core/agent-operation-help.js';
import { CONFIG } from '../src/config.js';

const OWN = '0:' + 'a'.repeat(64), CREATOR = '0:' + 'c'.repeat(64), NOW = Math.floor(Date.now() / 1000);
const events = [
  { id: '1', title: 'BTC', category: 'crypto', status: 1, bettingDeadline: NOW + 3600, creator: CREATOR, betCount: 1, outcomes: [{ name: 'Yes' }, { name: 'No' }] },
  { id: '2', title: 'Match', category: 'sports', status: 1, bettingDeadline: NOW + 3600, creator: OWN, betCount: 7, outcomes: [] },
  { id: '3', title: 'Old', category: 'crypto', status: 5, bettingDeadline: NOW - 10, creator: CREATOR, betCount: 0, outcomes: [] },
];

function setup() {
  const calls = [];
  const features = async () => ({ invoke: async (command, input) => {
    calls.push([command, input]);
    if (command === 'web_community') return { version: 1, wallet: OWN, likes: { 1: 4 }, liked: ['1'], favorites: [CREATOR] };
    if (command === 'get_creator_stats') return { reputation: 520, events_total: 3 };
    if (command === 'push_device_action') return { preferences: { newEvent: true } };
    return null;
  } });
  const run = createAgentAdapter({ session: { identity: { binding: { address: OWN } } }, features });
  const c = { check() {}, signal: undefined };
  return { calls, call: (op, args = {}) => run(op, args, c) };
}

test('agent: new operations are registered with help and the right permissions', () => {
  for (const op of ['community.state', 'community.like', 'community.follow', 'market.profile', 'market.catalog', 'market.reminder', 'notifications.settings', 'notifications.updateSettings']) {
    assert.ok(AGENT_OPERATIONS[op], op); assert.ok(AGENT_HELP[op], op + ' help');
  }
  assert.equal(AGENT_OPERATIONS['community.like'].scope, 'community'); assert.equal(AGENT_OPERATIONS['community.like'].write, true);
  assert.equal(AGENT_OPERATIONS['market.catalog'].scope, 'read'); assert.equal(AGENT_OPERATIONS['market.catalog'].write, undefined);
});

test('agent: likes, favorites, profile, catalog, notification settings use the site commands', async () => {
  const saved = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ version: 1, catalog: { events, thresholds: { silver: 300, gold: 500, diamond: 900 } } }) });
  try {
    const { calls, call } = setup();
    await call('community.like', { eventId: '1' });
    assert.deepEqual(calls.at(-1), ['web_community', { action: 'like', eventId: '1' }]);
    await call('community.follow', { creator: 'f'.repeat(64) + '::' + 'c'.repeat(64), follow: true });
    assert.deepEqual(calls.at(-1), ['web_community', { action: 'favorite', creator: CREATOR }]);
    await call('community.follow', { creator: CREATOR, follow: false });
    assert.equal(calls.at(-1)[1].action, 'unfavorite');
    await assert.rejects(call('community.like', { eventId: 'x' }), /AGENT_ARGUMENT/);
    await assert.rejects(call('community.follow', { creator: 'evil', follow: true }), /AGENT_ARGUMENT/);

    const profile = await call('market.profile');
    assert.equal(profile.address, OWN); assert.equal(profile.rank, 'gold');

    const top = await call('market.catalog', { sort: 'likes' });
    assert.deepEqual(top.events.map(e => e.id), ['1', '2']);
    assert.equal(top.events[0].likes, 4); assert.equal(top.events[0].likedByMe, true); assert.equal(top.events[0].creatorIsFavorite, true);
    assert.deepEqual((await call('market.catalog', { favoritesOnly: true, status: 'all' })).events.map(e => e.id), ['3', '1']);
    assert.deepEqual((await call('market.catalog', { category: 'sports' })).events.map(e => e.id), ['2']);
    await assert.rejects(call('market.catalog', { sort: 'random' }), /AGENT_ARGUMENT/);

    await call('notifications.settings');
    assert.deepEqual(calls.at(-1), ['push_device_action', { action: 'prefs-load', args: { wallet: `${CONFIG.dapp}::${'a'.repeat(64)}` } }]);
    await call('notifications.updateSettings', { preferences: { newEvent: false } });
    assert.equal(calls.at(-2)[1].action, 'prefs-patch'); assert.equal(calls.at(-1)[0], 'web_notifications_sync');
    await assert.rejects(call('notifications.updateSettings', { preferences: { newEvent: 'no' } }), /AGENT_ARGUMENT/);
  } finally { globalThis.fetch = saved; }
});

test('agent: transfer.prepare defaults batchMode to false, wallet.overview drops the raw account dump', async () => {
  const seen = [];
  const run = createAgentAdapter({ session: { identity: { binding: { address: OWN } } },
    reader: { overview: async () => ({ state: 'active', balances: { usdc: '7' }, account: 'te6cc'.repeat(1000) }) },
    transfers: { prepare: async (args) => { seen.push(args); return { quote: 'q' }; } } });
  const c = { check() {}, signal: undefined, review: async (review, family) => ({ reviewId: 'r', family, review }) };
  assert.deepEqual(await run('wallet.overview', {}, c), { state: 'active', balances: { usdc: '7' } });
  await run('transfer.prepare', { recipients: 'Kash', token: 'USDC', amount: '0.01' }, c);
  await run('transfer.prepare', { recipients: 'a b', token: 'USDC', amount: '0.01', batchMode: true }, c);
  assert.equal(seen[0].batchMode, false); assert.equal(seen[1].batchMode, true);
});
