'use strict';
const p=require('./protocol.cjs');
// Итог активации (20.11.2026) — только два исхода для пользователя: «создан» или «не создался».
// Сообщение живёт 40 с; через GRACE_MS после его срока сеть точно больше ничего не сделает.
// Контракт маркета (PM5 v11) снимает имя, если создание кошелька сорвалось, поэтому
// «кошелька нет и имя не записано» = в сети ничего не осталось, можно повторить.
const GRACE_MS=15000,SETTLE_MS=60000;
const safeNote=e=>String(e?.code||e?.message||e||'SEND_FAILED').replace(/[^\w .:,()-]/g,'').slice(0,200);
const publicStatus=r=>({requestId:r.id,status:r.phase,address:r.address,error:r.error||null});
class Registrar{
 constructor({journal,adapter,config,enabled=false,clock=Date.now}){this.j=journal;this.a=adapter;this.c=p.config(config);this.enabled=enabled===true;this.clock=clock;this.running=false;this.pendingChallenges=0;this.cursor=null;this.j.recover(this.clock());}
 async challenge(body,ip){
  if(!this.enabled)p.fail('REGISTRATION_DISABLED');
  p.exact(body,['publicKey','walletName','action','requestId']);const who=p.identity({publicKey:body.publicKey,walletName:body.walletName});
  if(!['register','status'].includes(body.action)||body.action==='register'&&body.requestId!==null||body.action==='status'&&!p.hex64(body.requestId))p.fail('INVALID_REQUEST');
  if(body.action==='register'&&this.j.recoveryMode())p.fail('REGISTRATION_RECOVERY_REQUIRED');
  if(this.pendingChallenges>=4)p.fail('RATE_LIMIT');
  this.pendingChallenges++;let derived;try{derived=await this.a.derive(who);}finally{this.pendingChallenges--;}
  if(derived.codeHash!==this.c.walletCodeHash||!/^0:[a-f0-9]{64}$/.test(derived.address))p.fail('CODE_MISMATCH');
  return this.j.challenge(who,derived.address,body.action,body.requestId,ip,this.clock());
 }
 register(body){
  if(!this.enabled)p.fail('REGISTRATION_DISABLED');p.exact(body,['challengeId','signature']);
  if(!p.hex64(body.challengeId))p.fail('INVALID_REQUEST');
  return publicStatus(this.j.authorize(body.challengeId,body.signature,this.clock()));
 }
 async checkSaved(result){
  const r=this.j.get(result.requestId);
  if(r&&['failed','blocked'].includes(r.phase)){
   try{await this.reconcile(r);}catch{} // Preserve the old state on unavailable evidence.
  }
  return publicStatus(this.j.get(result.requestId));
 }
 observation(r,v){
  const who=JSON.parse(r.who);
  if(!v||!['active','absent','uninitialized','frozen'].includes(v.state)||v.address!==r.address)p.fail('INVALID_OBSERVATION');
  if(v.state==='active'&&(v.publicKey!==who.publicKey||v.walletName!==who.walletName||v.market!==this.c.market||v.dapp!==this.c.dapp||v.codeHash!==this.c.walletCodeHash||v.constructorDone!==true||!p.hex64(v.snapshotHash)))p.fail('WALLET_ACTIVATION_IDENTITY');
  return v.state;
 }
 prepared(r,m){
  const who=JSON.parse(r.who),now=Math.floor(this.clock()/1000);
  p.exact(m,['messageId','body','expiresAt','market','dapp','address','publicKey','walletName','registrarPublicKey']);
  if(!p.hex64(m.messageId)||typeof m.body!=='string'||m.body.length>262144||m.body.length<16||!/^[A-Za-z0-9+/]+={0,2}$/.test(m.body)||!Number.isSafeInteger(m.expiresAt)||m.expiresAt<=now||m.expiresAt>now+60||m.market!==this.c.market||m.dapp!==this.c.dapp||m.address!==r.address||m.publicKey!==who.publicKey||m.walletName!==who.walletName||m.registrarPublicKey!==this.c.registrarPublicKey)p.fail('INVALID_PREPARED_MESSAGE');
 }
 async reconcile(r){
  const who=JSON.parse(r.who);
  let view;
  try{view=await this.a.inspect(who,r.address);}
  catch(e){
   // Имя (в любом регистре) занято другим кошельком — этот кошелёк уже не создастся.
   if(e.code==='NAME_CONFLICT'&&r.message&&this.clock()>=JSON.parse(r.message).expiresAt*1000+GRACE_MS&&r.phase!=='failed'){
    this.j.transition(r.id,[r.phase],'failed',this.clock(),{error:'NAME_CONFLICT'});return;
   }
   throw e;
  }
  const state=this.observation(r,view);
  if(state==='active'){
   if(r.phase!=='active')this.j.transition(r.id,[r.phase],'active',this.clock(),{receipt:{version:1,kind:r.message?'created':'existing',snapshotHash:view.snapshotHash}});
   return;
  }
  // Без сохранённого сообщения (восстановленный журнал) срок неизвестен — решает оператор.
  if(!r.message||r.phase==='failed')return;
  const deadline=JSON.parse(r.message).expiresAt*1000+GRACE_MS,now=this.clock();
  if(now<deadline)return;
  if(state==='absent'&&view.nameRegistered===false){
   this.j.transition(r.id,[r.phase],'failed',now,{error:'NOT_CREATED'});return;
  }
  // Имя записано, а кошелька ещё нет: создание или его откат ещё идут по сети (секунды).
  if(now>=deadline+SETTLE_MS)this.j.transition(r.id,[r.phase],'failed',now,{error:state==='absent'?'NAME_WITHOUT_WALLET':'WALLET_INACTIVE'});
 }
 async tick(){
  if(this.running||!this.enabled)return;this.running=true;
  try{
   const phases=this.j.recoveryMode()?['uncertain']:['queued','uncertain'];
   let rows=this.j.list(phases,this.cursor);
   if(!rows.length){this.cursor=null;rows=this.j.list(phases);}
   for(const r of rows){
    if(!this.enabled)break;
    this.cursor={created:r.created,id:r.id};
    try{
     const prior=r.phase;
     if(prior==='uncertain'){await this.reconcile(r);continue;}
     if(prior==='queued')this.j.transition(r.id,['queued'],'checking',this.clock());
     const view=await this.a.inspect(JSON.parse(r.who),r.address),state=this.observation(r,view);
     if(!this.enabled)break;
     if(state==='active'){this.j.transition(r.id,['checking'],'active',this.clock(),{receipt:{version:1,kind:'existing',snapshotHash:view.snapshotHash}});continue;}
     if(state!=='absent')p.fail('WALLET_INACTIVE');
     // Имя уже записано за этим адресом, а кошелька ещё нет — прошлое создание или его откат
     // ещё идут по сети. Ничего не отправляем, проверяем снова (до 5 раз, затем «не создался»).
     if(view.nameRegistered===true)p.fail('VERIFICATION_UNAVAILABLE');
     const m=await this.a.prepare(JSON.parse(r.who),r.address);this.prepared(r,m);
     this.j.transition(r.id,['checking'],'prepared',this.clock(),{message:m});
     if(!this.enabled)break;
     // Never send unless both the exact signed BOC and intent are committed.
     this.j.transition(r.id,['prepared'],'sending',this.clock());
     // Ответ сети на отправку не решает итог: решают кошелёк и реестр имён после срока сообщения.
     // Причина отказа записывается только в журнал событий, пользователю не показывается.
     let note=null;try{await this.a.send(m);}catch(e){note='SEND_FAILED: '+safeNote(e);}
     this.j.transition(r.id,['sending'],'uncertain',this.clock(),{note});
     await this.reconcile(this.j.get(r.id));
    }catch(e){
     const current=this.j.get(r.id);if(!current)throw e;
     const error=['WALLET_ACTIVATION_IDENTITY','CODE_MISMATCH','NAME_CONFLICT','WALLET_INACTIVE','INVALID_PREPARED_MESSAGE'].includes(e.code)?e.code:'VERIFICATION_UNAVAILABLE';
     if(['prepared','sending'].includes(current.phase))this.j.transition(r.id,[current.phase],'uncertain',this.clock(),{error});
     else if(current.phase==='checking'){
      const tries=this.j.db.prepare("SELECT count(*) n FROM events WHERE id=? AND phase='checking'").get(r.id).n;
      // Сеть недоступна 5 раз подряд — «не создался», можно повторить; ошибки настройки — blocked.
      this.j.transition(r.id,['checking'],error!=='VERIFICATION_UNAVAILABLE'?'blocked':tries<5?'queued':'failed',this.clock(),{error});
     }
     // Persisted uncertain requests stay read-only, including after configuration/network errors.
    }
   }
  }finally{this.running=false;}
 }
}
module.exports={Registrar,publicStatus};
