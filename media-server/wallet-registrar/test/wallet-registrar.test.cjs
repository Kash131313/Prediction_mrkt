'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const crypto=require('node:crypto');
const p=require('../protocol.cjs');
const {Journal}=require('../journal.cjs');
const {Registrar}=require('../service.cjs');
function key(){const pair=crypto.generateKeyPairSync('ed25519');return{privateKey:pair.privateKey,publicKey:pair.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex')};}
function fixture({enabled=true,limit=20}={}){
 const owner=key(),registrarKey=key(),dir=fs.mkdtempSync(path.join(os.tmpdir(),'astra-registrar-'));fs.chmodSync(dir,0o700);
 const c=p.config({origin:'https://registrar.example.test',market:'0:'+'a'.repeat(64),dapp:'a'.repeat(64),marketCodeHash:'b'.repeat(64),walletCodeHash:'c'.repeat(64),registrarPublicKey:registrarKey.publicKey,dailyLimit:limit,challengeSeconds:120,maxRecords:100});
 let now=1800000000000,state='absent',nameRegistered=null,sends=0,prepares=0,inspects=0;
 const who={publicKey:owner.publicKey,walletName:'Alice_1'},address='0:'+p.digest('fixture'+JSON.stringify(who));
 const adapter={derive:async()=>({address,codeHash:c.walletCodeHash}),inspect:async()=>{inspects++;return{state,nameRegistered:nameRegistered??state==='active',address,publicKey:who.publicKey,walletName:who.walletName,market:c.market,dapp:c.dapp,codeHash:c.walletCodeHash,constructorDone:true,snapshotHash:'d'.repeat(64)};},prepare:async()=>{prepares++;return{messageId:'e'.repeat(64),body:Buffer.alloc(40,7).toString('base64'),expiresAt:Math.floor(now/1000)+40,market:c.market,dapp:c.dapp,address,...who,registrarPublicKey:c.registrarPublicKey};},send:async m=>{sends++;const r=j.list(['sending'])[0];assert.ok(r,'sending committed before I/O');assert.deepEqual(JSON.parse(r.message),m);}};
 adapter.receipt=async m=>state==='active'?{version:1,kind:'created',messageId:m.messageId,sourceTransactionId:'1'.repeat(64),deploymentMessageId:'2'.repeat(64),walletTransactionId:'3'.repeat(64),initialBalanceNano:'10000000',evidence:{sourceTransactionBoc:m.body,deploymentMessageBoc:m.body,walletTransactionBoc:m.body}}:null;
 let j=new Journal(dir,c,{initialize:true}),service=new Registrar({journal:j,adapter,config:c,enabled,clock:()=>now});
 const challenge=(action='register',requestId=null,ip='127.0.0.1')=>service.challenge({...who,action,requestId},ip);
 const signed=ch=>({challengeId:ch.challengeId,signature:crypto.sign(null,Buffer.from(ch.message),owner.privateKey).toString('hex')});
 const submit=async()=>service.register(signed(await challenge()));
 return{owner,c,who,address,adapter,dir,challenge,signed,submit,get j(){return j;},get service(){return service;},get sends(){return sends;},get prepares(){return prepares;},get inspects(){return inspects;},setState:s=>state=s,setNameRegistered:v=>nameRegistered=v,advance:n=>now+=n,get now(){return now;},restart(){j.close();j=new Journal(dir,c);service=new Registrar({journal:j,adapter,config:c,enabled,clock:()=>now});},close(){j.close();fs.rmSync(dir,{recursive:true,force:true});}};
}
test('owner proof binds domain, chain, code, exact name, expiry and request intent',async()=>{
 const f=fixture();try{
  const ch=await f.challenge();assert.ok(ch.message.startsWith(p.DOMAIN));
  for(const altered of [ch.message.replace('Alice_1','alice_1'),ch.message.replace(f.c.origin,'https://evil.test'),ch.message.replace(f.c.marketCodeHash,'f'.repeat(64)),ch.message.replace('register','status')])assert.throws(()=>f.service.register({challengeId:ch.challengeId,signature:crypto.sign(null,Buffer.from(altered),f.owner.privateKey).toString('hex')}),/INVALID_PROOF/);
  const foreign=key();assert.throws(()=>f.service.register({challengeId:ch.challengeId,signature:crypto.sign(null,Buffer.from(ch.message),foreign.privateKey).toString('hex')}),/INVALID_PROOF/);
  const result=f.service.register(f.signed(ch));assert.equal(result.status,'queued');assert.equal(f.sends,0);
  assert.equal(f.service.register(f.signed(ch)).requestId,result.requestId);assert.equal(f.j.list(['queued']).length,1);
  assert.equal(f.j.db.prepare("SELECT count(*) n FROM events WHERE phase='queued'").get().n,1);
 }finally{f.close();}
});
test('expired and malformed proofs never create requests; secret/extra fields rejected',async()=>{
 const f=fixture();try{
  const ch=await f.challenge();f.advance(120001);assert.throws(()=>f.service.register(f.signed(ch)),/PROOF_EXPIRED/);assert.equal(f.j.list(['queued']).length,0);
  for(const signature of ['',null,'a'.repeat(127),'z'.repeat(128)]){const c=await f.challenge();assert.throws(()=>f.service.register({challengeId:c.challengeId,signature}),/INVALID_PROOF/);}
  assert.throws(()=>f.service.register({...f.signed(ch),seed:'do not accept'}),/INVALID_REQUEST/);
  await assert.rejects(f.service.challenge({...f.who,action:'register',requestId:null,password:'do not accept'},'ip'),/INVALID_REQUEST/);
 }finally{f.close();}
});
test('active requires initialized owned account, never send acceptance or registry presence',async()=>{
 const f=fixture();try{
  const result=await f.submit();await f.service.tick();assert.equal(f.sends,1);assert.equal(f.j.get(result.requestId).phase,'uncertain');
  for(let i=0;i<8;i++)await f.service.tick();assert.equal(f.sends,1);assert.equal(f.prepares,1);
  f.restart();await f.service.tick();assert.equal(f.sends,1);assert.equal(f.j.get(result.requestId).phase,'uncertain');
  f.setState('active');await f.service.tick();assert.equal(f.j.get(result.requestId).phase,'active');assert.equal(f.sends,1);
  const status=await f.challenge('status',result.requestId);assert.equal(f.service.register(f.signed(status)).status,'active');
 }finally{f.close();}
});
test('already active and owned wallet needs no registrar funding',async()=>{const f=fixture();try{f.setState('active');const r=await f.submit();await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'active');assert.equal(f.prepares,0);assert.equal(f.sends,0);}finally{f.close();}});
test('lost send reply and disconnected verifier cannot trigger another signed message',async()=>{
 const f=fixture();try{f.adapter.send=async()=>{throw Error('lost reply');};const r=await f.submit();await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'uncertain');f.adapter.inspect=async()=>{throw Error('offline');};f.restart();await f.service.tick();assert.equal(f.prepares,1);assert.equal(f.j.get(r.requestId).phase,'uncertain');}finally{f.close();}
});
test('wrong owner, market, name, code, dapp or unfinished constructor never complete activation',async()=>{
 for(const [field,value]of [['publicKey','f'.repeat(64)],['walletName','alice_1'],['market','0:'+'f'.repeat(64)],['dapp','f'.repeat(64)],['codeHash','f'.repeat(64)],['constructorDone',false],['snapshotHash',null]]){
  const f=fixture();try{const inspect=f.adapter.inspect;f.adapter.inspect=async()=>({...await inspect(),state:'active',[field]:value});const r=await f.submit();await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'blocked',field);assert.equal(f.sends,0);}finally{f.close();}
 }
});
test('frozen and uninitialized wallets are not automatically funded again',async()=>{
 for(const state of ['frozen','uninitialized']){const f=fixture();try{f.setState(state);const r=await f.submit();await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'blocked');assert.equal(f.sends,0);}finally{f.close();}}
});
test('process interruption in each persisted stage is recovered without re-send',async()=>{
 for(const phase of ['checking','prepared','sending']){
  const f=fixture();try{const r=await f.submit();f.j.transition(r.requestId,['queued'],'checking',f.now);
   if(phase!=='checking')f.j.transition(r.requestId,['checking'],'prepared',f.now,{message:await f.adapter.prepare()});
   if(phase==='sending')f.j.transition(r.requestId,['prepared'],'sending',f.now);
   f.restart();assert.equal(f.j.get(r.requestId).phase,'uncertain');await f.service.tick();assert.equal(f.sends,0);assert.equal(f.j.get(r.requestId).phase,'uncertain');
   f.setState('active');await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'active');
  }finally{f.close();}
 }
});
test('journal failure before prepared or sending commit prevents network submission',async()=>{
 for(const stage of ['prepared','sending']){
  const f=fixture();try{const r=await f.submit(),original=f.j.transition.bind(f.j);
   f.j.transition=(id,from,phase,at,details)=>{if(phase===stage)throw Object.assign(Error('no space'),{code:'ENOSPC'});return original(id,from,phase,at,details);};
   await f.service.tick();assert.equal(f.sends,0);assert.notEqual(f.j.get(r.requestId).phase,'active');
  }finally{f.close();}
 }
});
test('malformed or substituted signed intent is blocked before durable send',async()=>{
 for(const [field,value]of [['publicKey','f'.repeat(64)],['walletName','Bob_1'],['address','0:'+'f'.repeat(64)],['market','0:'+'f'.repeat(64)],['dapp','f'.repeat(64)],['registrarPublicKey','f'.repeat(64)],['expiresAt',1],['body','invalid!'],['messageId','bad']]){
  const f=fixture();try{const prepare=f.adapter.prepare;f.adapter.prepare=async()=>({...await prepare(),[field]:value});const r=await f.submit();await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'blocked',field);assert.equal(f.sends,0);}finally{f.close();}
 }
});
test('simultaneous proofs and tick calls create and send only once',async()=>{
 const f=fixture();try{const ch=await f.challenge();const results=await Promise.all(Array.from({length:10},()=>f.service.register(f.signed(ch))));assert.equal(new Set(results.map(r=>r.requestId)).size,1);await Promise.all(Array.from({length:10},()=>f.service.tick()));assert.equal(f.sends,1);assert.equal(f.prepares,1);}finally{f.close();}
});
test('rate limits, daily quota, clock rollback and journal capacity fail closed',async()=>{
 const f=fixture({limit:1});try{
  await f.submit();for(let i=0;i<19;i++)await f.challenge();await assert.rejects(f.challenge(),/RATE_LIMIT/);
  f.advance(3600001);const different={...f.who,walletName:'Alice_2'},ch=await f.service.challenge({...different,action:'register',requestId:null},'new-ip');const signed={challengeId:ch.challengeId,signature:crypto.sign(null,Buffer.from(ch.message),f.owner.privateKey).toString('hex')};assert.throws(()=>f.service.register(signed),/DAILY_LIMIT/);
  f.advance(-1);await assert.rejects(f.challenge(),/CLOCK_ROLLBACK/);
 }finally{f.close();}
});
test('status is owner-bound and lost canonical ID can only recover the existing intent',async()=>{
 const f=fixture();try{const r=await f.submit();await assert.rejects(f.service.challenge({...f.who,publicKey:key().publicKey,action:'status',requestId:r.requestId},'other-ip'),/REQUEST_NOT_FOUND/);const ch=await f.challenge('status','f'.repeat(64));assert.equal(f.service.register(f.signed(ch)).requestId,r.requestId);assert.equal(f.j.list(['queued']).length,1);assert.equal(f.sends,0);}finally{f.close();}
});

