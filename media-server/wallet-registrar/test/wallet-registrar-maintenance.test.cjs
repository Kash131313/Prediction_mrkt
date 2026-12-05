'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto');
const p=require('../protocol.cjs');
const {Journal}=require('../journal.cjs');
const {Registrar}=require('../service.cjs');
const m=require('../maintenance.cjs');
function fixture(){
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'astra-registrar-recovery-')),directory=path.join(root,'data'),now=1800000000000;
 const owner=crypto.generateKeyPairSync('ed25519'),who={publicKey:owner.publicKey.export({format:'der',type:'spki'}).subarray(-32).toString('hex'),walletName:'OfflineAudit'},address='0:'+'a'.repeat(64);
 const c=p.config({origin:'https://registrar.example.test',market:'0:'+'b'.repeat(64),dapp:'b'.repeat(64),marketCodeHash:'c'.repeat(64),walletCodeHash:'d'.repeat(64),registrarPublicKey:'e'.repeat(64),dailyLimit:20,challengeSeconds:120,maxRecords:100});
 let state='absent',sends=0;
 const a={derive:async()=>({address,codeHash:c.walletCodeHash}),inspect:async()=>({state,address,publicKey:who.publicKey,walletName:who.walletName,market:c.market,dapp:c.dapp,codeHash:c.walletCodeHash,constructorDone:state==='active',snapshotHash:'f'.repeat(64)}),receipt:async()=>null,prepare:async()=>{sends++;throw Error('must never prepare');},send:async()=>{sends++;throw Error('must never send');}};
 m.initialize(directory,c,true);const j=new Journal(directory,c),service=new Registrar({journal:j,adapter:a,config:c,enabled:true,clock:()=>now});
 const sign=ch=>({challengeId:ch.challengeId,signature:crypto.sign(null,Buffer.from(ch.message),owner.privateKey).toString('hex')});
 const submit=async()=>service.register(sign(await service.challenge({...who,action:'register',requestId:null},'fixture')));
 return{root,directory,now,who,address,c,j,a,service,sign,submit,get sends(){return sends;},state:v=>state=v,close(){j.close();fs.rmSync(root,{recursive:true,force:true});}};
}
test('normal startup cannot initialize a missing journal and explicit fresh install refuses existing data',()=>{
 const f=fixture();try{
  const empty=path.join(f.root,'empty');assert.throws(()=>new Journal(empty,f.c),/JOURNAL_MISSING/);assert.equal(fs.existsSync(path.join(empty,'requests.sqlite')),false);
  assert.throws(()=>m.initialize(empty,f.c,false),/FRESH_INSTALL_CONFIRMATION_REQUIRED/);m.initialize(empty,f.c,true);
  assert.throws(()=>m.initialize(empty,f.c,true),/INITIALIZATION_NOT_EMPTY/);
  f.j.close();fs.renameSync(path.join(f.directory,'requests.sqlite'),path.join(f.directory,'preserved.sqlite'));assert.throws(()=>new Journal(f.directory,f.c),/JOURNAL_MISSING/);assert.equal(fs.existsSync(path.join(f.directory,'requests.sqlite')),false);
 }finally{f.close();}
});
test('consistent backup restores history and forces queued work to read-only even from an older snapshot',async()=>{
 const f=fixture();let restored;try{
  const r=await f.submit(),backup=path.join(f.root,'backup'),target=path.join(f.root,'restored');const before=f.j.db.prepare('SELECT * FROM events').all();
  const manifest=await m.backupJournal(f.j,backup,()=>f.now);assert.equal(manifest.requests,1);assert.equal(fs.statSync(path.join(backup,'requests.sqlite')).mode&0o077,0);
  m.restoreBackup(backup,target,f.c,()=>f.now);restored=new Journal(target,f.c);assert.equal(restored.recoveryMode(),true);assert.equal(restored.get(r.requestId).phase,'uncertain');assert.deepEqual(restored.db.prepare('SELECT * FROM events WHERE seq<=?').all(before.length),before);
  const service=new Registrar({journal:restored,adapter:f.a,config:f.c,enabled:true,clock:()=>f.now});await service.tick();assert.equal(f.sends,0);
  await assert.rejects(service.challenge({...f.who,action:'register',requestId:null},'fixture'),/REGISTRATION_RECOVERY_REQUIRED/);
  const proof=await service.challenge({...f.who,action:'status',requestId:r.requestId},'fixture');assert.equal(service.register(f.sign(proof)).requestId,r.requestId);
  f.state('active');await service.tick();assert.equal(restored.get(r.requestId).phase,'active');assert.equal(f.sends,0);assert.equal(restored.recoveryMode(),true);
 }finally{restored?.close();f.close();}
});
test('backup tampering, wrong scope, invalid logical data and existing restore target never replace data',async()=>{
 const f=fixture();try{
  await f.submit();const dir=path.join(f.root,'backup');await m.backupJournal(f.j,dir,()=>f.now);const original=fs.readFileSync(path.join(dir,'requests.sqlite'));
  fs.appendFileSync(path.join(dir,'requests.sqlite'),'tampered');assert.throws(()=>m.restoreBackup(dir,path.join(f.root,'bad'),f.c,()=>f.now),/CORRUPT_BACKUP/);fs.writeFileSync(path.join(dir,'requests.sqlite'),original);
  assert.throws(()=>m.restoreBackup(dir,path.join(f.root,'wrong'),{...f.c,origin:'https://other.test'},()=>f.now),/CORRUPT_BACKUP/);
  assert.throws(()=>m.restoreBackup(dir,f.directory,f.c,()=>f.now),/RESTORE_TARGET_NOT_EMPTY/);assert.equal(f.j.list(['queued']).length,1);
  f.j.db.exec("UPDATE requests SET intent='invalid'");await assert.rejects(m.backupJournal(f.j,path.join(f.root,'invalid')),/CORRUPT_JOURNAL/);
 }finally{f.close();}
});
test('blocked pre-send request can become active only after owned initialized Account proof, without another send',async()=>{
 const f=fixture();try{
  const r=await f.submit();f.j.transition(r.requestId,['queued'],'blocked',f.now,{error:'VERIFICATION_UNAVAILABLE'});
  assert.equal((await m.recheck(f.j,f.a,r.requestId,()=>f.now)).status,'blocked');assert.equal(f.sends,0);
  f.state('active');const good=f.a.inspect;f.a.inspect=async()=>({...await good(),publicKey:'1'.repeat(64)});await assert.rejects(m.recheck(f.j,f.a,r.requestId,()=>f.now),/WALLET_ACTIVATION_IDENTITY/);assert.equal(f.j.get(r.requestId).phase,'blocked');
  f.a.inspect=good;assert.equal((await m.recheck(f.j,f.a,r.requestId,()=>f.now)).status,'active');assert.equal(f.sends,0);
 }finally{f.close();}
});
test('operator reconstruction uses only public identity and old request ID, never queues or accepts another name owner',async()=>{
 const f=fixture();try{
  const input={...f.who,requestId:'1'.repeat(64)};let r=await m.recoverRequest(f.j,f.a,input,()=>f.now);assert.equal(r.status,'uncertain');assert.equal(f.j.list(['queued']).length,0);assert.equal(f.sends,0);
  f.state('active');r=await m.recoverRequest(f.j,f.a,input,()=>f.now);assert.equal(r.status,'active');assert.equal(r.requestId,input.requestId);assert.equal(f.sends,0);
  await assert.rejects(m.recoverRequest(f.j,f.a,{...input,publicKey:'2'.repeat(64),requestId:'3'.repeat(64)},()=>f.now),/NAME_PENDING/);
  await assert.rejects(m.recoverRequest(f.j,f.a,{...input,password:'secret'},()=>f.now),/INVALID_REQUEST/);
  const ch=await f.service.challenge({...f.who,action:'status',requestId:input.requestId},'fixture');assert.equal(f.service.register(f.sign(ch)).status,'active');
 }finally{f.close();}
});
test('restore gate is atomic on SQLite write failure and a partial backup is never usable',async()=>{
 const f=fixture();try{
  const r=await f.submit();f.j.db.exec("CREATE TRIGGER fixture_failure BEFORE UPDATE ON requests BEGIN SELECT RAISE(ABORT,'fixture disk full'); END");
  assert.throws(()=>f.j.restoreGate(f.now),/fixture disk full/);assert.equal(f.j.recoveryMode(),false);assert.equal(f.j.get(r.requestId).phase,'queued');f.j.db.exec('DROP TRIGGER fixture_failure');
  const dir=path.join(f.root,'partial');fs.mkdirSync(dir,{mode:0o700});fs.writeFileSync(path.join(dir,'requests.sqlite'),'fixture',{mode:0o600});assert.throws(()=>m.restoreBackup(dir,path.join(f.root,'bad'),f.c,()=>f.now));
  assert.equal(fs.existsSync(path.join(f.root,'bad')),false);f.j.db.exec("INSERT INTO meta VALUES ('recovery-mode','0')");assert.throws(()=>m.validateRows(f.j),/CORRUPT_JOURNAL/);assert.throws(()=>f.j.recoveryMode(),/CORRUPT_JOURNAL/);
 }finally{f.close();}
});
test('operator recheck of a failed request: no wallet changes nothing, a live owned wallet becomes active without rewriting the message',async()=>{
 const f=fixture();try{
  const r=await f.submit(),message={messageId:'1'.repeat(64),body:Buffer.alloc(40,7).toString('base64'),expiresAt:1800000001,market:f.c.market,dapp:f.c.dapp,address:f.address,...f.who,registrarPublicKey:f.c.registrarPublicKey};
  f.j.transition(r.requestId,['queued'],'failed',f.now,{message,error:'NOT_CREATED'});
  const events=f.j.db.prepare('SELECT count(*) n FROM events').get().n;await m.recheck(f.j,f.a,r.requestId,()=>f.now);assert.equal(f.j.db.prepare('SELECT count(*) n FROM events').get().n,events);
  f.state('active');assert.equal((await m.recheck(f.j,f.a,r.requestId,()=>f.now)).status,'active');assert.deepEqual(JSON.parse(f.j.get(r.requestId).message),message);
 }finally{f.close();}
});

