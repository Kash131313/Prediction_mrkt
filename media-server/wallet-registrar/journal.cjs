'use strict';
const fs=require('node:fs'),path=require('node:path');
const {DatabaseSync}=require('node:sqlite');
const p=require('./protocol.cjs');
class Journal{
 constructor(directory,config,{initialize=false}={}){
  if(!path.isAbsolute(directory))p.fail('INVALID_DATA_DIRECTORY');
  fs.mkdirSync(directory,{recursive:true,mode:0o700});
  const dir=fs.lstatSync(directory);if(!dir.isDirectory()||dir.isSymbolicLink()||(dir.mode&0o077))p.fail('INSECURE_DATA_DIRECTORY');
  this.lock=path.join(directory,'instance.lock');this.lockFd=fs.openSync(this.lock,'wx',0o600);
  try{
   fs.writeFileSync(this.lockFd,JSON.stringify({pid:process.pid,startedAt:Date.now()}));fs.fsyncSync(this.lockFd);
   const file=path.join(directory,'requests.sqlite');
   // Starting a service must never turn a lost journal into an empty one.
   if(!fs.existsSync(file)&&!initialize)p.fail('JOURNAL_MISSING');
   if(initialize&&fs.readdirSync(directory).some(name=>name!=='instance.lock'))p.fail('INITIALIZATION_NOT_EMPTY');
   let fresh=false;let fd;try{fd=fs.openSync(file,'wx',0o600);fs.closeSync(fd);fresh=true;}catch(e){if(e.code!=='EEXIST')throw e;}
   const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||(st.mode&0o077))p.fail('INSECURE_JOURNAL');
   // New directory entries (including the instance lock) are durable before use.
   const parent=fs.openSync(directory,'r');try{fs.fsyncSync(parent);}finally{fs.closeSync(parent);}
   this.db=new DatabaseSync(file);
   const version=this.db.prepare('PRAGMA user_version').get().user_version;
   if(!fresh&&![1,2].includes(version))p.fail(version>2?'FUTURE_JOURNAL':'UNKNOWN_JOURNAL');
   if(this.db.prepare('PRAGMA quick_check').get().quick_check!=='ok')p.fail('CORRUPT_JOURNAL');
   if(!fresh){
    const expected={meta:'key,value',challenges:'id,who,address,action,request_id,expires,created,ip,payload,signature',requests:'id,intent,who,address,name,phase,created,updated,message,error'+(version===2?',receipt':''),events:'seq,id,at,phase,error'};
    for(const [table,columns]of Object.entries(expected))if(this.db.prepare('PRAGMA table_info('+table+')').all().map(r=>r.name).join(',')!==columns)p.fail('CORRUPT_JOURNAL');
   }
   this.db.exec('PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA; PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON;');
   if(fresh)this.tx(()=>this.db.exec(`CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS challenges(id TEXT PRIMARY KEY,who TEXT NOT NULL,address TEXT NOT NULL,action TEXT NOT NULL,request_id TEXT,expires INTEGER NOT NULL,created INTEGER NOT NULL,ip TEXT NOT NULL,payload TEXT NOT NULL,signature TEXT);
    CREATE TABLE requests(id TEXT PRIMARY KEY,intent TEXT NOT NULL UNIQUE,who TEXT NOT NULL,address TEXT NOT NULL,name TEXT NOT NULL UNIQUE,phase TEXT NOT NULL,created INTEGER NOT NULL,updated INTEGER NOT NULL,message TEXT,error TEXT,receipt TEXT);
    CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY,id TEXT NOT NULL,at INTEGER NOT NULL,phase TEXT NOT NULL,error TEXT);
    CREATE INDEX IF NOT EXISTS challenge_rate ON challenges(ip,created);
    CREATE INDEX IF NOT EXISTS request_phase ON requests(phase);
    PRAGMA user_version=2;`));
   this.config=config;
   this.tx(()=>{
    const old=this.db.prepare('SELECT value FROM meta WHERE key=?').get('scope');
    if(!fresh&&!old)p.fail('CORRUPT_JOURNAL');
    if(old&&old.value!==p.scope(config))p.fail('JOURNAL_CONFIG_CHANGED');
    // Scope/schema are validated first. ALTER + version are one durable commit;
    // any interruption/full disk rolls back without losing a saved message.
    if(!fresh&&version===1)this.db.exec('ALTER TABLE requests ADD COLUMN receipt TEXT; PRAGMA user_version=2;');
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('scope',p.scope(config));
    this.db.prepare('INSERT OR IGNORE INTO meta VALUES (?,?)').run('ip-salt',p.randomId());
   });
   this.db.exec('CREATE INDEX IF NOT EXISTS request_created ON requests(created,id);');
   this.salt=this.db.prepare('SELECT value FROM meta WHERE key=?').get('ip-salt').value;
  }catch(e){this.close();throw e;}
 }
 tx(fn){this.db.exec('BEGIN IMMEDIATE');try{const value=fn();this.db.exec('COMMIT');return value;}catch(e){try{this.db.exec('ROLLBACK');}catch{}throw e;}}
 time(now){
  if(!Number.isSafeInteger(now)||now<0)p.fail('INVALID_CLOCK');
  const prev=Number(this.db.prepare("SELECT value FROM meta WHERE key='clock'").get()?.value||0);
  if(now<prev)p.fail('CLOCK_ROLLBACK');
  this.db.prepare("INSERT INTO meta VALUES ('clock',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value").run(String(now));return now;
 }
 event(id,phase,at,error=null){this.db.prepare('INSERT INTO events(id,at,phase,error) VALUES (?,?,?,?)').run(id,at,phase,error);}
 challenge(who,address,action,requestId,ip,now){return this.tx(()=>{
  now=this.time(now);this.db.prepare('DELETE FROM challenges WHERE expires<? AND created<?').run(now,now-3600000);
  if(this.db.prepare('SELECT count(*) n FROM challenges').get().n>=this.config.maxRecords)p.fail('JOURNAL_FULL');
  const hash=p.digest(this.salt+String(ip));
  if(this.db.prepare('SELECT count(*) n FROM challenges WHERE ip=? AND created>?').get(hash,now-3600000).n>=60||this.db.prepare('SELECT count(*) n FROM challenges WHERE who=? AND created>?').get(JSON.stringify(who),now-3600000).n>=20)p.fail('RATE_LIMIT');
  if(action==='status'){
   const r=this.get(requestId);if(r&&(r.who!==JSON.stringify(who)||r.address!==address))p.fail('REQUEST_NOT_FOUND');
  }
  const id=p.randomId(),expiresAt=now+this.config.challengeSeconds*1000,message=p.payload(this.config,id,who,address,action,requestId,expiresAt);
  this.db.prepare('INSERT INTO challenges VALUES (?,?,?,?,?,?,?,?,?,NULL)').run(id,JSON.stringify(who),address,action,requestId,expiresAt,now,hash,message);
  return {challengeId:id,message,expiresAt,address};
 });}
 authorize(id,signature,now){return this.tx(()=>{
  now=this.time(now);const c=this.db.prepare('SELECT * FROM challenges WHERE id=?').get(id);
  if(!c)p.fail('CHALLENGE_NOT_FOUND');if(c.expires<=now)p.fail('PROOF_EXPIRED');
  const who=JSON.parse(c.who);p.proof(who.publicKey,c.payload,signature);
  if(c.signature&&c.signature!==signature)p.fail('PROOF_ALREADY_USED');
  this.db.prepare('UPDATE challenges SET signature=? WHERE id=?').run(signature,id);
  if(c.action==='status'){
   // A lost first response may leave the client with a challenge ID rather
   // than the canonical ID of an older identical intent. Resolve only AFTER
   // owner proof, without ever inserting/signing/sending a request.
   const r=this.get(c.request_id)||this.db.prepare('SELECT * FROM requests WHERE intent=?').get(p.intent(this.config,who,c.address));
   if(!r||r.who!==c.who||r.address!==c.address)p.fail('REQUEST_NOT_FOUND');return r;
  }
  const key=p.intent(this.config,who,c.address),existing=this.db.prepare('SELECT * FROM requests WHERE intent=?').get(key);
  if(this.recoveryMode())p.fail('REGISTRATION_RECOVERY_REQUIRED');
  if(existing&&existing.phase==='failed'&&p.RETRYABLE.includes(existing.error)){
   // «Не создался» (20.11.2026): в сети точно ничего не осталось — та же заявка
   // начинается заново, с новым сообщением. Прежнее сообщение просрочено и не пройдёт.
   this.db.prepare("UPDATE requests SET phase='queued',updated=?,message=NULL,error=NULL,receipt=NULL WHERE id=?").run(now,existing.id);
   this.event(existing.id,'queued',now,'RETRY');return this.get(existing.id);
  }
  if(existing)return existing;
  if(this.db.prepare('SELECT id FROM requests WHERE name=?').get(who.walletName))p.fail('NAME_PENDING');
  if(this.pendingCount()>=this.config.maxRecords)p.fail('JOURNAL_FULL');
  const day=Math.floor(now/86400000)*86400000;
  if(this.config.dailyLimit!==0&&this.db.prepare('SELECT count(*) n FROM requests WHERE created>=?').get(day).n>=this.config.dailyLimit)p.fail('DAILY_LIMIT');
  this.db.prepare('INSERT INTO requests VALUES (?,?,?,?,?,\'queued\',?,?,NULL,NULL,NULL)').run(id,key,c.who,c.address,who.walletName,now,now);
  this.event(id,'queued',now);return this.get(id);
 });}
 pendingCount(){return this.db.prepare("SELECT count(*) n FROM requests WHERE phase NOT IN ('active','failed')").get().n;}
 get(id){return this.db.prepare('SELECT * FROM requests WHERE id=?').get(id);}
 recoveryMode(){const r=this.db.prepare("SELECT value FROM meta WHERE key='recovery-mode'").get();if(r&&r.value!=='1')p.fail('CORRUPT_JOURNAL');return Boolean(r);}
 restoreGate(now){return this.tx(()=>{
  this.time(now);this.db.prepare("INSERT INTO meta VALUES ('recovery-mode','1') ON CONFLICT(key) DO UPDATE SET value='1'").run();
  // An older backup cannot prove that a queued request was never sent later.
  const rows=this.db.prepare("SELECT id FROM requests WHERE phase IN ('queued','checking','prepared','sending')").all();
  for(const r of rows){this.db.prepare("UPDATE requests SET phase='uncertain',updated=?,error='JOURNAL_RESTORED' WHERE id=?").run(now,r.id);this.event(r.id,'uncertain',now,'JOURNAL_RESTORED');}
 });}
 recoverIdentity(who,address,requestId,now){return this.tx(()=>{
  now=this.time(now);if(!p.hex64(requestId)||!/^0:[a-f0-9]{64}$/.test(address))p.fail('INVALID_REQUEST');
  const old=this.db.prepare('SELECT * FROM requests WHERE intent=?').get(p.intent(this.config,who,address));
  if(old)return old;
  if(this.get(requestId)||this.db.prepare('SELECT id FROM requests WHERE name=?').get(who.walletName))p.fail('NAME_PENDING');
  if(this.pendingCount()>=this.config.maxRecords)p.fail('JOURNAL_FULL');
  // Operator reconstruction is READ ONLY: never queue, prepare or finance.
  this.db.prepare("INSERT INTO requests VALUES (?,?,?,?,?,'uncertain',?,?,NULL,'JOURNAL_RESTORED',NULL)").run(requestId,p.intent(this.config,who,address),JSON.stringify(who),address,who.walletName,now,now);
  this.event(requestId,'uncertain',now,'JOURNAL_RESTORED');return this.get(requestId);
 });}
 list(phases,after=null){
  const cursor=after?' AND (created>? OR (created=? AND id>?))':'';
  return this.db.prepare('SELECT * FROM requests WHERE phase IN ('+phases.map(()=>'?').join(',')+')'+cursor+' ORDER BY created,id LIMIT 200').all(...phases,...(after?[after.created,after.created,after.id]:[]));
 }
 transition(id,from,phase,now,{message,receipt,error=null,note=null}={}){return this.tx(()=>{
  now=this.time(now);const r=this.get(id);if(!r||!from.includes(r.phase))p.fail('REQUEST_STATE_CHANGED');
  this.db.prepare('UPDATE requests SET phase=?,updated=?,message=?,error=?,receipt=? WHERE id=?').run(phase,now,message===undefined?r.message:JSON.stringify(message),error,receipt===undefined?r.receipt:JSON.stringify(receipt),id);
  this.event(id,phase,now,note??error);return this.get(id);
 });}
 recover(now){
  // Recover ALL batches, without loading an unbounded collection of BOCs.
  for(;;){
   const rows=this.db.prepare("SELECT * FROM requests WHERE phase IN ('checking','prepared','sending') OR (phase='active' AND receipt IS NULL) ORDER BY created,id LIMIT 200").all();
   if(!rows.length)break;
   for(const r of rows)this.transition(r.id,[r.phase],'uncertain',now,{error:r.phase==='active'?'RECEIPT_REQUIRED':'PROCESS_INTERRUPTED'});
  }
 }
 close(){try{this.db?.close();}finally{this.db=undefined;if(this.lockFd!==undefined){fs.closeSync(this.lockFd);this.lockFd=undefined;fs.unlinkSync(this.lock);}}}
}
module.exports={Journal};