test('status proof for an absent intent never creates one, even after a server lost its journal',async()=>{
 const f=fixture();try{const ch=await f.challenge('status','f'.repeat(64));assert.throws(()=>f.service.register(f.signed(ch)),/REQUEST_NOT_FOUND/);assert.equal(f.j.list(['queued']).length,0);await f.service.tick();assert.equal(f.sends,0);}finally{f.close();}
});
test('service disabled by default; configuration drift, concurrent process and corrupt files fail closed',async()=>{
 const f=fixture({enabled:false});try{await assert.rejects(f.challenge(),/REGISTRATION_DISABLED/);await f.service.tick();assert.equal(f.sends,0);assert.throws(()=>new Journal(f.dir,f.c),/EEXIST/);f.j.close();assert.throws(()=>new Journal(f.dir,{...f.c,origin:'https://different.test'}),/JOURNAL_CONFIG_CHANGED/);}finally{fs.rmSync(f.dir,{recursive:true,force:true});}
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'astra-corrupt-'));fs.chmodSync(dir,0o700);fs.writeFileSync(path.join(dir,'requests.sqlite'),'broken',{mode:0o600});
 const good=fixture();try{assert.throws(()=>new Journal(dir,good.c));assert.equal(fs.readFileSync(path.join(dir,'requests.sqlite'),'utf8'),'broken');}finally{good.close();fs.rmSync(dir,{recursive:true,force:true});}
});

