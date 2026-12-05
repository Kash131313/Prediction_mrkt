'use strict';
// Permanent financial facts. Notification cleanup never touches this database.
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {DatabaseSync}=require('node:sqlite');
const express=require('express');
const {identity,proof}=require('./wallet-registrar/protocol.cjs');
const {canonicalWallet}=require('./push-registry');
const DOMAIN='#4ALL financial archive access\n';
const HEX=/^[a-f0-9]{64}$/;
const hash=v=>crypto.createHash('sha256').update(v).digest('hex');
const fail=(code,status=400)=>{throw Object.assign(Error(code),{status});};
const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
function canonicalAccount(raw,dapp){if(typeof raw!=='string')fail('ARCHIVE_ACCOUNT');const value=raw.toLowerCase();if(/^0:[a-f0-9]{64}$/.test(value)&&value.slice(2)!=='0'.repeat(64))return dapp+'::'+value.slice(2);if(!/^[a-f0-9]{64}::[a-f0-9]{64}$/.test(value)||value.slice(66)==='0'.repeat(64))fail('ARCHIVE_ACCOUNT');return value;}
function createFinancialArchive({file,origin,dapp,derive,now=Date.now,fault=()=>{},initialize=false,notificationFeed=null,webPush=null,adminNotificationOptions={},agentOperations={},agentStorageKey=null}){
 if(new URL(origin).origin!==origin||!origin.startsWith('https://')||!HEX.test(dapp))throw Error('ARCHIVE_SCOPE');
 if(file!==':memory:'){
  // A normal restart must never replace a missing permanent archive with an
  // empty database. Only the explicit first-install step may initialize it.
  if(!fs.existsSync(file)&&!initialize)throw Error('ARCHIVE_STORAGE_MISSING');
  fs.mkdirSync(path.dirname(file),{recursive:true,mode:0o700});
  for(const p of [path.dirname(file),file])if(fs.existsSync(p)&&fs.lstatSync(p).isSymbolicLink())throw Error('ARCHIVE_STORAGE');
  fs.chmodSync(path.dirname(file),0o700);
 }
 const db=new DatabaseSync(file),one=(s,...a)=>db.prepare(s).get(...a),all=(s,...a)=>db.prepare(s).all(...a),run=(s,...a)=>db.prepare(s).run(...a);
 const tx=fn=>{db.exec('BEGIN IMMEDIATE');try{const out=fn();fault('commit');db.exec('COMMIT');return out;}catch(e){db.exec('ROLLBACK');throw e;}};
 db.exec('PRAGMA journal_mode=WAL;PRAGMA synchronous=FULL;PRAGMA busy_timeout=5000;PRAGMA foreign_keys=ON;');
 if(one('PRAGMA user_version').user_version===0){
  if(one("SELECT COUNT(*) n FROM sqlite_master WHERE type='table'").n)throw Error('ARCHIVE_STORAGE');
  db.exec(`BEGIN IMMEDIATE;
   CREATE TABLE scope(origin TEXT NOT NULL,dapp TEXT NOT NULL) STRICT;
   CREATE TABLE wallets(wallet TEXT PRIMARY KEY,created INTEGER NOT NULL) STRICT;
   CREATE TABLE capabilities(hash TEXT PRIMARY KEY,wallet TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
   CREATE TABLE challenges(id TEXT PRIMARY KEY,message TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
   CREATE TABLE proofs(id TEXT PRIMARY KEY,account TEXT NOT NULL,created INTEGER NOT NULL,boc TEXT NOT NULL) STRICT;
   CREATE TABLE facts(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT NOT NULL UNIQUE,category TEXT NOT NULL,kind TEXT NOT NULL,created INTEGER NOT NULL,transaction_id TEXT NOT NULL REFERENCES proofs(id),payload TEXT NOT NULL,metadata TEXT) STRICT;
   CREATE TABLE participants(fact TEXT NOT NULL REFERENCES facts(id),wallet TEXT NOT NULL,role TEXT NOT NULL,PRIMARY KEY(fact,wallet,role)) STRICT;
   CREATE INDEX participant_wallet ON participants(wallet,fact);
   CREATE INDEX fact_time ON facts(created DESC,id DESC);
   CREATE TABLE streams(account TEXT PRIMARY KEY,cursor TEXT NOT NULL,through_time INTEGER NOT NULL,available_since INTEGER NOT NULL,updated INTEGER NOT NULL) STRICT;
   CREATE TABLE gaps(id INTEGER PRIMARY KEY,account TEXT NOT NULL,from_time INTEGER NOT NULL,to_time INTEGER NOT NULL,reason TEXT NOT NULL,created INTEGER NOT NULL) STRICT;
   PRAGMA application_id=1178686024;PRAGMA user_version=1;COMMIT;`);
  run('INSERT INTO scope VALUES(?,?)',origin,dapp);
 }
 if(![1,2].includes(one('PRAGMA user_version').user_version)||one('PRAGMA application_id').application_id!==1178686024)throw Error('ARCHIVE_STORAGE_VERSION');
 const scope=one('SELECT * FROM scope');if(scope.origin!==origin||scope.dapp!==dapp)throw Error('ARCHIVE_SCOPE');
 if(file!==':memory:')fs.chmodSync(file,0o600);
 const canonical=w=>canonicalWallet(w,dapp);
 const limits=new Map();let deriving=0;
 function limit(key,max){for(const[k,v]of limits)if(v.until<=now())limits.delete(k);if(!limits.has(key)){if(limits.size>=8192)fail('ARCHIVE_BUSY',503);limits.set(key,{n:0,until:now()+60000});}if(++limits.get(key).n>max)fail('ARCHIVE_RATE_LIMIT',429);}
 function auth(req){const token=/^Bearer ([a-f0-9]{64})$/.exec(req.headers.authorization||'')?.[1];const c=token&&one('SELECT wallet,expires FROM capabilities WHERE hash=?',hash(token));if(!c||c.expires<=now())fail('ARCHIVE_AUTH_REQUIRED',401);limit('w:'+c.wallet,120);return c.wallet;}
 // Сигналы кошелька (13.11.2026): открытый сайт держит одно соединение и получает
 // только короткие сигналы своего кошелька: «history» (новая операция в архиве,
 // значит и баланс) и «notifications». Данные сайт перечитывает сам обычными запросами.
 const walletStreams=new Map();let streamCount=0;const MAX_PER_WALLET=5,MAX_STREAMS=5000;
 function walletChanged(raw,kind){let wallet;try{wallet=canonical(raw);}catch{return 0;}const set=walletStreams.get(wallet);if(!set||!['history','notifications'].includes(kind))return 0;const line='data: '+JSON.stringify({version:1,kind})+'\n\n';for(const res of set){try{res.write(line);}catch{}}return set.size;}
 function seedWallets(wallets){tx(()=>{for(const raw of wallets){const w=canonical(raw);run('INSERT OR IGNORE INTO wallets VALUES(?,?)',w,now());}});}
 function checkpoint(account){return one('SELECT * FROM streams WHERE account=?',canonicalAccount(account,dapp))||null;}
 function commitBatch({account,expectedCursor=null,cursor,through,availableSince,proofs,facts,gap=null,wallets=[],adminPublicKey=null}){
  account=canonicalAccount(account,dapp);
  if(typeof cursor!=='string'||!cursor.length||cursor.length>512||/[\x00-\x1f]/.test(cursor)||!Number.isSafeInteger(through)||through<0||!Number.isSafeInteger(availableSince)||availableSince<0||!Array.isArray(proofs)||proofs.length>500||!Array.isArray(facts)||facts.length>10000)fail('ARCHIVE_BATCH');
  if(!Array.isArray(wallets)||wallets.length>100000)fail('ARCHIVE_BATCH');
  const discovered=wallets.map(canonical);
  const changed=new Set();
  const result=tx(()=>{
   if(adminPublicKey!==null){if(account!==dapp+'::'+dapp||!HEX.test(adminPublicKey)||adminPublicKey==='0'.repeat(64))fail('ARCHIVE_PROOF');run("INSERT INTO archive_settings VALUES('admin-public-key',?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",adminPublicKey);}
   const previous=checkpoint(account);if((previous?.cursor||null)!==expectedCursor)fail('ARCHIVE_CURSOR_CONFLICT',409);
   if(previous&&(cursor<previous.cursor||through<previous.through_time))fail('ARCHIVE_CURSOR_CONFLICT',409);
   for(const wallet of discovered)run('INSERT OR IGNORE INTO wallets VALUES(?,?)',wallet,now());
   for(const p of proofs){
    if(!p||!HEX.test(p.id)||canonicalAccount(p.account,dapp)!==account||!Number.isSafeInteger(p.created)||p.created<0||typeof p.boc!=='string'||p.boc.length>24*1024*1024||p.boc.length<4)fail('ARCHIVE_PROOF');
    const old=one('SELECT * FROM proofs WHERE id=?',p.id);if(old&&(old.account!==account||old.created!==p.created||old.boc!==p.boc))fail('ARCHIVE_PROOF_CONFLICT',409);
    run('INSERT OR IGNORE INTO proofs VALUES(?,?,?,?)',p.id,account,p.created,p.boc);
   }
   for(const f of facts){
    if(!f||typeof f.id!=='string'||!/^([a-f0-9]{64})(:[a-z_]+)?$/.test(f.id)||!['transfer','exchange','secondary','market'].includes(f.category)||typeof f.kind!=='string'||!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(f.kind)||!Number.isSafeInteger(f.created)||f.created<0||!HEX.test(f.transaction_id)||!Array.isArray(f.participants)||f.participants.length>256||!f.payload||typeof f.payload!=='object'||Array.isArray(f.payload))fail('ARCHIVE_FACT');
    const p=one('SELECT account,created FROM proofs WHERE id=?',f.transaction_id);if(!p||p.account!==account||p.created!==f.created)fail('ARCHIVE_PROOF');
    const metadata=f.metadata?JSON.stringify(f.metadata):null;if(metadata&&metadata.length>32000)fail('ARCHIVE_FACT');
    const payload=JSON.stringify(f.payload);if(payload.length>256*1024)fail('ARCHIVE_FACT');
    const old=one('SELECT * FROM facts WHERE id=?',f.id);
    if(old&&(old.category!==f.category||old.kind!==f.kind||old.created!==f.created||old.transaction_id!==f.transaction_id||old.payload!==payload))fail('ARCHIVE_FACT_CONFLICT',409);
    const roles=f.participants.map(p=>({wallet:canonical(p.wallet),role:p.role}));
    if(roles.some(p=>!['owner','sender','recipient','buyer','seller','actor'].includes(p.role)))fail('ARCHIVE_FACT');
    if(old){const existing=all('SELECT wallet,role FROM participants WHERE fact=? ORDER BY wallet,role',f.id);const wanted=[...new Map(roles.map(p=>[p.wallet+':'+p.role,p])).values()].sort((a,b)=>a.wallet.localeCompare(b.wallet)||a.role.localeCompare(b.role));if(JSON.stringify(existing)!==JSON.stringify(wanted))fail('ARCHIVE_FACT_CONFLICT',409);}
    const inserted=run('INSERT OR IGNORE INTO facts(id,category,kind,created,transaction_id,payload,metadata) VALUES(?,?,?,?,?,?,?)',f.id,f.category,f.kind,f.created,f.transaction_id,payload,metadata).changes>0;
    if(inserted)for(const p of roles)changed.add(p.wallet);
    if(metadata){const saved=old?.metadata?JSON.parse(old.metadata):{};run('UPDATE facts SET metadata=? WHERE id=?',JSON.stringify({...JSON.parse(metadata),...saved}),f.id);}
    for(const p of roles)run('INSERT OR IGNORE INTO participants VALUES(?,?,?)',f.id,p.wallet,p.role);
   }
   if(gap){if(!Number.isSafeInteger(gap.from)||!Number.isSafeInteger(gap.to)||gap.from<0||gap.to<gap.from)fail('ARCHIVE_GAP');run('INSERT INTO gaps(account,from_time,to_time,reason,created) VALUES(?,?,?,?,?)',account,gap.from,gap.to,'upstream-retention',now());}
   run('INSERT INTO streams VALUES(?,?,?,?,?) ON CONFLICT(account) DO UPDATE SET cursor=excluded.cursor,through_time=excluded.through_time,updated=excluded.updated',account,cursor,through,previous?.available_since??availableSince,now());
   return {proofs:proofs.length,facts:facts.length,cursor};
  });
  // Сигнал только после успешной записи и только для новых фактов (повторное чтение молчит).
  for(const wallet of changed)walletChanged(wallet,'history');
  return result;
 }
 const router=express.Router();
 // Match the already validated batch counts, including UTF-8 notification text.
 // Small authentication requests keep their original, narrower limit.
 router.use('/notification-put',express.json({limit:'3mb'}));
 router.use('/notification-state',express.json({limit:'256kb'}));
 router.use('/exchange-put',express.json({limit:'128kb'}));
 router.use(express.json({limit:'12kb'}));
 router.use((error,_req,res,next)=>{
  if(error.type==='entity.too.large')return res.status(413).json({error:'ARCHIVE_REQUEST_LIMIT'});
  if(error.type==='entity.parse.failed')return res.status(400).json({error:'ARCHIVE_QUERY'});
  next(error);
 });
 const route=fn=>async(req,res)=>{res.set('Cache-Control','no-store');try{res.json(await fn(req));}catch(e){res.status(e.status||503).json({error:/^ARCHIVE_[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_UNAVAILABLE'});}};
 router.post('/challenge',route(async req=>{
  limit('ip:'+(req.ip||'unknown'),12);if(deriving>=2)fail('ARCHIVE_BUSY',503);
  const who=identity({publicKey:req.body?.publicKey,walletName:req.body?.walletName});const requested=canonical(req.body.walletAddress);const secretHash=req.body.secretHash;if(!HEX.test(secretHash||'')||secretHash==='0'.repeat(64))fail('ARCHIVE_AUTH');
  deriving++;let computed;try{computed=await derive({...who,walletAddress:'0:'+requested.slice(66)});}finally{deriving--;}
  if(computed.dapp!==dapp||canonical(computed.address)!==requested||!HEX.test(computed.walletCodeHash||''))fail('ARCHIVE_AUTH',403);
  run('DELETE FROM challenges WHERE expires<=?',now());if(one('SELECT COUNT(*) n FROM challenges').n>=1024)fail('ARCHIVE_BUSY',503);
  const id=crypto.randomBytes(32).toString('hex'),expires=now()+120000;
  const message=DOMAIN+JSON.stringify({version:1,origin,dapp,walletAddress:requested,publicKey:who.publicKey,walletName:who.walletName,secretHash,challengeId:id,expiresAt:expires});
  run('INSERT INTO challenges VALUES(?,?,?)',id,message,expires);return{challengeId:id,message,serverTime:now()};
 }));
 router.post('/confirm',route(req=>{
  limit('ip:'+(req.ip||'unknown'),30);const {challengeId,signature}=req.body||{};if(!HEX.test(challengeId||''))fail('ARCHIVE_AUTH',403);
  const c=one('SELECT * FROM challenges WHERE id=?',challengeId);if(!c||c.expires<=now()||!c.message.startsWith(DOMAIN))fail('ARCHIVE_AUTH',403);
  const p=JSON.parse(c.message.slice(DOMAIN.length));try{proof(p.publicKey,c.message,signature);}catch{fail('ARCHIVE_AUTH',403);}
  const expires=now()+90*86400000;tx(()=>{run('INSERT OR REPLACE INTO capabilities VALUES(?,?,?)',p.secretHash,p.walletAddress,expires);run('INSERT OR IGNORE INTO wallets VALUES(?,?)',p.walletAddress,now());run('DELETE FROM challenges WHERE id=?',challengeId);});return{wallet:p.walletAddress,expiresAt:expires};
 }));
 router.post('/history',route(req=>{
  const wallet=auth(req),{category='all',before=null,limit:count=20}=req.body||{};
  if(req.body.wallet!==undefined&&canonical(req.body.wallet)!==wallet)fail('ARCHIVE_FORBIDDEN',403);
  if(!['all','transfer','exchange','secondary','market'].includes(category)||!Number.isInteger(count)||count<1||count>100)fail('ARCHIVE_QUERY');
  if(category==='exchange')return extra.exchangeHistory(wallet,before,count);
  let key=null;if(before!==null){try{key=JSON.parse(Buffer.from(before,'base64url'));}catch{fail('ARCHIVE_QUERY');}if(!key||key.wallet!==wallet||key.category!==category||!Number.isSafeInteger(key.created)||typeof key.id!=='string'||key.id.length>100)fail('ARCHIVE_QUERY');}
  const args=[wallet];let where='EXISTS(SELECT 1 FROM participants p WHERE p.fact=f.id AND p.wallet=?)';
  if(category==='market'||category==='all'){where="("+where+" OR (f.category='market' AND f.kind IN ('ResultProposed','ResultAnnounced','EventResolved','EventCancelled','DisputeOpened','AdminResolved','PublicationDepositsResolved') AND json_extract(f.metadata,'$.event_id') IN (SELECT json_extract(g.metadata,'$.event_id') FROM facts g JOIN participants q ON q.fact=g.id WHERE q.wallet=?)))";args.push(wallet);}
  if(category!=='all'){where+=' AND f.category=?';args.push(category);}if(key){where+=' AND (f.created<? OR (f.created=? AND f.id<?))';args.push(key.created,key.created,key.id);}
  const rows=all('SELECT f.* FROM facts f WHERE '+where+' ORDER BY f.created DESC,f.id DESC LIMIT ?',...args,count+1);const more=rows.length>count;rows.length=Math.min(rows.length,count);
  const records=rows.map(r=>{const metadata=r.metadata?JSON.parse(r.metadata):{};
   if(r.category==='exchange'&&metadata.input_message_id){const source=one("SELECT metadata FROM facts WHERE category='transfer' AND kind='OutgoingPayment' AND json_extract(payload,'$.message_id')=? LIMIT 1",metadata.input_message_id);if(source?.metadata)metadata.operation_id=JSON.parse(source.metadata).input_message_id;}
   return {...r,payload:JSON.parse(r.payload),metadata,roles:all('SELECT role FROM participants WHERE fact=? AND wallet=?',r.id,wallet).map(p=>p.role)};});
  const last=rows.at(-1);return{version:1,wallet,records,before:more?encode({wallet,category,created:last.created,id:last.id}):null,coverage:{complete:false,streams:all('SELECT account,through_time,available_since,updated FROM streams WHERE account=? OR account IN (SELECT account FROM proofs WHERE id IN (SELECT transaction_id FROM facts WHERE id IN (SELECT fact FROM participants WHERE wallet=?)))',wallet,wallet),gaps:all('SELECT from_time,to_time,reason FROM gaps WHERE account=? ORDER BY id',wallet)}};
 }));
 router.get('/wallet-stream',(req,res)=>{
  let wallet;try{wallet=auth(req);}catch(e){return res.status(e.status||401).set('Cache-Control','no-store').json({error:/^ARCHIVE_[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_AUTH_REQUIRED'});}
  const set=walletStreams.get(wallet)||new Set();
  if(streamCount>=MAX_STREAMS||set.size>=MAX_PER_WALLET)return res.status(429).set({'Cache-Control':'no-store','Retry-After':'30'}).json({error:'ARCHIVE_STREAM_LIMIT'});
  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'});res.flushHeaders();
  set.add(res);walletStreams.set(wallet,set);streamCount++;res.write('data: '+JSON.stringify({version:1,kind:'ready'})+'\n\n');
  const ping=setInterval(()=>{try{res.write(': ping\n\n');}catch{}},25000);ping.unref?.();
  res.on('close',()=>{clearInterval(ping);if(set.delete(res))streamCount--;if(!set.size)walletStreams.delete(wallet);});
 });
 router.post('/notification-feed',route(req=>{const wallet=auth(req);if(!notificationFeed)fail('ARCHIVE_UNAVAILABLE',503);return notificationFeed(wallet,req.body||{});}));
 router.post('/notification-push-config',route(req=>{auth(req);const push=webPush?.();if(!push)fail('PUSH_DISABLED',503);return {publicKey:push.publicKey};}));
 router.post('/notification-push-subscribe',route(req=>{const wallet=auth(req),push=webPush?.();if(!push)fail('PUSH_DISABLED',503);return push.subscribeWallet(wallet,req.body?.subscription);}));
 router.post('/disconnect',route(req=>{auth(req);run('DELETE FROM capabilities WHERE hash=?',hash(req.headers.authorization.slice(7)));return{ok:true};}));
 const extra=require('./archive-history-api').installArchiveHistory({db,router,route,auth,one,all,run,tx,canonical,canonicalAccount:r=>canonicalAccount(r,dapp),now,fail,origin,dapp});
 const adminNotifications=require('./admin-notifications').installAdminNotifications({db,router,route,auth,one,all,run,tx,now,fail,origin,dapp},{...adminNotificationOptions,record:(wallet,value)=>{extra.recordNotification(wallet,value);walletChanged(wallet,'notifications');}});
 const agents=require('./agent-broker').installAgentBroker({db,router,route,auth,one,all,run,tx,now,fail},agentOperations,{storageKey:agentStorageKey});
 return {...extra,agents,adminNotifications,authorize:auth,router,walletChanged,streams:()=>streamCount,commitBatch,checkpoint,seedWallets,hasProof:id=>typeof id==='string'&&HEX.test(id)&&!!one('SELECT 1 FROM proofs WHERE id=?',id),wallets:()=>all('SELECT wallet FROM wallets').map(r=>r.wallet),stats:()=>({proofs:one('SELECT COUNT(*) n FROM proofs').n,facts:one('SELECT COUNT(*) n FROM facts').n,streams:one('SELECT COUNT(*) n FROM streams').n,gaps:one('SELECT COUNT(*) n FROM gaps').n}),close(){db.close();}};
}
module.exports={createFinancialArchive,canonicalAccount,DOMAIN};
