import test from 'node:test';
import assert from 'node:assert/strict';
import { marketCatalogEvents, createMarketCatalogSelector } from '../src/generated/app/utils/market-catalog.js';
import { applyCommunity, creatorKey, likesOf, likedByMe, isFavorite, community, refreshLikes } from '../src/core/community.js';

const NOW = 1_800_000_000, C1 = 'f'.repeat(64) + '::' + '1'.repeat(64), C2 = '0:' + '2'.repeat(64);
const ev = (id, creator) => ({ id, title: 'E' + id, category: 'crypto', bet_token: 1, participants: 0, status: 'active',
  creatorAddress: creator, _raw: { is_private: false, status_code: 1, created_at: NOW - 10, betting_deadline: NOW + 3600, deadline: NOW + 7200 } });
const events = [ev('1', C1), ev('2', C2), ev('3', C1)];

test('community store: creator address forms, own likes and favorites', async () => {
  assert.equal(creatorKey(C1), '0:' + '1'.repeat(64));
  assert.equal(creatorKey('0:' + 'A'.repeat(64)), '0:' + 'a'.repeat(64));
  assert.equal(creatorKey('evil'), '');
  applyCommunity({ likes: { 1: 2, 3: 5, x: 9, 4: -1 }, liked: ['3', 'bad'], favorites: [C2, 'bad'] }, '0:' + 'a'.repeat(64));
  assert.deepEqual(community().likes, { 1: 2, 3: 5 });
  assert.equal(likesOf('3'), 5); assert.equal(likedByMe('3'), true); assert.equal(likedByMe('1'), false);
  assert.equal(isFavorite(C2), true); assert.equal(isFavorite(C1), false);
  const before = community().revision;
  await refreshLikes({ fetchImpl: async () => ({ ok: true, json: async () => ({ version: 1, likes: { 2: 7 } }) }) });
  assert.deepEqual(community().likes, { 2: 7 }); assert.ok(community().revision > before);
  await refreshLikes({ fetchImpl: async () => { throw new Error('offline'); } });
  assert.deepEqual(community().likes, { 2: 7 }, 'без связи числа не пропадают');
});

test('catalog: «Топ» sorts liked events by likes, «Избранные» keeps favorite creators', () => {
  const likes = { 1: 2, 3: 5 }, likesOfMap = id => likes[id] || 0;
  const fav = new Set(['0:' + '1'.repeat(64)]), isFav = c => fav.has(creatorKey(c));
  assert.deepEqual(marketCatalogEvents(events, { special: 'liked', likesOf: likesOfMap }, NOW).map(e => e.id), ['3', '1']);
  assert.deepEqual(marketCatalogEvents(events, { special: 'favorites', isFavorite: isFav }, NOW).map(e => e.id), ['3', '1']);
  assert.deepEqual(marketCatalogEvents(events, {}, NOW).map(e => e.id), ['3', '2', '1']);
  const select = createMarketCatalogSelector();
  assert.deepEqual(select(events, { special: 'liked', likesOf: likesOfMap, communityRevision: 1 }, NOW).map(e => e.id), ['3', '1']);
  likes[2] = 9;
  assert.deepEqual(select(events, { special: 'liked', likesOf: likesOfMap, communityRevision: 2 }, NOW).map(e => e.id), ['2', '3', '1'], 'новые лайки пересчитывают «Топ»');
});
