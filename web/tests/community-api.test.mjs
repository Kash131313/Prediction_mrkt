import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const express = require('../../media-server/node_modules/express');
const { installCommunityApi } = require('../../media-server/community-api.js');

const NOW = 1_800_000_000_000, S = NOW / 1000, DAPP = 'f'.repeat(64);
const A = '0:' + 'a'.repeat(64), B = '0:' + 'b'.repeat(64), CREATOR = '0:' + 'c'.repeat(64);
const events = [
  { id: '1', status: 1, isPrivate: false, bettingDeadline: S + 3600 },
  { id: '2', status: 1, isPrivate: false, bettingDeadline: S - 1 },
  { id: '3', status: 5, isPrivate: false, bettingDeadline: S + 3600 },
  { id: '4', status: 1, isPrivate: true, isPublished: false, bettingDeadline: S + 3600 },
];

async function server() {
  const app = express();
  const tokens = { ta: DAPP + '::' + 'a'.repeat(64), tb: DAPP + '::' + 'b'.repeat(64) };
  const authorize = req => { const t = /^Bearer (\w+)$/.exec(req.headers.authorization || '')?.[1]; if (!tokens[t]) throw Object.assign(Error('ARCHIVE_AUTH_REQUIRED'), { status: 401 }); return tokens[t]; };
  const api = installCommunityApi({ app, authorize, file: ':memory:', now: () => NOW,
    getModel: async () => ({ publicRead: async () => ({ catalog: { events } }) }) });
  const http = app.listen(0); await new Promise(r => http.once('listening', r));
  const root = `http://127.0.0.1:${http.address().port}/api/market/read/v1`;
  const post = (token, body) => fetch(root + '/community', { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: JSON.stringify(body) });
  return { root, post, close: () => { http.close(); api.close(); } };
}

test('likes: one per wallet, only while bets are open, counts are public', async () => {
  const s = await server();
  try {
    assert.equal((await s.post(null, { action: 'like', eventId: '1' })).status, 401);
    let r = await (await s.post('ta', { action: 'like', eventId: '1' })).json();
    assert.equal(r.wallet, A); assert.deepEqual(r.liked, ['1']); assert.equal(r.likes['1'], 1);
    r = await (await s.post('ta', { action: 'like', eventId: '1' })).json();
    assert.equal(r.likes['1'], 1, 'второй лайк того же кошелька не считается');
    r = await (await s.post('tb', { action: 'like', eventId: '1' })).json();
    assert.equal(r.likes['1'], 2);
    for (const id of ['2', '3', '4', '99']) {
      const res = await s.post('ta', { action: 'like', eventId: id });
      assert.equal(res.status, 400); assert.equal((await res.json()).error, 'COMMUNITY_LIKE_CLOSED');
    }
    assert.equal((await (await s.post('ta', { action: 'like', eventId: 'x' })).json()).error, 'COMMUNITY_EVENT');
    assert.deepEqual(await (await fetch(s.root + '/likes')).json(), { version: 1, likes: { 1: 2 } });
  } finally { s.close(); }
});

test('favorites: add, remove, own wallet and bad address are rejected', async () => {
  const s = await server();
  try {
    let r = await (await s.post('ta', { action: 'favorite', creator: CREATOR })).json();
    assert.deepEqual(r.favorites, [CREATOR]);
    r = await (await s.post('tb', { action: 'state' })).json();
    assert.deepEqual(r.favorites, [], 'у другого кошелька свой список');
    r = await (await s.post('ta', { action: 'unfavorite', creator: CREATOR })).json();
    assert.deepEqual(r.favorites, []);
    assert.equal((await (await s.post('ta', { action: 'favorite', creator: A })).json()).error, 'COMMUNITY_SELF');
    assert.equal((await (await s.post('ta', { action: 'favorite', creator: 'evil' })).json()).error, 'COMMUNITY_CREATOR');
    assert.equal((await (await s.post('ta', { action: 'drop' })).json()).error, 'COMMUNITY_ACTION');
    assert.equal(B.length, 66);
  } finally { s.close(); }
});
