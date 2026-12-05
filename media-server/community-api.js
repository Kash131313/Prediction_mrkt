'use strict';
// Лайки событий и избранные создатели (11.11.2026).
// Лайк: один от кошелька на событие, отменить нельзя, только пока ставки открыты.
// Избранное: список создателей у кошелька, можно добавить и убрать.
// Кто ставит — определяет пропуск истории операций (authorize), подделать чужой кошелёк нельзя.
// Хранится в отдельной базе SQLite; деньги и блокчейн не затрагиваются.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');

const ADDRESS = /^0:[a-f0-9]{64}$/;
const MAX_FAVORITES = 200;

function openCommunity(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA journal_mode=WAL;
    CREATE TABLE IF NOT EXISTS likes(event_id INTEGER NOT NULL, wallet TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(event_id, wallet)) STRICT;
    CREATE INDEX IF NOT EXISTS likes_wallet ON likes(wallet);
    CREATE TABLE IF NOT EXISTS favorites(wallet TEXT NOT NULL, creator TEXT NOT NULL, created_at INTEGER NOT NULL, PRIMARY KEY(wallet, creator)) STRICT;`);
  return db;
}

// owner — «dapp::hex» из пропуска; в таблицах храним «0:hex», как адреса в снимке событий.
const walletOf = owner => '0:' + String(owner).split('::').at(-1);

function likeable(event, nowSeconds) {
  return event && event.status === 1 && (event.isPrivate !== true || event.isPublished === true)
    && Number.isSafeInteger(event.bettingDeadline) && nowSeconds < event.bettingDeadline;
}

function installCommunityApi({ app, getModel, authorize, file, now = Date.now }) {
  const db = openCommunity(file);
  const counts = () => Object.fromEntries(db.prepare('SELECT event_id, count(*) n FROM likes GROUP BY event_id').all().map(r => [String(r.event_id), r.n]));
  const mine = wallet => ({
    liked: db.prepare('SELECT event_id FROM likes WHERE wallet=? ORDER BY created_at DESC LIMIT 1000').all(wallet).map(r => String(r.event_id)),
    favorites: db.prepare('SELECT creator FROM favorites WHERE wallet=? ORDER BY created_at').all(wallet).map(r => r.creator),
  });
  const fail = (res, error) => {
    const code = /^COMMUNITY_/.test(error.message) ? error.message : error.message === 'ARCHIVE_AUTH_REQUIRED' ? error.message : 'COMMUNITY_UNAVAILABLE';
    res.status(error.status || (code === 'COMMUNITY_UNAVAILABLE' ? 503 : 400)).json({ error: code });
  };
  const bad = message => Object.assign(new Error(message), { status: 400 });

  // Число лайков по событиям — открыто всем, в том числе гостям.
  app.get('/api/market/read/v1/likes', (req, res) => {
    res.set('Cache-Control', 'no-cache');
    try { res.json({ version: 1, likes: counts() }); } catch (e) { fail(res, e); }
  });

  app.post('/api/market/read/v1/community', express.json({ limit: '4kb' }), async (req, res) => {
    res.set('Cache-Control', 'no-store');
    try {
      const wallet = walletOf(authorize(req)), body = req.body || {};
      if (body.action === 'like') {
        const id = String(body.eventId ?? '');
        if (!/^[1-9]\d{0,9}$/.test(id)) throw bad('COMMUNITY_EVENT');
        const event = (await (await getModel()).publicRead()).catalog?.events?.find(e => String(e.id) === id);
        if (!likeable(event, Math.floor(now() / 1000))) throw bad('COMMUNITY_LIKE_CLOSED');
        db.prepare('INSERT OR IGNORE INTO likes(event_id, wallet, created_at) VALUES(?,?,?)').run(Number(id), wallet, now());
      } else if (body.action === 'favorite' || body.action === 'unfavorite') {
        const creator = String(body.creator ?? '');
        if (!ADDRESS.test(creator)) throw bad('COMMUNITY_CREATOR');
        if (body.action === 'unfavorite') db.prepare('DELETE FROM favorites WHERE wallet=? AND creator=?').run(wallet, creator);
        else {
          if (creator === wallet) throw bad('COMMUNITY_SELF');
          const total = db.prepare('SELECT count(*) n FROM favorites WHERE wallet=?').get(wallet).n;
          if (total >= MAX_FAVORITES) throw bad('COMMUNITY_FAVORITES_FULL');
          db.prepare('INSERT OR IGNORE INTO favorites(wallet, creator, created_at) VALUES(?,?,?)').run(wallet, creator, now());
        }
      } else if (body.action !== 'state') throw bad('COMMUNITY_ACTION');
      res.json({ version: 1, wallet, likes: counts(), ...mine(wallet) });
    } catch (e) { fail(res, e); }
  });
  return { db, close: () => db.close() };
}

module.exports = { installCommunityApi, likeable };
