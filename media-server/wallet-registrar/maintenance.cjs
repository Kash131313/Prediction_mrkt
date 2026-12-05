'use strict';
// Offline operator tools. Reconciliation can only derive/inspect/read receipts.
// There is no route to prepare/send or to clear the recovery safety gate.
const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync, backup } = require('node:sqlite');
const p = require('./protocol.cjs');
const { Journal } = require('./journal.cjs');
const { Registrar, publicStatus } = require('./service.cjs');
const phases = ['queued', 'checking', 'prepared', 'sending', 'uncertain', 'active', 'failed', 'blocked'];
function sync(file) { const fd = fs.openSync(file, 'r'); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); } }
function privateFile(file, max = 1024 * 1024 * 1024) {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.mode & 0o077 || stat.size > max) p.fail('INSECURE_BACKUP');
}
function privateDirectory(dir) {
  if (!path.isAbsolute(dir)) p.fail('INVALID_DATA_DIRECTORY');
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.isSymbolicLink() || stat.mode & 0o077) p.fail('INSECURE_BACKUP');
}
function fileHash(file) {
  const { createHash } = require('node:crypto');
  const hash = createHash('sha256'), fd = fs.openSync(file, 'r'), block = Buffer.alloc(65536);
  try { for (;;) { const n = fs.readSync(fd, block, 0, block.length, null); if (!n) break; hash.update(block.subarray(0, n)); } }
  finally { fs.closeSync(fd); }
  return hash.digest('hex');
}
function validateRows(j) {
  j.recoveryMode();
  if (j.pendingCount() > j.config.maxRecords) p.fail('CORRUPT_JOURNAL');
  for (const r of j.db.prepare('SELECT * FROM requests').iterate()) {
    const who = p.identity(JSON.parse(r.who));
    if (!p.hex64(r.id) || !/^0:[a-f0-9]{64}$/.test(r.address) || r.intent !== p.intent(j.config, who, r.address)
      || r.name !== who.walletName || !phases.includes(r.phase) || !Number.isSafeInteger(r.created) || r.created < 0
      || !Number.isSafeInteger(r.updated) || r.updated < r.created) p.fail('CORRUPT_JOURNAL');
    if (r.phase === 'queued' && r.message !== null || ['prepared', 'sending'].includes(r.phase) && r.message === null) p.fail('CORRUPT_JOURNAL');
    if (r.message !== null) {
      const m = JSON.parse(r.message);
      p.exact(m, ['messageId', 'body', 'expiresAt', 'market', 'dapp', 'address', 'publicKey', 'walletName', 'registrarPublicKey']);
      if (!p.hex64(m.messageId) || typeof m.body !== 'string' || m.body.length > 262144 || !/^[A-Za-z0-9+/]+={0,2}$/.test(m.body)
        || m.address !== r.address || m.publicKey !== who.publicKey || m.walletName !== who.walletName
        || m.market !== j.config.market || m.dapp !== j.config.dapp || !p.hex64(m.registrarPublicKey)) p.fail('CORRUPT_JOURNAL');
    }
    if (r.receipt !== null) {
      const v = JSON.parse(r.receipt);
      if (v.version !== 1 || !['existing', 'created', 'not_deployed', 'rejected'].includes(v.kind)) p.fail('CORRUPT_JOURNAL');
    }
  }
  if (j.db.prepare('SELECT count(*) n FROM events e LEFT JOIN requests r ON r.id=e.id WHERE r.id IS NULL').get().n) p.fail('CORRUPT_JOURNAL');
}
function initialize(directory, config, confirmedFresh) {
  if (confirmedFresh !== true) p.fail('FRESH_INSTALL_CONFIRMATION_REQUIRED');
  const j = new Journal(directory, p.config(config), { initialize: true });
  try { validateRows(j); sync(directory); } finally { j.close(); }
}
async function backupJournal(j, destination, clock = Date.now) {
  if (!path.isAbsolute(destination) || path.resolve(destination).startsWith(path.dirname(j.lock) + path.sep)) p.fail('INVALID_BACKUP_DESTINATION');
  validateRows(j);
  fs.mkdirSync(destination, { mode: 0o700 }); // exclusive directory; no overwriting older backups
  const file = path.join(destination, 'requests.sqlite');
  fs.closeSync(fs.openSync(file, 'wx', 0o600));
  await backup(j.db, file);
  fs.chmodSync(file, 0o600); sync(file);
  const saved = new DatabaseSync(file, { readOnly: true });
  let manifest;
  try {
    if (saved.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok') p.fail('CORRUPT_BACKUP');
    manifest = { version: 1, scope: p.scope(j.config), sha256: fileHash(file), createdAt: clock(),
      requests: saved.prepare('SELECT count(*) n FROM requests').get().n, events: saved.prepare('SELECT count(*) n FROM events').get().n };
  } finally { saved.close(); }
  const index = path.join(destination, 'manifest.json'), fd = fs.openSync(index, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(manifest)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  sync(destination); sync(path.dirname(destination));
  return manifest;
}
function restoreBackup(source, destination, config, clock = Date.now) {
  config = p.config(config); privateDirectory(source);
  if (!path.isAbsolute(destination) || fs.existsSync(destination)) p.fail('RESTORE_TARGET_NOT_EMPTY');
  const index = path.join(source, 'manifest.json'), file = path.join(source, 'requests.sqlite');
  privateFile(index, 4096); privateFile(file);
  const m = JSON.parse(fs.readFileSync(index, 'utf8'));
  p.exact(m, ['version', 'scope', 'sha256', 'createdAt', 'requests', 'events']);
  if (m.version !== 1 || m.scope !== p.scope(config) || !p.hex64(m.sha256) || m.sha256 !== fileHash(file)
    || !Number.isSafeInteger(m.createdAt) || m.createdAt < 0 || !Number.isSafeInteger(m.requests) || m.requests < 0
    || !Number.isSafeInteger(m.events) || m.events < 0) p.fail('CORRUPT_BACKUP');
  // Publish the new directory only AFTER validation and durable read-only gate.
  // A failed staging directory is retained for inspection; source/old data stay intact.
  const staging = destination + '.restore-' + p.randomId();
  fs.mkdirSync(staging, { mode: 0o700 });
  fs.copyFileSync(file, path.join(staging, 'requests.sqlite'), fs.constants.COPYFILE_EXCL);
  fs.chmodSync(path.join(staging, 'requests.sqlite'), 0o600);
  const j = new Journal(staging, config);
  try {
    validateRows(j);
    if (j.db.prepare('SELECT count(*) n FROM requests').get().n !== m.requests || j.db.prepare('SELECT count(*) n FROM events').get().n !== m.events) p.fail('CORRUPT_BACKUP');
    j.restoreGate(clock());
  } finally { j.close(); }
  sync(path.join(staging, 'requests.sqlite')); sync(staging);
  // Do not replace an existing target, including an empty directory.
  fs.mkdirSync(destination, { mode: 0o700 }); // atomic reservation, never replaces a racing target
  fs.renameSync(path.join(staging, 'requests.sqlite'), path.join(destination, 'requests.sqlite'));
  sync(destination); sync(path.dirname(destination));
  fs.rmdirSync(staging); sync(path.dirname(staging));
  return { restored: true, recoveryMode: true, requests: m.requests };
}
function readonlyAdapter(adapter) {
  return { derive: (...args) => adapter.derive(...args), inspect: (...args) => adapter.inspect(...args), receipt: (...args) => adapter.receipt(...args) };
}
async function recheck(j, adapter, requestId, clock = Date.now) {
  if (!p.hex64(requestId)) p.fail('INVALID_REQUEST');
  const r = j.get(requestId); if (!r) p.fail('REQUEST_NOT_FOUND');
  if (!['uncertain', 'failed', 'blocked', 'active'].includes(r.phase)) p.fail('RECHECK_NOT_READONLY');
  if (r.phase === 'active') return publicStatus(r);
  const service = new Registrar({ journal: j, adapter: readonlyAdapter(adapter), config: j.config, clock });
  await service.reconcile(r);
  return publicStatus(j.get(r.id));
}
async function recoverRequest(j, adapter, input, clock = Date.now) {
  p.exact(input, ['publicKey', 'walletName', 'requestId']);
  const who = p.identity({ publicKey: input.publicKey, walletName: input.walletName });
  if (!p.hex64(input.requestId)) p.fail('INVALID_REQUEST');
  const derived = await adapter.derive(who);
  if (!derived || derived.codeHash !== j.config.walletCodeHash || !/^0:[a-f0-9]{64}$/.test(derived.address)) p.fail('CODE_MISMATCH');
  const r = j.recoverIdentity(who, derived.address, input.requestId, clock());
  // An existing queued record cannot become a second request or get sent here.
  if (!['uncertain', 'failed', 'blocked', 'active'].includes(r.phase)) return publicStatus(r);
  return recheck(j, adapter, r.id, clock);
}
function rebind(j, next, clock = Date.now) {
  next=p.config(next); validateRows(j);
  for(const field of ['origin','market','dapp','walletCodeHash'])if(next[field]!==j.config[field])p.fail('REBIND_CONTEXT_CHANGED');
  // Новый код маркета на том же адресе (обновление PM5, 20.11.2026). Допустимо только когда
  // ни одно сообщение активации не может быть ещё в пути: служба остановлена, а у всех
  // заявок «в работе» сохранённое сообщение уже просрочено.
  if(next.marketCodeHash!==j.config.marketCodeHash){
    const now=Math.floor(clock()/1000);
    if(j.db.prepare("SELECT count(*) n FROM requests WHERE phase IN ('checking','prepared','sending')").get().n)p.fail('REBIND_CONTEXT_CHANGED');
    for(const r of j.db.prepare("SELECT message FROM requests WHERE phase='uncertain' AND message IS NOT NULL").iterate())
      if(JSON.parse(r.message).expiresAt>=now)p.fail('REBIND_CONTEXT_CHANGED');
  }
  if(j.pendingCount()>next.maxRecords)p.fail('JOURNAL_FULL');
  const before=p.scope(j.config),after=p.scope(next);
  j.tx(()=>{
    j.time(clock());
    const history=JSON.parse(j.db.prepare("SELECT value FROM meta WHERE key='scope-history'").get()?.value||'[]');
    if(before!==after&&!history.includes(before))history.push(before);
    j.db.prepare("INSERT INTO meta VALUES ('scope-history',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(history));
    for(const r of j.db.prepare('SELECT id,who,address FROM requests').iterate())j.db.prepare('UPDATE requests SET intent=? WHERE id=?').run(p.intent(next,JSON.parse(r.who),r.address),r.id);
    j.db.prepare("UPDATE meta SET value=? WHERE key='scope'").run(after);
  });
  j.config=next; validateRows(j);
  return { rebound:true, previousScope:before, scope:after, recoveryMode:j.recoveryMode() };
}
// Initial rollout only: update the approved market code hash without changing
// keys or identities. A nonempty journal needs a separately reviewed migration;
// never reinterpret a previous signed message under another market code.
function bootstrapCode(j,next,clock=Date.now) {
  next=p.config(next);validateRows(j);
  for(const field of Object.keys(j.config))if(field!=='marketCodeHash'&&next[field]!==j.config[field])p.fail('BOOTSTRAP_CONTEXT_CHANGED');
  if(j.recoveryMode())p.fail('REGISTRATION_RECOVERY_REQUIRED');
  for(const table of ['requests','events','challenges'])if(j.db.prepare('SELECT count(*) n FROM '+table).get().n!==0)p.fail('BOOTSTRAP_JOURNAL_NOT_EMPTY');
  const before=p.scope(j.config),after=p.scope(next);
  j.tx(()=>{
    const at=j.time(clock());
    const history=JSON.parse(j.db.prepare("SELECT value FROM meta WHERE key='bootstrap-code-history'").get()?.value||'[]');
    history.push({at,previousCodeHash:j.config.marketCodeHash,marketCodeHash:next.marketCodeHash,previousScope:before,scope:after});
    j.db.prepare("INSERT INTO meta VALUES ('bootstrap-code-history',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(history));
    j.db.prepare("UPDATE meta SET value=? WHERE key='scope'").run(after);
  });
  j.config=next;validateRows(j);
  return {bootstrapped:true,previousScope:before,scope:after};
}
// Change only the creation template, never reinterpret a persisted registration.
// The rollout stops the service and makes a verified backup before this call.
function bootstrapWalletCode(j,next,clock=Date.now) {
  next=p.config(next);validateRows(j);
  for(const field of Object.keys(j.config))if(field!=='walletCodeHash'&&next[field]!==j.config[field])p.fail('BOOTSTRAP_CONTEXT_CHANGED');
  if(j.recoveryMode())p.fail('REGISTRATION_RECOVERY_REQUIRED');
  for(const table of ['requests','events','challenges'])if(j.db.prepare('SELECT count(*) n FROM '+table).get().n!==0)p.fail('BOOTSTRAP_JOURNAL_NOT_EMPTY');
  if(next.walletCodeHash===j.config.walletCodeHash)p.fail('BOOTSTRAP_CONTEXT_CHANGED');
  const before=p.scope(j.config),after=p.scope(next);
  j.tx(()=>{
    const at=j.time(clock());
    const history=JSON.parse(j.db.prepare("SELECT value FROM meta WHERE key='wallet-code-history'").get()?.value||'[]');
    history.push({at,previousCodeHash:j.config.walletCodeHash,walletCodeHash:next.walletCodeHash,previousScope:before,scope:after});
    j.db.prepare("INSERT INTO meta VALUES ('wallet-code-history',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(JSON.stringify(history));
    j.db.prepare("UPDATE meta SET value=? WHERE key='scope'").run(after);
  });
  j.config=next;validateRows(j);
  return {bootstrapped:true,previousScope:before,scope:after};
}
module.exports = { initialize, validateRows, backupJournal, restoreBackup, recheck, recoverRequest, rebind, bootstrapCode, bootstrapWalletCode };