test('weak Ed25519 points cannot forge ownership even when Node/OpenSSL accepts them',()=>{
 const identity='01'+'00'.repeat(31),signature='01'+'00'.repeat(63),message='arbitrary ownership';
 const rawKey=crypto.createPublicKey({key:Buffer.from('302a300506032b6570032100'+identity,'hex'),format:'der',type:'spki'});
 assert.equal(crypto.verify(null,Buffer.from(message),rawKey,Buffer.from(signature,'hex')),true,'reproduces the backend weakness');
 for(const point of ['00'.repeat(32),identity,'26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05','c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a','ec'+'ff'.repeat(30)+'7f','ed'+'ff'.repeat(30)+'7f','ee'+'ff'.repeat(30)+'7f']){
  for(const signBit of [0,128]){const bytes=Buffer.from(point,'hex');bytes[31]|=signBit;assert.throws(()=>p.proof(bytes.toString('hex'),message,signature),/INVALID_PROOF/);}
 }
 const good=key();assert.throws(()=>p.proof(good.publicKey,message,signature),/INVALID_PROOF/);
});

test('network failures before signing stop after five checks without exhausting the journal',async()=>{
 const f=fixture();try{const r=await f.submit();f.adapter.inspect=async()=>{throw Error('offline');};for(let i=0;i<10;i++)await f.service.tick();assert.equal(f.j.get(r.requestId).phase,'failed');assert.equal(f.j.get(r.requestId).error,'VERIFICATION_UNAVAILABLE');assert.equal(f.j.db.prepare("SELECT count(*) n FROM events WHERE phase='checking'").get().n,5);assert.equal(f.prepares,0);assert.equal(f.sends,0);}finally{f.close();}
});
test('journal capacity and damaged known schema are never silently reset',async()=>{
 const f=fixture();try{
  const original=f.j.config;f.j.config={...original,maxRecords:0};await assert.rejects(f.challenge(),/JOURNAL_FULL/);f.j.config=original;
  const r=await f.submit();f.j.db.exec('DROP TABLE challenges');f.j.close();assert.throws(()=>new Journal(f.dir,f.c),/CORRUPT_JOURNAL/);
  const {DatabaseSync}=require('node:sqlite'),d=new DatabaseSync(path.join(f.dir,'requests.sqlite'));assert.equal(d.prepare('SELECT id FROM requests').get().id,r.requestId);d.close();
 }finally{fs.rmSync(f.dir,{recursive:true,force:true});}
});

