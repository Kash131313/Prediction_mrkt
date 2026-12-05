'use strict';
// Wallet + device possession proof. No wallet secrets or raw IPs are persisted.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const express = require('express');
const { spawn } = require('node:child_process');
const { proof, identity } = require('./wallet-registrar/protocol.cjs');
const DOMAIN = '#4ALL notification device proof\n';
const HEX = /^[0-9a-f]{64}$/;
const PREFS = ['myDispute','eventResult','newEvent','newSecondaryListing','creatorDeadline','privateBet','winnings','secondarySale','secondaryPurchase','incomingTransfer','privateBetPublicRequest','appUpdate'];
const digest = s => crypto.createHash('sha256').update(s).digest('hex');
const fail = (code, status = 400) => { throw Object.assign(Error(code), { status }); };
function preferences(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(k => !PREFS.includes(k))) fail('PUSH_INVALID_PREFERENCES');
  return Object.fromEntries(PREFS.map(k => { if (value[k] !== undefined && typeof value[k] !== 'boolean') fail('PUSH_INVALID_PREFERENCES'); return [k, value[k] !== false]; }));
}
function canonicalWallet(raw, dapp) {
  if (typeof raw !== 'string') fail('PUSH_IDENTITY');
  const v = raw.toLowerCase();
  const id = v.startsWith('0:') ? v.slice(2) : v.startsWith(dapp + '::') ? v.slice(66) : '';
  if (!HEX.test(id) || id === '0'.repeat(64)) fail('PUSH_IDENTITY');
  return `${dapp}::${id}`;
}
function offlineDeriver(binary) {
  if (!binary || !path.isAbsolute(binary)) return async () => fail('PUSH_DISABLED', 503);
  return who => new Promise((resolve, reject) => {
    const child = spawn(binary, [], { env: { PATH: process.env.PATH }, stdio: ['pipe','pipe','pipe'] });
    let bytes = 0, output = '', done = false;
    const finish = (error, value) => { if (done) return; done = true; clearTimeout(timer); error ? reject(error) : resolve(value); };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish(Error('PUSH_IDENTITY_UNAVAILABLE')); }, 10000);
    child.stdout.on('data', b => { bytes += b.length; if (bytes > 2048) { child.kill('SIGKILL'); finish(Error('PUSH_IDENTITY_UNAVAILABLE')); } else output += b; });
    child.stderr.on('data', () => {}); child.stdin.on('error', () => {});
    child.on('error', () => finish(Error('PUSH_IDENTITY_UNAVAILABLE')));
    child.on('close', code => { try { const data = JSON.parse(output); if (code || data.error) throw Error('PUSH_IDENTITY'); finish(null, data); } catch (e) { finish(e); } });
    child.stdin.end(JSON.stringify(who));
  });
}
function createPushRegistry({ file, origin, dapp, derive, deliverChallenge, now = Date.now, fault = () => {}, archiveFeed = null }) {
  const configured = typeof origin === 'string' && (() => { try { const u = new URL(origin); return u.protocol === 'https:' && u.origin === origin && !u.username && !u.password; } catch { return false; } })() && HEX.test(dapp || '') && dapp !== '0'.repeat(64);
  if (file !== ':memory:') {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const parent=fs.lstatSync(path.dirname(file));
    if (!parent.isDirectory() || parent.isSymbolicLink()) fail('PUSH_STORAGE',503);
    fs.chmodSync(path.dirname(file),0o700);
    if (fs.existsSync(file) && (!fs.lstatSync(file).isFile() || fs.lstatSync(file).isSymbolicLink())) fail('PUSH_STORAGE', 503);
  }
  const db = new DatabaseSync(file);
  const one = (sql, ...a) => db.prepare(sql).get(...a), all = (sql, ...a) => db.prepare(sql).all(...a), run = (sql, ...a) => db.prepare(sql).run(...a);
  const tx = fn => { db.exec('BEGIN IMMEDIATE'); try { const result = fn(); fault('commit'); db.exec('COMMIT'); return result; } catch (e) { db.exec('ROLLBACK'); throw e; } };
  try {
    const version = one('PRAGMA user_version').user_version, app = one('PRAGMA application_id').application_id;
    if (version !== 0 && version !== 1 && version !== 2 && version !== 3 || app !== 0 && app !== 1347769160 || !version && one("SELECT COUNT(*) AS n FROM sqlite_master WHERE type='table'").n) fail('PUSH_STORAGE_VERSION', 503);
    db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;');
    if (!version) db.exec(`BEGIN IMMEDIATE;
      CREATE TABLE scope(origin TEXT NOT NULL,dapp TEXT NOT NULL) STRICT;
      CREATE TABLE challenges(id TEXT PRIMARY KEY,message TEXT NOT NULL,token TEXT NOT NULL,nonce_hash TEXT NOT NULL,expires INTEGER NOT NULL,ready INTEGER NOT NULL DEFAULT 0) STRICT;
      CREATE TABLE devices(id TEXT PRIMARY KEY,token TEXT NOT NULL UNIQUE,wallet TEXT NOT NULL,public_key TEXT NOT NULL,secret_hash TEXT NOT NULL,locale TEXT NOT NULL,preferences TEXT NOT NULL,enabled INTEGER NOT NULL,expires INTEGER NOT NULL,updated INTEGER NOT NULL,proof_hash TEXT NOT NULL) STRICT;
      CREATE UNIQUE INDEX device_secret ON devices(secret_hash);
      CREATE INDEX device_wallet ON devices(wallet,enabled,expires);
      CREATE TABLE receipts(device TEXT NOT NULL,notification TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(device,notification)) STRICT;
      CREATE TABLE reminders(wallet TEXT NOT NULL,event INTEGER NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(wallet,event)) STRICT;
      CREATE TABLE audit(id INTEGER PRIMARY KEY,device TEXT NOT NULL,action TEXT NOT NULL,created INTEGER NOT NULL) STRICT;
      PRAGMA user_version=1; PRAGMA application_id=1347769160; COMMIT;`);
    if (version < 2) tx(() => {
      db.exec(`CREATE TABLE feed_scope(stream TEXT NOT NULL) STRICT;
        CREATE TABLE feed_events(seq INTEGER PRIMARY KEY AUTOINCREMENT,wallet TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,created INTEGER NOT NULL,UNIQUE(wallet,id)) STRICT;
        CREATE INDEX feed_wallet ON feed_events(wallet,seq);
        CREATE TABLE feed_floor(wallet TEXT PRIMARY KEY,seq INTEGER NOT NULL) STRICT;
        PRAGMA user_version=2;`);
      run('INSERT INTO feed_scope VALUES(?)',crypto.randomBytes(32).toString('hex'));
    });
    if (version < 3) tx(()=>db.exec(`CREATE TABLE push_outbox(wallet TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,devices TEXT NOT NULL,created INTEGER NOT NULL,expires INTEGER NOT NULL,state TEXT NOT NULL DEFAULT 'pending',attempts INTEGER NOT NULL DEFAULT 0,next_try INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(wallet,id)) STRICT;
      CREATE INDEX push_due ON push_outbox(state,next_try); PRAGMA user_version=3;`));
    const savedScope=one('SELECT * FROM scope');
    if (configured && savedScope && (savedScope.origin!==origin || savedScope.dapp!==dapp)) fail('PUSH_STORAGE_SCOPE',503);
    if (configured && !savedScope) run('INSERT INTO scope VALUES(?,?)',origin,dapp);
    if (one('PRAGMA quick_check').quick_check !== 'ok') fail('PUSH_STORAGE', 503);
    if (file !== ':memory:') fs.chmodSync(file, 0o600);
  } catch (e) { db.close(); throw e; }
  const limits = new Map(); let deriving = 0;
  function limit(key, max) {
    for (const [k, v] of limits) if (v.expires <= now()) limits.delete(k);
    if (!limits.has(key)) { if (limits.size >= 4096) fail('PUSH_BUSY',503); limits.set(key,{n:0,expires:now()+60000}); }
    if (++limits.get(key).n > max) fail('PUSH_RATE_LIMIT',429);
  }
  function audit(id, action) {
    run('INSERT INTO audit(device,action,created) VALUES(?,?,?)',id,action,now());
    run('DELETE FROM audit WHERE id <= (SELECT COALESCE(MAX(id),0)-10000 FROM audit)');
  }
  function authenticated(req, includeDisabled = false) {
    if (!configured) fail('PUSH_DISABLED',503);
    const secret = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.authorization || '')?.[1];
    if (!secret) fail('PUSH_DEVICE_REQUIRED',401);
    const device = one('SELECT * FROM devices WHERE secret_hash=?',digest(secret));
    if (!device || !includeDisabled && !device.enabled || device.expires <= now()) fail('PUSH_DEVICE_REQUIRED',401);
    limit('d:'+device.id,120); return device;
  }
  const router = express.Router(); router.use(express.json({limit:'8kb'}));
  const route = fn => async (req,res) => { res.set('Cache-Control','no-store'); try { res.json(await fn(req)); } catch (e) { const code = /^PUSH_[A-Z_]+$/.test(e.message) ? e.message : 'PUSH_UNAVAILABLE'; res.status(e.status || 503).json({error:code}); } };
  router.post('/challenges',route(async req => {
    if (!configured) fail('PUSH_DISABLED',503);
    limit('ip:'+(req.ip || 'unknown'),12);
    const {publicKey,walletName,token,secretHash,locale} = req.body || {};
    let who; try { who = identity({publicKey,walletName}); } catch { fail('PUSH_IDENTITY'); }
    if (typeof token !== 'string' || token.length < 32 || token.length > 4096 || /\s/.test(token) || !HEX.test(secretHash || '') || secretHash === '0'.repeat(64)) fail('PUSH_INVALID_DEVICE');
    const prefs = preferences(req.body.preferences);
    run('DELETE FROM challenges WHERE expires<=?',now());
    if (one('SELECT COUNT(*) AS n FROM challenges').n + deriving >= 1024 || deriving >= 4) fail('PUSH_BUSY',503);
    limit('key:'+publicKey,6);
    // Without an address the legacy creation identity is used; with one, the
    // challenge is bound to that exact approved old/new address.
    const requestedWallet=req.body.walletAddress;
    const deriveWho=requestedWallet===undefined?who:{...who,walletAddress:'0:'+canonicalWallet(requestedWallet,dapp).slice(66)};
    let computed; deriving++; try { computed = await derive(deriveWho); } finally { deriving--; }
    if (computed.dapp !== dapp || !HEX.test(computed.walletCodeHash || '')) fail('PUSH_IDENTITY');
    const wallet = canonicalWallet(computed.address,dapp), id = crypto.randomBytes(32).toString('hex'), nonce = crypto.randomBytes(32).toString('hex');
    const message = DOMAIN + JSON.stringify({version:1,origin,dapp,walletCodeHash:computed.walletCodeHash,challengeId:id,publicKey,walletName,walletAddress:wallet,tokenHash:digest(token),secretHash,locale:locale==='ru'?'ru':'en',preferences:prefs,expiresAt:now()+120000});
    run('INSERT INTO challenges(id,message,token,nonce_hash,expires) VALUES(?,?,?,?,?)',id,message,token,digest(nonce),now()+120000);
    try {
      if (!await deliverChallenge(token,{type:'wallet-device-challenge',challengeId:id,nonce,recipientWalletAddress:wallet})) fail('PUSH_DELIVERY_UNAVAILABLE',503);
      run('UPDATE challenges SET ready=1 WHERE id=?',id);
    } catch (e) { run('DELETE FROM challenges WHERE id=?',id); throw e; }
    // Nonce is never returned over HTTP, even to the signing wallet.
    return {message,challengeId:id};
  }));
  router.post('/confirm',route(req => {
    if (!configured) fail('PUSH_DISABLED',503);
    limit('ip:'+(req.ip || 'unknown'),30);
    const {challengeId,nonce,signature} = req.body || {};
    if (!HEX.test(challengeId || '') || !HEX.test(nonce || '') || !/^[0-9a-f]{128}$/.test(signature || '')) fail('PUSH_PROOF_REQUIRED',403);
    const proofHash = digest(JSON.stringify([nonce,signature]));
    const old = one('SELECT * FROM devices WHERE id=?',challengeId);
    if (old && old.enabled && old.expires>now() && old.proof_hash===proofHash) return {ok:true,deviceId:old.id,walletAddress:old.wallet,expiresAt:old.expires};
    const c = one('SELECT * FROM challenges WHERE id=? AND ready=1',challengeId);
    if (!c || c.expires<=now() || digest(nonce)!==c.nonce_hash) fail('PUSH_PROOF_REQUIRED',403);
    const p = JSON.parse(c.message.slice(DOMAIN.length));
    try { proof(p.publicKey,c.message,signature); } catch { fail('PUSH_PROOF_REQUIRED',403); }
    const expires = now()+90*86400000;
    tx(() => {
      if (!one('SELECT 1 FROM devices WHERE token=?',c.token) && one('SELECT COUNT(*) AS n FROM devices').n>=10000) fail('PUSH_BUSY',503);
      const previous = one('SELECT id FROM devices WHERE token=?',c.token);
      if (previous) { run('DELETE FROM receipts WHERE device=?',previous.id); run('DELETE FROM devices WHERE id=?',previous.id); audit(previous.id,'replaced'); }
      run('INSERT INTO devices VALUES(?,?,?,?,?,?,?,?,?,?,?)',challengeId,c.token,p.walletAddress,p.publicKey,p.secretHash,p.locale,JSON.stringify(p.preferences),1,expires,now(),proofHash);
      run('DELETE FROM challenges WHERE id=?',challengeId); audit(challengeId,'confirmed');
    });
    return {ok:true,deviceId:challengeId,walletAddress:p.walletAddress,expiresAt:expires};
  }));
  router.post('/recover',route(req => { const d=authenticated(req); return {ok:true,deviceId:d.id,walletAddress:d.wallet,expiresAt:d.expires}; }));
  router.post('/preferences',route(req => {
    const d = authenticated(req), prefs = preferences(req.body?.preferences), locale=req.body?.locale==='ru'?'ru':'en';
    tx(() => { run('UPDATE devices SET locale=?,preferences=?,updated=? WHERE id=?',locale,JSON.stringify(prefs),now(),d.id); audit(d.id,'preferences'); });
    return {ok:true,deviceId:d.id,walletAddress:d.wallet,expiresAt:d.expires};
  }));
  router.post('/disable',route(req => {
    const d = authenticated(req, true);
    tx(() => { run('UPDATE devices SET enabled=0 WHERE id=?',d.id); run('DELETE FROM receipts WHERE device=?',d.id); audit(d.id,'disabled'); });
    return {ok:true,deviceId:d.id,walletAddress:d.wallet};
  }));
  router.post('/cancel',route(req => {
    if (!configured) fail('PUSH_DISABLED',503);
    limit('ip:'+(req.ip || 'unknown'),30);
    const {challengeId,signature,walletAddress} = req.body || {};
    if (!HEX.test(challengeId || '')) fail('PUSH_PROOF_REQUIRED',403);
    const wallet=canonicalWallet(walletAddress,dapp);
    const old=one('SELECT * FROM devices WHERE id=?',challengeId);
    if (old) {
      const d=authenticated(req,true); if (d.id!==challengeId || d.wallet!==wallet) fail('PUSH_PROOF_REQUIRED',403);
      tx(()=>{run('UPDATE devices SET enabled=0 WHERE id=?',d.id);run('DELETE FROM receipts WHERE device=?',d.id);audit(d.id,'cancelled');});
    } else {
      const c=one('SELECT * FROM challenges WHERE id=?',challengeId);
      if (c) {
        const p=JSON.parse(c.message.slice(DOMAIN.length));
        if (p.walletAddress!==wallet) fail('PUSH_PROOF_REQUIRED',403);
        try {proof(p.publicKey,c.message,signature);} catch {fail('PUSH_PROOF_REQUIRED',403);}
        tx(()=>{run('DELETE FROM challenges WHERE id=?',challengeId);audit(challengeId,'cancelled');});
      }
      // Missing/expired challenges cannot bind, so cancellation is already effective.
    }
    return {ok:true,deviceId:challengeId,walletAddress:wallet};
  }));
  router.post('/creator-event',route(req => {
    const d = authenticated(req), event = req.body?.eventId;
    if (!Number.isSafeInteger(event) || event<1) fail('PUSH_INVALID_EVENT');
    if (!one('SELECT 1 FROM reminders WHERE wallet=? AND event=?',d.wallet,event) && one('SELECT COUNT(*) AS n FROM reminders').n>=50000) fail('PUSH_BUSY',503);
    tx(() => run('INSERT OR IGNORE INTO reminders VALUES(?,?,?)',d.wallet,event,now()));
    return {ok:true,walletAddress:d.wallet,eventId:event};
  }));
  // The feed is independent of FCM acceptance. Failed delivery is retried by
  // the server's durable outbox; recording the same batch is safe.
  function recordBatch(events) {
    if (!configured) fail('PUSH_DISABLED',503);
    if(!Array.isArray(events) || events.length>100) fail('PUSH_INVALID_EVENT');
    const normalized=events.map(e=>{
      const wallet=canonicalWallet(e.walletAddress,dapp), id=e.data?.notificationId;
      if (!PREFS.includes(e.preferenceKey) || typeof id!=='string' || !/^[A-Za-z0-9:_.-]{1,256}$/.test(id)
        || !e.data || Array.isArray(e.data) || JSON.stringify(e.data).length>4096) fail('PUSH_INVALID_EVENT');
      const data=Object.fromEntries(Object.keys(e.data).sort().map(k=>{
        const v=e.data[k]; if (!['string','number','boolean'].includes(typeof v) || String(v).length>512) fail('PUSH_INVALID_EVENT');
        return [k,String(v)];
      }));
      const payload=JSON.stringify({preferenceKey:e.preferenceKey,titleRu:String(e.titleRu||'#4ALL').slice(0,140),titleEn:String(e.titleEn||'#4ALL').slice(0,140),bodyRu:String(e.bodyRu||'').slice(0,500),bodyEn:String(e.bodyEn||'').slice(0,500),data});
      return {wallet,id,payload};
    });
    return tx(()=>{
      run("DELETE FROM push_outbox WHERE state!='pending' AND created<?",now()-90*86400000);
      const results=[];
      for(const e of normalized) {
        const old=one('SELECT payload,created FROM feed_events WHERE wallet=? AND id=?',e.wallet,e.id);
        const job=one('SELECT * FROM push_outbox WHERE wallet=? AND id=?',e.wallet,e.id);
        if(job && job.payload!==e.payload) fail('PUSH_EVENT_CONFLICT',409);
        if(old && old.payload!==e.payload) fail('PUSH_EVENT_CONFLICT',409);
        run('INSERT OR IGNORE INTO feed_events(wallet,id,payload,created) VALUES(?,?,?,?)',e.wallet,e.id,e.payload,now());
        if(!job){
          if(one('SELECT COUNT(*) AS n FROM push_outbox').n>=100000)run("DELETE FROM push_outbox WHERE rowid IN (SELECT rowid FROM push_outbox WHERE state!='pending' ORDER BY created LIMIT 100)");
          if(one('SELECT COUNT(*) AS n FROM push_outbox').n>=100000)fail('PUSH_BUSY',503);
          const targets=all('SELECT id,preferences FROM devices WHERE wallet=? AND enabled=1 AND expires>?',e.wallet,now()).filter(d=>JSON.parse(d.preferences)[JSON.parse(e.payload).preferenceKey]!==false).map(d=>d.id);
          const created=old?.created??now();
          run('INSERT INTO push_outbox(wallet,id,payload,devices,created,expires) VALUES(?,?,?,?,?,?)',e.wallet,e.id,e.payload,JSON.stringify(targets),created,created+86400000);
        }
        results.push({notificationId:e.id,preferenceKey:JSON.parse(e.payload).preferenceKey,stored:true,queued:job?JSON.parse(job.devices).length:one('SELECT json_array_length(devices) AS n FROM push_outbox WHERE wallet=? AND id=?',e.wallet,e.id).n,delivered:0,failed:0});
      }
      let archivedThrough=Infinity;
      if(archiveFeed){try{archivedThrough=archiveFeed(db);}catch{archivedThrough=-1;console.error('[archive] notification copy pending; feed retained');}}
      // Bound storage to 1,000 events per wallet and 100,000 globally. A
      // watermark makes truncation explicit rather than claiming full history.
      const wallets=[...new Set(normalized.map(e=>e.wallet))];
      for(const wallet of wallets) {
        const cutoff=one('SELECT seq FROM feed_events WHERE wallet=? ORDER BY seq DESC LIMIT 1 OFFSET 999',wallet)?.seq;
        if(cutoff) prune('wallet=? AND seq<?',[wallet,cutoff],archivedThrough);
      }
      const global=one('SELECT seq FROM feed_events ORDER BY seq DESC LIMIT 1 OFFSET 99999')?.seq;
      if(global) prune('seq<?',[global],archivedThrough);
      return results;
    });
  }
  function prune(condition,args,archivedThrough=Infinity) {
    if(archivedThrough!==Infinity){condition+=' AND seq<=?';args=[...args,archivedThrough];}
    for(const row of all(`SELECT wallet,MAX(seq) AS seq FROM feed_events WHERE ${condition} GROUP BY wallet`,...args))
      run('INSERT INTO feed_floor VALUES(?,?) ON CONFLICT(wallet) DO UPDATE SET seq=MAX(seq,excluded.seq)',row.wallet,row.seq);
    run(`DELETE FROM feed_events WHERE ${condition}`,...args);
  }
  function feed(wallet,{after=0,stream=''}={}){wallet=canonicalWallet(wallet,dapp);if(!Number.isSafeInteger(after)||after<0||typeof stream!=='string'||stream&&!HEX.test(stream))fail('PUSH_INVALID_CURSOR');
    const streamId=one('SELECT stream FROM feed_scope').stream;
    const floor=one('SELECT seq FROM feed_floor WHERE wallet=?',wallet)?.seq||0;
    const head=Math.max(floor,one('SELECT MAX(seq) AS seq FROM feed_events WHERE wallet=?',wallet).seq||0);
    const reset=!!stream && stream!==streamId || after>head;
    const start=reset?0:after;
    const rows=all('SELECT seq,payload,created FROM feed_events WHERE wallet=? AND seq>? ORDER BY seq LIMIT 101',wallet,Math.max(start,floor));
    const events=rows.slice(0,100).map(r=>({seq:r.seq,createdAt:r.created,...JSON.parse(r.payload)}));
    return {version:1,walletAddress:wallet,streamId,floor,head,reset,gap:start<floor,cursor:events.at(-1)?.seq??Math.max(start,floor),hasMore:rows.length>100,events};
  }
  router.post('/feed',route(req=>feed(authenticated(req).wallet,req.body||{})));
  const devices = (wallet=null) => configured ? (wallet?all('SELECT * FROM devices WHERE wallet=? AND enabled=1 AND expires>?',wallet,now()):all('SELECT * FROM devices WHERE enabled=1 AND expires>?',now())).map(d => ({deviceId:d.id,token:d.token,walletAddress:d.wallet,locale:d.locale,preferences:JSON.parse(d.preferences),deliveredNotificationIds:all('SELECT notification FROM receipts WHERE device=?',d.id).map(r=>r.notification)})) : [];
  function acknowledge(device, notification) {
    if (!notification || notification.length>256) return;
    tx(() => { if (!one('SELECT 1 FROM devices WHERE id=? AND token=? AND enabled=1',device.deviceId,device.token)) return; run('INSERT OR IGNORE INTO receipts VALUES(?,?,?)',device.deviceId,notification,now()); run('DELETE FROM receipts WHERE device=? AND notification NOT IN (SELECT notification FROM receipts WHERE device=? ORDER BY created DESC,rowid DESC LIMIT 512)',device.deviceId,device.deviceId); });
  }
  let flushing=false;
  async function flush(deliver) {
    if(flushing || !configured)return;flushing=true;
    try {
      run("UPDATE push_outbox SET state='expired' WHERE state='pending' AND expires<=?",now());
      for(const job of all("SELECT * FROM push_outbox WHERE state='pending' AND next_try<=? ORDER BY created,rowid LIMIT 20",now())) {
        const payload=JSON.parse(job.payload), ids=new Set(JSON.parse(job.devices));
        const records=devices(job.wallet).filter(d=>ids.has(d.deviceId) && d.walletAddress===job.wallet && d.preferences[payload.preferenceKey]!==false);
        let failed=false;
        try {if(records.length){const result=await deliver({...payload,records,ttlMs:Math.max(1,job.expires-now()),channelId:['appUpdate','incomingTransfer'].includes(payload.preferenceKey)?'acki_system':'acki_market'});failed=result.failed!==0;}}
        catch{failed=true;}
        tx(()=>run("UPDATE push_outbox SET state=?,attempts=attempts+1,next_try=? WHERE wallet=? AND id=? AND state='pending'",failed?'pending':'done',failed?now()+Math.min(30000,5000*2**Math.min(job.attempts,3)):0,job.wallet,job.id));
      }
    } finally {flushing=false;}
  }
  function invalidate(device) { tx(() => { run('UPDATE devices SET enabled=0 WHERE id=? AND token=?',device.deviceId,device.token); audit(device.deviceId,'invalid-token'); }); }
  return {router,feed,recordBatch,flush,devices,acknowledge,invalidate,reminders:()=>all('SELECT wallet AS walletAddress,event AS eventId FROM reminders WHERE wallet IN (SELECT wallet FROM devices WHERE enabled=1 AND expires>?)',now()),close:()=>db.close(),db};
}
module.exports={createPushRegistry,offlineDeriver,canonicalWallet,preferences,DOMAIN,PREFS};