test('key and quota rebind preserves IDs and signed messages, rejects chain changes and rolls back on failure',async()=>{
 const f=fixture();let reopened;try{
  const r=await f.submit(),next={...f.c,registrarPublicKey:'1'.repeat(64),dailyLimit:12};
  const message={messageId:'2'.repeat(64),body:Buffer.alloc(40,7).toString('base64'),expiresAt:1800000001,market:f.c.market,dapp:f.c.dapp,address:f.address,...f.who,registrarPublicKey:f.c.registrarPublicKey};
  f.j.transition(r.requestId,['queued'],'uncertain',f.now,{message});const old=f.j.get(r.requestId);
  assert.throws(()=>m.rebind(f.j,{...next,marketCodeHash:'3'.repeat(64)},()=>f.now),/REBIND_CONTEXT_CHANGED/);
  f.j.db.exec("CREATE TRIGGER fixture_fail BEFORE UPDATE ON requests BEGIN SELECT RAISE(ABORT,'fixture full'); END");
  assert.throws(()=>m.rebind(f.j,next,()=>f.now),/fixture full/);assert.equal(f.j.config.registrarPublicKey,f.c.registrarPublicKey);assert.equal(f.j.db.prepare("SELECT value FROM meta WHERE key='scope'").get().value,p.scope(f.c));f.j.db.exec('DROP TRIGGER fixture_fail');
  m.rebind(f.j,next,()=>f.now);assert.equal(f.j.get(r.requestId).message,old.message);assert.equal(f.j.get(r.requestId).id,old.id);assert.equal(f.j.get(r.requestId).intent,p.intent(next,f.who,f.address));
  f.j.close();assert.throws(()=>new Journal(f.directory,f.c),/JOURNAL_CONFIG_CHANGED/);reopened=new Journal(f.directory,next);m.validateRows(reopened);assert.equal(reopened.get(r.requestId).message,old.message);assert.equal(f.sends,0);
 }finally{reopened?.close();f.close();}
});