test('actual SQLite FULL during signed-message persistence never sends and preserves the prior intent',async()=>{
 const f=fixture();try{
  const r=await f.submit(),prepare=f.adapter.prepare;
  f.adapter.prepare=async()=>{
   const m=await prepare();const count=f.j.db.prepare('PRAGMA page_count').get().page_count;
   f.j.db.exec('PRAGMA max_page_count='+count);
   return {...m,body:Buffer.alloc(120000,7).toString('base64')};
  };
  try{await f.service.tick();}catch(e){assert.match(String(e),/full|space/i);}
  assert.equal(f.sends,0);const saved=f.j.get(r.requestId);assert.equal(saved.message,null);assert.notEqual(saved.phase,'active');
  f.j.db.exec('PRAGMA max_page_count=1073741823');f.restart();assert.equal(f.j.get(r.requestId).intent,saved.intent);assert.equal(f.sends,0);
 }finally{f.close();}
});

function downgradeToV1(f){
 f.j.close();const {DatabaseSync}=require('node:sqlite'),d=new DatabaseSync(path.join(f.dir,'requests.sqlite'));
 d.exec('ALTER TABLE requests DROP COLUMN receipt; PRAGMA user_version=1;');d.close();
}
test('v1 journal migration preserves identities, signed messages, challenges and audit history',async()=>{
 const f=fixture();try{
  const r=await f.submit();await f.service.tick();f.setState('active');await f.service.tick();
  const prior=f.j.get(r.requestId),events=f.j.db.prepare('SELECT * FROM events ORDER BY seq').all(),challenges=f.j.db.prepare('SELECT * FROM challenges ORDER BY id').all();
  downgradeToV1(f);const migrated=new Journal(f.dir,f.c);try{
   assert.equal(migrated.db.prepare('PRAGMA user_version').get().user_version,2);
   const saved=migrated.get(r.requestId);assert.equal(saved.message,prior.message);assert.equal(saved.intent,prior.intent);assert.equal(saved.who,prior.who);assert.equal(saved.receipt,null);
   assert.deepEqual(migrated.db.prepare('SELECT * FROM events ORDER BY seq').all(),events);assert.deepEqual(migrated.db.prepare('SELECT * FROM challenges ORDER BY id').all(),challenges);
   const service=new Registrar({journal:migrated,adapter:f.adapter,config:f.c,enabled:true,clock:()=>f.now});
   assert.equal(migrated.get(r.requestId).phase,'uncertain');assert.equal(migrated.get(r.requestId).error,'RECEIPT_REQUIRED');
   // Кошелёк в сети есть и принадлежит владельцу — заявка подтверждается без новой отправки.
   await service.tick();assert.equal(migrated.get(r.requestId).phase,'active');assert.equal(f.sends,1);
  }finally{migrated.close();}
 }finally{f.close();}
});
test('interrupted v1 migration rolls back schema and never removes a request',async()=>{
 const f=fixture();const {DatabaseSync}=require('node:sqlite');const original=DatabaseSync.prototype.exec;let failed;
 try{
  const r=await f.submit();await f.service.tick();const saved=f.j.get(r.requestId);downgradeToV1(f);
  DatabaseSync.prototype.exec=function(sql){if(sql.includes('ALTER TABLE requests ADD COLUMN receipt')){original.call(this,'ALTER TABLE requests ADD COLUMN receipt TEXT;');failed=true;throw Object.assign(Error('injected full disk before version publication'),{code:'ENOSPC'});}return original.call(this,sql);};
  assert.throws(()=>new Journal(f.dir,f.c),/full disk/);DatabaseSync.prototype.exec=original;assert.equal(failed,true);
  const d=new DatabaseSync(path.join(f.dir,'requests.sqlite'));try{assert.equal(d.prepare('PRAGMA user_version').get().user_version,1);assert.equal(d.prepare('PRAGMA table_info(requests)').all().some(c=>c.name==='receipt'),false);assert.equal(d.prepare('SELECT message FROM requests WHERE id=?').get(r.requestId).message,saved.message);}finally{d.close();}
  const again=new Journal(f.dir,f.c);again.close();assert.equal(f.sends,1);
 }finally{DatabaseSync.prototype.exec=original;f.close();}
});
test('config drift and future journal versions are refused without migration or reset',async()=>{
 const f=fixture();const {DatabaseSync}=require('node:sqlite');try{
  const r=await f.submit();downgradeToV1(f);assert.throws(()=>new Journal(f.dir,{...f.c,origin:'https://different.test'}),/JOURNAL_CONFIG_CHANGED/);
  let d=new DatabaseSync(path.join(f.dir,'requests.sqlite'));assert.equal(d.prepare('PRAGMA user_version').get().user_version,1);d.exec('PRAGMA user_version=3;');d.close();
  assert.throws(()=>new Journal(f.dir,f.c),/FUTURE_JOURNAL/);d=new DatabaseSync(path.join(f.dir,'requests.sqlite'));assert.equal(d.prepare('SELECT id FROM requests').get().id,r.requestId);assert.equal(d.prepare('PRAGMA user_version').get().user_version,3);d.close();
 }finally{f.close();}
});
test('recovery covers more than 200 requests and pending requests cannot starve the queue',async()=>{
 const f=fixture();try{
  f.j.config={...f.c,maxRecords:1000};
  const sql=f.j.db.prepare("INSERT INTO requests VALUES (?,?,?,?,?,'sending',?,?,NULL,NULL,NULL)");
  for(let i=0;i<405;i++){const n=String(i).padStart(5,'0'),who={...f.who,walletName:'Alice_'+n};sql.run(p.digest(n),p.digest('intent'+n),JSON.stringify(who),f.address,who.walletName,f.now+i,f.now+i);}
  f.advance(500);f.j.recover(f.now);assert.equal(f.j.db.prepare("SELECT count(*) n FROM requests WHERE phase='sending'").get().n,0);assert.equal(f.j.db.prepare("SELECT count(*) n FROM requests WHERE phase='uncertain'").get().n,405);
  const visited=new Set();f.adapter.inspect=async who=>{visited.add(who.walletName);throw Error('offline');};
  await f.service.tick();assert.equal(visited.size,200);await f.service.tick();assert.equal(visited.size,400);await f.service.tick();assert.equal(visited.size,405);assert.equal(f.sends,0);
 }finally{f.close();}
});

