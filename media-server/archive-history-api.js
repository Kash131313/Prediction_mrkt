'use strict';
// Additional readers share the permanent archive and its owner capability.
const crypto=require('node:crypto');
const {proof}=require('./wallet-registrar/protocol.cjs');
const ADMIN_DOMAIN='#4ALL archive account access\n';
function installArchiveHistory({db,router,route,auth,one,all,run,tx,canonical,canonicalAccount,now,fail,origin,dapp}){
 if(!one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='archive_settings'"))tx(()=>db.exec(`
  CREATE TABLE archive_settings(key TEXT PRIMARY KEY,value TEXT NOT NULL) STRICT;
  CREATE TABLE exchange_notes(wallet TEXT NOT NULL,id TEXT NOT NULL,created INTEGER NOT NULL,payload TEXT NOT NULL,PRIMARY KEY(wallet,id)) STRICT;
  CREATE TABLE public_accounts(account TEXT NOT NULL,wallet TEXT NOT NULL,created INTEGER NOT NULL,PRIMARY KEY(account,wallet)) STRICT;
  CREATE TABLE notification_records(seq INTEGER PRIMARY KEY AUTOINCREMENT,wallet TEXT NOT NULL,id TEXT NOT NULL,created INTEGER NOT NULL,kind TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(wallet,id)) STRICT;
  CREATE INDEX notification_time ON notification_records(wallet,created DESC,id DESC);
  CREATE TABLE notification_states(wallet TEXT NOT NULL,id TEXT NOT NULL,read INTEGER NOT NULL DEFAULT 0,deleted INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(wallet,id)) STRICT;
  CREATE TABLE messenger_notices(seq INTEGER PRIMARY KEY AUTOINCREMENT,actor TEXT NOT NULL,id TEXT NOT NULL,payload TEXT NOT NULL,UNIQUE(actor,id)) STRICT;
  CREATE INDEX messenger_notice_actor ON messenger_notices(actor,seq);
  CREATE TABLE notification_sources(stream TEXT PRIMARY KEY,seq INTEGER NOT NULL) STRICT;
  CREATE INDEX fact_event ON facts(json_extract(metadata,'$.event_id'));
  CREATE INDEX fact_message ON facts(json_extract(payload,'$.message_id'));
  CREATE INDEX proof_account_time ON proofs(account,created DESC,id DESC);
  INSERT INTO archive_settings VALUES('history-schema','1');`));
 if(one("SELECT value FROM archive_settings WHERE key='history-schema'")?.value!=='1')fail('ARCHIVE_STORAGE_VERSION',503);
 const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
 function pageKey(raw,wallet,category){if(raw==null)return null;let v;try{if(typeof raw!=='string'||raw.length>1024)throw Error();v=JSON.parse(Buffer.from(raw,'base64url'));}catch{fail('ARCHIVE_QUERY');}if(v.wallet!==wallet||v.category!==category||!Number.isSafeInteger(v.created)||typeof v.id!=='string'||v.id.length>256)fail('ARCHIVE_QUERY');return v;}
 const noticeId=v=>typeof v==='string'&&/^[A-Za-z0-9:_.-]{1,256}$/.test(v);
 function card(value){
  if(!value||!noticeId(value.id)||typeof value.title!=='string'||!value.title||value.title.length>1024||typeof value.body!=='string'||value.body.length>4096||!Number.isSafeInteger(value.timestamp)||value.timestamp<=0||value.timestamp>now()+86400000)fail('ARCHIVE_NOTIFICATION');
  const out={};for(const key of ['id','type','title','body','timestamp','targetScreen','params','read','legacy','market_proof_version','localized','preferenceKey'])if(value[key]!==undefined)out[key]=value[key];
  if(JSON.stringify(out).length>8192)fail('ARCHIVE_NOTIFICATION');return out;
 }
 function saveNotice(wallet,id,created,kind,payload){
  wallet=canonical(wallet);if(!noticeId(id)||!Number.isSafeInteger(created)||created<=0||typeof payload!=='string'||payload.length>12288)fail('ARCHIVE_NOTIFICATION');
  // A device card can enrich a generic server event; it cannot replace a financial fact.
  run(`INSERT INTO notification_records(wallet,id,created,kind,payload) VALUES(?,?,?,?,?) ON CONFLICT(wallet,id) DO UPDATE SET kind=CASE WHEN excluded.kind='card' THEN 'card' ELSE kind END,payload=CASE WHEN excluded.kind='card' THEN excluded.payload ELSE payload END`,wallet,id,created,kind,payload);
 }
 function mirrorNotifications(source,limit=1000){
  const stream=source.prepare('SELECT stream FROM feed_scope').get().stream;
  let through=one('SELECT seq FROM notification_sources WHERE stream=?',stream)?.seq||0;
  const rows=source.prepare('SELECT seq,wallet,id,payload,created FROM feed_events WHERE seq>? ORDER BY seq LIMIT ?').all(through,limit);
  if(rows.length)tx(()=>{for(const r of rows){saveNotice(r.wallet,r.id,r.created,'server',r.payload);through=r.seq;}run('INSERT INTO notification_sources VALUES(?,?) ON CONFLICT(stream) DO UPDATE SET seq=excluded.seq',stream,through);});
  return through;
 }
 router.post('/exchange-put',route(req=>{
  const wallet=auth(req),entries=req.body?.entries;if(!Array.isArray(entries)||entries.length>100)fail('ARCHIVE_QUERY');
  const checked=entries.map(e=>{if(!e||!/^[a-f0-9]{64}$/.test(e.message_id||'')||!['pending','delivered','refunded','rejected'].includes(e.outcome)||!Number.isSafeInteger(e.created_at)||e.created_at<=0||e.created_at>Math.floor(now()/1000)+86400||canonical(e.quote?.wallet)!==wallet)fail('ARCHIVE_QUERY');
   const q={wallet,from_token:e.quote.from_token,to_token:e.quote.to_token,amount_in_nano:e.quote.amount_in_nano,amount_out_nano:e.quote.amount_out_nano};
   if(!['NACKL','SHELL','USDC'].includes(q.from_token)||!['NACKL','SHELL','USDC'].includes(q.to_token)||q.from_token===q.to_token||![q.amount_in_nano,q.amount_out_nano].every(s=>typeof s==='string'&&/^[1-9][0-9]{0,38}$/.test(s)))fail('ARCHIVE_QUERY');
   if(e.receipt_id!==null&&!/^[a-f0-9]{64}$/.test(e.receipt_id||''))fail('ARCHIVE_QUERY');
   return {message_id:e.message_id,created_at:e.created_at,outcome:e.outcome,quote:q,receipt_id:e.receipt_id,received_nano:typeof e.received_nano==='string'&&/^[0-9]{1,39}$/.test(e.received_nano)?e.received_nano:null};});
  tx(()=>{for(const e of checked){const old=one('SELECT payload FROM exchange_notes WHERE wallet=? AND id=?',wallet,e.message_id);if(old){const p=JSON.parse(old.payload);if(JSON.stringify(p.quote)!==JSON.stringify(e.quote)||p.created_at!==e.created_at)fail('ARCHIVE_FACT_CONFLICT',409);if(p.outcome!=='pending'&&e.outcome==='pending')continue;}run('INSERT INTO exchange_notes VALUES(?,?,?,?) ON CONFLICT(wallet,id) DO UPDATE SET payload=excluded.payload',wallet,e.message_id,e.created_at,JSON.stringify(e));}});return{ok:true};
 }));
 function exchangeHistory(wallet,before,count){
  const category='exchange',key=pageKey(before,wallet,category),args=[wallet,wallet];let where='';if(key){where=' WHERE (created<? OR (created=? AND id<?))';args.push(key.created,key.created,key.id);}
  const rows=all(`SELECT * FROM (SELECT f.id,f.created,f.kind,f.transaction_id,f.payload,f.metadata,'chain' AS source FROM facts f WHERE f.category='exchange' AND EXISTS(SELECT 1 FROM participants p WHERE p.fact=f.id AND p.wallet=?) UNION ALL SELECT id,created,'DeviceExchange',NULL,payload,NULL,'device' FROM exchange_notes WHERE wallet=?)`+where+' ORDER BY created DESC,id DESC LIMIT ?',...args,count+1),more=rows.length>count;rows.length=Math.min(rows.length,count);const last=rows.at(-1);
  const records=rows.map(r=>{const metadata=r.metadata?JSON.parse(r.metadata):{};if(metadata.input_message_id){const p=one("SELECT metadata FROM facts WHERE category='transfer' AND kind='OutgoingPayment' AND json_extract(payload,'$.message_id')=? LIMIT 1",metadata.input_message_id);if(p?.metadata)metadata.operation_id=JSON.parse(p.metadata).input_message_id;}return{...r,category,payload:JSON.parse(r.payload),metadata};});
  return{version:1,wallet,records,before:more?encode({wallet,category,created:last.created,id:last.id}):null,coverage:{complete:false}};
 }
 const platform=new Set([dapp+'::'+dapp,...['8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94','f244cc5952a19d4788ff03c74f2903bdbda4d02e15d66cdddedcb3971baf5782','fccfdb16671d207c2232e874c7e08d62d3feb78534ef5a019140d163d41b7b8e'].map(a=>dapp+'::'+a)]);
 router.post('/admin-challenge',route(req=>{
  const wallet=auth(req),account=canonicalAccount(req.body?.account),publicKey=one("SELECT value FROM archive_settings WHERE key='admin-public-key'")?.value;
  if(!publicKey||!/^[a-f0-9]{64}$/.test(publicKey))fail('ARCHIVE_ADMIN_UNAVAILABLE',503);
  const challengeId=crypto.randomBytes(32).toString('hex'),expiresAt=now()+120000;
  const message=ADMIN_DOMAIN+JSON.stringify({version:1,origin,dapp,wallet,account,publicKey,challengeId,expiresAt});
  run('DELETE FROM challenges WHERE expires<=?',now());if(one('SELECT COUNT(*) n FROM challenges').n>=1024)fail('ARCHIVE_BUSY',503);
  run('INSERT INTO challenges VALUES(?,?,?)',challengeId,message,expiresAt);return{message,challengeId,serverTime:now()};
 }));
 router.post('/account-history',route(req=>{
  const wallet=auth(req),account=canonicalAccount(req.body?.account),category='account:'+account,key=pageKey(req.body.before,wallet,category);
  if(account!==wallet&&!platform.has(account)){
   const challengeId=req.body?.adminChallengeId,c=typeof challengeId==='string'?one('SELECT * FROM challenges WHERE id=?',challengeId):null;
   if(!c||c.expires<=now()||!c.message.startsWith(ADMIN_DOMAIN))fail('ARCHIVE_ADMIN_REQUIRED',403);
   const p=JSON.parse(c.message.slice(ADMIN_DOMAIN.length)),owner=one("SELECT value FROM archive_settings WHERE key='admin-public-key'")?.value;
   if(p.wallet!==wallet||p.account!==account||p.publicKey!==owner)fail('ARCHIVE_ADMIN_REQUIRED',403);
   try{proof(owner,c.message,req.body.adminSignature);}catch{fail('ARCHIVE_ADMIN_REQUIRED',403);}
   run('DELETE FROM challenges WHERE id=?',challengeId);
  }
  if(!one('SELECT 1 FROM public_accounts WHERE account=? AND wallet=?',account,wallet)){
   if(one('SELECT COUNT(*) n FROM public_accounts WHERE wallet=?',wallet).n>=100)fail('ARCHIVE_ACCOUNT_LIMIT',429);
   run('INSERT INTO public_accounts VALUES(?,?,?)',account,wallet,now());
  }
  const args=[account];let clause='account=?';if(key){clause+=' AND (created<? OR (created=? AND id<?))';args.push(key.created,key.created,key.id);}
  const rows=all('SELECT id,account,created,boc FROM proofs WHERE '+clause+' ORDER BY created DESC,id DESC LIMIT 21',...args),more=rows.length>20;rows.length=Math.min(rows.length,20);const last=rows.at(-1);
  return{version:1,wallet,account,records:rows,before:more?encode({wallet,category,created:last.created,id:last.id}):null,coverage:{complete:false,stream:one('SELECT * FROM streams WHERE account=?',account)||null}};
 }));
 router.post('/notification-put',route(req=>{
  const wallet=auth(req),cards=req.body?.cards;if(!Array.isArray(cards)||cards.length>100)fail('ARCHIVE_NOTIFICATION');const checked=cards.map(card);
  tx(()=>{for(const c of checked)saveNotice(wallet,c.id,c.timestamp,'card',JSON.stringify(c));});return{ok:true};
 }));
 router.post('/notification-state',route(req=>{
  const wallet=auth(req),ids=req.body?.ids,action=req.body?.action;if(!Array.isArray(ids)||ids.length>500||!ids.every(noticeId)||!['read','delete'].includes(action))fail('ARCHIVE_NOTIFICATION');
  tx(()=>{for(const id of ids)run(`INSERT INTO notification_states VALUES(?,?,?,?) ON CONFLICT(wallet,id) DO UPDATE SET read=MAX(read,excluded.read),deleted=MAX(deleted,excluded.deleted)`,wallet,id,action==='read'?1:0,action==='delete'?1:0);});return{ok:true};
 }));
 router.post('/notification-history',route(req=>{
  const wallet=auth(req),category='notifications',key=pageKey(req.body?.before,wallet,category),args=[wallet];let clause='n.wallet=? AND COALESCE(s.deleted,0)=0';if(key){clause+=' AND (n.created<? OR (n.created=? AND n.id<?))';args.push(key.created,key.created,key.id);}
  const rows=all('SELECT n.*,COALESCE(s.read,0) AS read FROM notification_records n LEFT JOIN notification_states s ON s.wallet=n.wallet AND s.id=n.id WHERE '+clause+' ORDER BY n.created DESC,n.id DESC LIMIT 21',...args),more=rows.length>20;rows.length=Math.min(rows.length,20);const last=rows.at(-1);
  return{version:1,wallet,records:rows.map(r=>({...r,payload:JSON.parse(r.payload)})),before:more?encode({wallet,category,created:last.created,id:last.id}):null,coverage:{complete:false}};
 }));
 function mirrorMessenger(source){
  const rows=source.all('SELECT recipient,id,thread,message_id,kind,created_at FROM notifications ORDER BY rowid LIMIT 100001');
  if(rows.length>100000)fail('ARCHIVE_NOTIFICATION_LIMIT');
  tx(()=>{for(const r of rows){const payload={id:r.id,threadId:r.thread,recipientPubkeyHex:r.recipient,kind:r.kind,messageId:r.message_id,createdAt:r.created_at,preferenceKey:r.kind==='invite'?'groupInvites':r.kind==='group'?'groupMessages':'directMessages'};run('INSERT OR IGNORE INTO messenger_notices(actor,id,payload) VALUES(?,?,?)',r.recipient,r.id,JSON.stringify(payload));}});
 }
 function messengerHistory(actor,before=null){
  if(!/^[a-f0-9]{64}$/.test(actor)||before!==null&&(!Number.isSafeInteger(before)||before<=0))fail('ARCHIVE_QUERY');
  const rows=before===null?all('SELECT seq,payload FROM messenger_notices WHERE actor=? ORDER BY seq DESC LIMIT 101',actor):all('SELECT seq,payload FROM messenger_notices WHERE actor=? AND seq<? ORDER BY seq DESC LIMIT 101',actor,before);
  const more=rows.length>100;rows.length=Math.min(rows.length,100);const next=more?rows.at(-1).seq:null;
  return{events:rows.map(r=>JSON.parse(r.payload)),cursor:rows.at(-1)?.seq||0,before:next,hasMore:more,gap:false};
 }
 return{recordNotification:(wallet,value)=>{const checked=card(value);saveNotice(wallet,checked.id,checked.timestamp,'card',JSON.stringify(checked));},exchangeHistory,mirrorMessenger,messengerHistory,mirrorNotifications,publicAccounts:()=>all('SELECT DISTINCT account FROM public_accounts').map(r=>r.account)};
}
module.exports={installArchiveHistory};