test('new market code on the same address: rebind only when no activation message can still be in flight',async()=>{
 const f=fixture();let reopened;try{
  const r=await f.submit(),next={...f.c,marketCodeHash:'3'.repeat(64)};
  const message={messageId:'2'.repeat(64),body:Buffer.alloc(40,7).toString('base64'),expiresAt:Math.floor(f.now/1000)+30,market:f.c.market,dapp:f.c.dapp,address:f.address,...f.who,registrarPublicKey:f.c.registrarPublicKey};
  f.j.transition(r.requestId,['queued'],'prepared',f.now,{message});
  assert.throws(()=>m.rebind(f.j,next,()=>f.now),/REBIND_CONTEXT_CHANGED/,'Сообщение готовится к отправке');
  f.j.transition(r.requestId,['prepared'],'uncertain',f.now);
  assert.throws(()=>m.rebind(f.j,next,()=>f.now),/REBIND_CONTEXT_CHANGED/,'Сообщение ещё действует');
  const later=f.now+31000;m.rebind(f.j,next,()=>later);
  assert.equal(f.j.get(r.requestId).intent,p.intent(next,f.who,f.address));assert.equal(f.j.get(r.requestId).message,JSON.stringify(message));
  for(const field of ['origin','market','dapp','walletCodeHash'])assert.throws(()=>m.rebind(f.j,{...next,[field]:field==='origin'?'https://other.example.test':field==='market'?'0:'+'9'.repeat(64):'9'.repeat(64)},()=>later),/REBIND_CONTEXT_CHANGED|INVALID_CONFIG/);
  f.j.close();reopened=new Journal(f.directory,next);m.validateRows(reopened);assert.equal(f.sends,0);
 }finally{reopened?.close();f.close();}
});