test('stopping registrar during inspection or preparation cannot send or start the next queued request',async()=>{
 for(const phase of ['inspect','prepare']){const f=fixture();try{await f.submit();f.advance(1);f.service.register(f.signed(await f.service.challenge({...f.who,walletName:'Alice_2',action:'register',requestId:null},'second-ip')));let release,entered;const pause=new Promise(r=>release=r),started=new Promise(r=>entered=r);const original=f.adapter[phase];f.adapter[phase]=async(...args)=>{entered();await pause;return original(...args);};const tick=f.service.tick();await started;f.service.enabled=false;release();await tick;assert.equal(f.sends,0);assert.equal(f.j.list(['queued']).length,1);const retained=f.j.list([phase==='inspect'?'checking':'prepared']);assert.equal(retained.length,1);if(phase==='prepare')assert.ok(retained[0].message);f.restart();assert.equal(f.j.list(['uncertain']).length,1);assert.equal(f.sends,0);}finally{f.close();}}
});

// Completed history is evidence, never a lifetime admission quota.
test('unlimited registration retains large completed history and bounds only pending work',async()=>{
 const f=fixture({limit:0});try{
  const insert=f.j.db.prepare("INSERT INTO requests VALUES (?,?,?,?,?,'failed',?,?,NULL,'fixture',NULL)");
  for(let i=0;i<1300;i++){
   const who={...f.who,walletName:'Past_'+i},id=p.digest('history'+i);
   insert.run(id,p.intent(f.c,who,f.address),JSON.stringify(who),f.address,who.walletName,f.now,f.now);
   f.j.event(id,'failed',f.now);
  }
  for(let i=0;i<25;i++){
   const who={...f.who,walletName:'New_'+i};
   const ch=await f.service.challenge({...who,action:'register',requestId:null},'ip'+i);
   f.service.register(f.signed(ch));
  }
  assert.equal(f.j.pendingCount(),25);
  const r=f.j.list(['queued'])[0];f.j.transition(r.id,['queued'],'failed',f.now,{error:'fixture'});
  assert.equal(f.j.pendingCount(),24);
  require('../maintenance.cjs').validateRows(f.j);
  f.restart();assert.equal(f.j.pendingCount(),24);
  const ch=await f.service.challenge({...f.who,walletName:'Full_Queue',action:'register',requestId:null},'final-ip');
  f.j.config={...f.c,maxRecords:24};
  assert.throws(()=>f.service.register(f.signed(ch)),/JOURNAL_FULL/);
  assert.equal(f.j.db.prepare('SELECT count(*) n FROM requests').get().n,1325);
 }finally{f.close();}
});

// ── Итог активации «создан / не создался» (20.11.2026) ──────────────────────────
const GRACE=15000,SETTLE=60000,TTL=40000;
const phase=(f,r)=>f.j.get(r.requestId).phase,error=(f,r)=>f.j.get(r.requestId).error;
const counting=f=>{const send=f.adapter.send;let n=0;f.adapter.send=async m=>{n++;return send?send(m):{accepted:true};};return()=>n;};
test('created wallet is reported at once, long before the message expires',async()=>{
 const f=fixture();try{const sent=counting(f);const r=await f.submit();await f.service.tick();assert.equal(phase(f,r),'uncertain');
  f.advance(10000);f.setState('active');await f.service.tick();assert.equal(phase(f,r),'active');assert.equal(sent(),1);
  const status=await f.challenge('status',r.requestId);assert.deepEqual(f.service.register(f.signed(status)),{requestId:r.requestId,status:'active',address:f.address,error:null});
 }finally{f.close();}
});
test('nothing in the network after expiry: «not created» within a minute, never earlier than expiry plus grace',async()=>{
 const f=fixture();try{const sent=counting(f);const r=await f.submit();await f.service.tick();
  f.advance(TTL+GRACE-1000);await f.service.tick();assert.equal(phase(f,r),'uncertain','До срока и запаса итог не объявляется');
  f.advance(1000);await f.service.tick();assert.equal(phase(f,r),'failed');assert.equal(error(f,r),'NOT_CREATED');assert.ok(TTL+GRACE<60000);
  for(let i=0;i<5;i++)await f.service.tick();assert.equal(sent(),1,'Сам сервер ничего не повторяет');
 }finally{f.close();}
});
test('«try again» after «not created» reuses the request, sends a fresh message once, and can then succeed',async()=>{
 const f=fixture();try{const sent=counting(f);const r=await f.submit();await f.service.tick();f.advance(TTL+GRACE);await f.service.tick();assert.equal(error(f,r),'NOT_CREATED');
  const again=await f.submit();assert.equal(again.requestId,r.requestId);assert.equal(again.status,'queued');assert.equal(f.j.get(r.requestId).message,null);
  await f.service.tick();assert.equal(sent(),2);assert.equal(f.prepares,2);assert.equal(phase(f,r),'uncertain');
  f.setState('active');await f.service.tick();assert.equal(phase(f,r),'active');
  assert.equal(f.j.db.prepare("SELECT count(*) n FROM events WHERE id=? AND error='RETRY'").get(r.requestId).n,1);
 }finally{f.close();}
});
test('a repeated proof while a request is still in progress or done never starts another attempt',async()=>{
 const f=fixture();try{const sent=counting(f);const r=await f.submit();await f.service.tick();
  assert.equal((await f.submit()).status,'uncertain');await f.service.tick();assert.equal(sent(),1);
  f.setState('active');await f.service.tick();assert.equal((await f.submit()).status,'active');await f.service.tick();assert.equal(sent(),1);
 }finally{f.close();}
});
test('name recorded without a wallet waits for the network to settle, then fails without a retry button',async()=>{
 const f=fixture();try{const sent=counting(f);const r=await f.submit();await f.service.tick();f.setNameRegistered(true);
  f.advance(TTL+GRACE);await f.service.tick();assert.equal(phase(f,r),'uncertain');
  f.advance(SETTLE);await f.service.tick();assert.equal(phase(f,r),'failed');assert.equal(error(f,r),'NAME_WITHOUT_WALLET');
  assert.equal((await f.submit()).status,'failed','Повтор не запускается: имя занято');await f.service.tick();assert.equal(sent(),1);
 }finally{f.close();}
});
test('a name taken by another wallet (any letter case) ends as failed after expiry',async()=>{
 const f=fixture();try{const r=await f.submit();await f.service.tick();
  f.adapter.inspect=async()=>{throw Object.assign(Error('NAME_CONFLICT'),{code:'NAME_CONFLICT'});};
  await f.service.tick();assert.equal(phase(f,r),'uncertain');f.advance(TTL+GRACE);await f.service.tick();assert.equal(phase(f,r),'failed');assert.equal(error(f,r),'NAME_CONFLICT');
 }finally{f.close();}
});
test('a send failure is noted in the journal only; the user status stays clean',async()=>{
 const f=fixture();try{f.adapter.send=async()=>{throw Object.assign(Error('HTTP 400: bad <script> message'),{code:'HTTP 400: bad <script> message'});};
  const r=await f.submit();await f.service.tick();assert.equal(phase(f,r),'uncertain');assert.equal(error(f,r),null);
  const note=f.j.db.prepare("SELECT error FROM events WHERE id=? AND phase='uncertain'").get(r.requestId).error;
  assert.match(note,/^SEND_FAILED: HTTP 400: bad script message$/);
 }finally{f.close();}
});
test('a previous attempt still settling: no new message until the name clears, then «not created» if it never does',async()=>{
 const f=fixture();try{const sent=counting(f);f.setNameRegistered(true);const r=await f.submit();
  for(let i=0;i<10;i++)await f.service.tick();assert.equal(sent(),0);assert.equal(f.prepares,0);
  assert.equal(phase(f,r),'failed');assert.equal(error(f,r),'VERIFICATION_UNAVAILABLE');
  f.setNameRegistered(false);const again=await f.submit();assert.equal(again.status,'queued');await f.service.tick();assert.equal(sent(),1);
 }finally{f.close();}
});
test('an old stuck request with a long-expired message is settled on the next pass',async()=>{
 const f=fixture();try{const r=await f.submit();
  const old={messageId:'9'.repeat(64),body:Buffer.alloc(40,7).toString('base64'),expiresAt:Math.floor(f.now/1000)-3600,market:f.c.market,dapp:f.c.dapp,address:f.address,...f.who,registrarPublicKey:f.c.registrarPublicKey};
  f.j.transition(r.requestId,['queued'],'uncertain',f.now,{message:old});await f.service.tick();assert.equal(phase(f,r),'failed');assert.equal(error(f,r),'NOT_CREATED');
 }finally{f.close();}
});
test('prepared message must expire within a minute',async()=>{
 const f=fixture();try{const prepare=f.adapter.prepare;f.adapter.prepare=async(...a)=>({...await prepare(...a),expiresAt:Math.floor(f.now/1000)+61});
  const r=await f.submit();await f.service.tick();assert.equal(phase(f,r),'blocked');assert.equal(error(f,r),'INVALID_PREPARED_MESSAGE');
 }finally{f.close();}
});