test('first rollout code binding preserves an empty journal and rejects changes to keys or other context',()=>{
 const f=fixture();let reopened;try {
  f.service.enabled=false;const next={...f.c,marketCodeHash:'2'.repeat(64)};
  const before=f.j.db.prepare('SELECT * FROM meta').all(),salt=f.j.salt;
  for(const field of ['origin','market','dapp','walletCodeHash','registrarPublicKey','dailyLimit','challengeSeconds','maxRecords']){
   const changed={...next,[field]:field==='origin'?'https://other.test':field==='market'?'0:'+'3'.repeat(64):['dailyLimit','challengeSeconds','maxRecords'].includes(field)?next[field]+1:'3'.repeat(64)};
   assert.throws(()=>m.bootstrapCode(f.j,changed,()=>f.now));
   assert.deepEqual(f.j.db.prepare('SELECT * FROM meta').all(),before);
  }
  f.j.db.exec("CREATE TRIGGER fixture_fail BEFORE UPDATE ON meta WHEN OLD.key='scope' BEGIN SELECT RAISE(ABORT,'fixture no space'); END");
  assert.throws(()=>m.bootstrapCode(f.j,next,()=>f.now),/fixture no space/);assert.deepEqual(f.j.db.prepare('SELECT * FROM meta').all(),before);assert.equal(f.j.config.marketCodeHash,f.c.marketCodeHash);f.j.db.exec('DROP TRIGGER fixture_fail');
  m.bootstrapCode(f.j,next,()=>f.now);assert.equal(f.j.salt,salt);assert.equal(f.j.config.registrarPublicKey,f.c.registrarPublicKey);assert.equal(f.sends,0);
  const history=JSON.parse(f.j.db.prepare("SELECT value FROM meta WHERE key='bootstrap-code-history'").get().value);assert.equal(history.length,1);assert.equal(history[0].previousCodeHash,f.c.marketCodeHash);
  f.j.close();assert.throws(()=>new Journal(f.directory,f.c),/JOURNAL_CONFIG_CHANGED/);reopened=new Journal(f.directory,next);m.validateRows(reopened);assert.equal(reopened.salt,salt);
 }finally{reopened?.close();f.close();}
});
test('first rollout cannot change code binding after a challenge or request, or in recovery mode',async()=>{
 for(const mode of ['challenge','request','recovery']) {
  const f=fixture();try{
   const next={...f.c,marketCodeHash:'2'.repeat(64)};
   if(mode==='challenge')await f.service.challenge({...f.who,action:'register',requestId:null},'fixture');
   if(mode==='request')await f.submit();
   if(mode==='recovery')f.j.db.prepare("INSERT INTO meta VALUES ('recovery-mode','1')").run();
   const before=f.j.db.prepare('SELECT * FROM meta').all();assert.throws(()=>m.bootstrapCode(f.j,next,()=>f.now));assert.deepEqual(f.j.db.prepare('SELECT * FROM meta').all(),before);assert.equal(f.j.config.marketCodeHash,f.c.marketCodeHash);assert.equal(f.sends,0);
  }finally{f.close();}
 }
});


test('creation template switches only in an empty journal, preserving its salt and recovery rules',async()=>{
 const f=fixture();let reopened;try{
  const salt=f.j.salt,next={...f.c,walletCodeHash:'1'.repeat(64)};
  for(const field of ['marketCodeHash','registrarPublicKey','dailyLimit','origin'])assert.throws(()=>m.bootstrapWalletCode(f.j,{...next,[field]:field==='dailyLimit'?0:field==='origin'?'https://other.test':'2'.repeat(64)},()=>f.now),/BOOTSTRAP_CONTEXT_CHANGED/);
  assert.throws(()=>m.bootstrapWalletCode(f.j,f.c,()=>f.now),/BOOTSTRAP_CONTEXT_CHANGED/);
  f.j.db.exec("CREATE TRIGGER template_fixture_failure BEFORE UPDATE ON meta WHEN OLD.key='scope' BEGIN SELECT RAISE(ABORT,'fixture disk full'); END");
  assert.throws(()=>m.bootstrapWalletCode(f.j,next,()=>f.now),/fixture disk full/);assert.deepEqual(f.j.config,f.c);assert.equal(f.j.db.prepare("SELECT value FROM meta WHERE key='wallet-code-history'").get(),undefined);
  f.j.db.exec('DROP TRIGGER template_fixture_failure');m.bootstrapWalletCode(f.j,next,()=>f.now);
  assert.equal(f.j.salt,salt);assert.equal(f.j.recoveryMode(),false);f.j.close();
  reopened=new Journal(f.directory,next);m.validateRows(reopened);assert.equal(reopened.salt,salt);assert.equal(reopened.db.prepare("SELECT count(*) n FROM requests").get().n,0);
  assert.throws(()=>new Journal(f.directory,f.c),/EEXIST/);reopened.close();reopened=null;
  assert.throws(()=>new Journal(f.directory,f.c),/JOURNAL_CONFIG_CHANGED/);
 }finally{reopened?.close();f.close();}
 const pending=fixture();try{await pending.submit();assert.throws(()=>m.bootstrapWalletCode(pending.j,{...pending.c,walletCodeHash:'1'.repeat(64)},()=>pending.now),/BOOTSTRAP_JOURNAL_NOT_EMPTY/);assert.equal(pending.j.list(['queued']).length,1);}finally{pending.close();}
 const challenged=fixture();try{await challenged.service.challenge({...challenged.who,action:'register',requestId:null},'fixture');assert.throws(()=>m.bootstrapWalletCode(challenged.j,{...challenged.c,walletCodeHash:'1'.repeat(64)},()=>challenged.now),/BOOTSTRAP_JOURNAL_NOT_EMPTY/);}finally{challenged.close();}
});
