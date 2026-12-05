'use strict';
const crypto=require('node:crypto');const {proof}=require('./wallet-registrar/protocol.cjs');
const DOMAIN='#4ALL administrator notification delegation\n',KEY=/^[a-f0-9]{64}$/;
function installAdminNotifications(c,{readState=null,observerModulePath=null,devices=()=>[],deliver=null,record=()=>{}}={}){
 const {db,router,route,auth,one,all,run,tx,now,fail,origin,dapp}=c;
 db.exec(`CREATE TABLE IF NOT EXISTS admin_notice_challenges(id TEXT PRIMARY KEY,wallet TEXT NOT NULL,message TEXT NOT NULL,expires INTEGER NOT NULL) STRICT;
 CREATE TABLE IF NOT EXISTS admin_notice_grants(wallet TEXT NOT NULL,device TEXT NOT NULL,owner TEXT NOT NULL,expires INTEGER NOT NULL,settings TEXT NOT NULL,PRIMARY KEY(wallet,device)) STRICT;
 CREATE TABLE IF NOT EXISTS admin_notice_state(wallet TEXT NOT NULL,device TEXT NOT NULL,value TEXT NOT NULL,PRIMARY KEY(wallet,device)) STRICT;
 CREATE TABLE IF NOT EXISTS admin_notice_jobs(wallet TEXT NOT NULL,device TEXT NOT NULL,id TEXT NOT NULL,owner TEXT NOT NULL,card TEXT NOT NULL,done INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(wallet,device,id)) STRICT;`);
 const available=()=>{if(!readState||!deliver)fail('ADMIN_PUSH_UNAVAILABLE',503);};
 const device=(wallet,id)=>{const out=devices(wallet).find(d=>d.deviceId===id&&d.walletAddress===wallet&&d.token.startsWith('web:'));if(!out)fail('ADMIN_PUSH_DEVICE',403);return out;};
 const settings=value=>{if(!value||typeof value.thresholdNano!=='string'||!/^[1-9][0-9]{0,38}$/.test(value.thresholdNano)||BigInt(value.thresholdNano)>=2n**128n||!['ru','en'].includes(value.locale)||typeof value.adminNewDispute!=='boolean'||typeof value.dappConfigLowBalance!=='boolean')fail('ADMIN_PUSH_SETTINGS');return {thresholdNano:value.thresholdNano,locale:value.locale,adminNewDispute:value.adminNewDispute,dappConfigLowBalance:value.dappConfigLowBalance};};
 router.post('/admin-notification-challenge',route(async req=>{
  const wallet=auth(req);available();const dev=device(wallet,req.body.deviceId),p=settings(req.body.settings),current=await readState({ownerOnly:true});if(!KEY.test(current.owner))fail('ADMIN_PUSH_OWNER',503);
  const challengeId=crypto.randomBytes(32).toString('hex'),expiresAt=now()+120000,grantExpiresAt=now()+30*86400000;
  const message=DOMAIN+JSON.stringify({version:1,origin,dapp,wallet,deviceId:dev.deviceId,owner:current.owner,settings:p,challengeId,expiresAt,grantExpiresAt});
  tx(()=>{run('DELETE FROM admin_notice_challenges WHERE expires<=?',now());if(one('SELECT COUNT(*) n FROM admin_notice_challenges').n>=1024)fail('ADMIN_PUSH_BUSY',503);run('INSERT INTO admin_notice_challenges VALUES(?,?,?,?)',challengeId,wallet,message,expiresAt);});return {message,challengeId};
 }));
 router.post('/admin-notification-confirm',route(async req=>{
  const wallet=auth(req);available();const row=one('SELECT * FROM admin_notice_challenges WHERE id=? AND wallet=?',req.body.challengeId,wallet);if(!row||row.expires<=now())fail('ADMIN_PUSH_PROOF',403);
  const p=JSON.parse(row.message.slice(DOMAIN.length)),current=await readState({ownerOnly:true});if(current.owner!==p.owner)fail('ADMIN_PUSH_OWNER',403);device(wallet,p.deviceId);
  try{proof(p.owner,row.message,req.body.signature);}catch{fail('ADMIN_PUSH_PROOF',403);}
  tx(()=>{if(!one('SELECT 1 FROM admin_notice_challenges WHERE id=? AND expires>?',p.challengeId,now()))fail('ADMIN_PUSH_PROOF',403);run('DELETE FROM admin_notice_challenges WHERE id=?',p.challengeId);run('INSERT INTO admin_notice_grants VALUES(?,?,?,?,?) ON CONFLICT(wallet,device) DO UPDATE SET owner=excluded.owner,expires=excluded.expires,settings=excluded.settings',wallet,p.deviceId,p.owner,p.grantExpiresAt,JSON.stringify(p.settings));});
  return {ok:true,deviceId:p.deviceId,expiresAt:p.grantExpiresAt};
 }));
 router.post('/admin-notification-settings',route(req=>{const wallet=auth(req),p=settings(req.body.settings);device(wallet,req.body.deviceId);const grant=one('SELECT * FROM admin_notice_grants WHERE wallet=? AND device=? AND expires>?',wallet,req.body.deviceId,now());if(!grant)fail('ADMIN_PUSH_REVOKED',403);run('UPDATE admin_notice_grants SET settings=? WHERE wallet=? AND device=?',JSON.stringify(p),wallet,req.body.deviceId);return {ok:true};}));
 router.post('/admin-notification-status',route(req=>{const wallet=auth(req),rows=all('SELECT device,expires,settings FROM admin_notice_grants WHERE wallet=? AND expires>?',wallet,now());return {grants:rows.map(r=>({deviceId:r.device,expiresAt:r.expires,settings:JSON.parse(r.settings)}))};}));
 router.post('/admin-notification-revoke',route(req=>{const wallet=auth(req);tx(()=>{run('DELETE FROM admin_notice_grants WHERE wallet=? AND device=?',wallet,req.body.deviceId);run('DELETE FROM admin_notice_challenges WHERE wallet=?',wallet);run('UPDATE admin_notice_jobs SET done=1 WHERE wallet=? AND device=?',wallet,req.body.deviceId);});return {ok:true};}));
 let busy=false,observerModule;
 async function tick(){if(busy||!readState||!deliver)return;busy=true;try{
  const grants=all('SELECT * FROM admin_notice_grants WHERE expires>?',now());if(!grants.length)return;const snapshot=await readState();if(!KEY.test(snapshot.owner))throw Error('ADMIN_PUSH_OWNER');
  observerModule||=import(observerModulePath?require('node:url').pathToFileURL(observerModulePath).href:'../web/src/core/admin-notification-observer.js');const {AdminNotificationObserver}=await observerModule;
  for(const grant of grants){if(grant.owner!==snapshot.owner){run('DELETE FROM admin_notice_grants WHERE wallet=? AND device=?',grant.wallet,grant.device);continue;}
   const p=JSON.parse(grant.settings),store={async update(wallet,_bucket,change){const old=one('SELECT value FROM admin_notice_state WHERE wallet=? AND device=?',grant.wallet,grant.device);let out;tx(()=>{out=change(old?JSON.parse(old.value):null);if(out)out.thresholdNano=p.thresholdNano;run('INSERT INTO admin_notice_state VALUES(?,?,?) ON CONFLICT(wallet,device) DO UPDATE SET value=excluded.value',grant.wallet,grant.device,JSON.stringify(out));});return structuredClone(out);}};
   const observer=new AdminNotificationObserver({store,now}),check=()=>{const actual=one('SELECT * FROM admin_notice_grants WHERE wallet=? AND device=?',grant.wallet,grant.device);if(!actual||actual.expires<=now()||actual.owner!==snapshot.owner||actual.settings!==grant.settings)throw Error('ADMIN_PUSH_REVOKED');};
   try{await observer.sync({admin:{unlocked:true,verifiedOwner:snapshot.owner,notificationSnapshot:async()=>({...snapshot,ids:p.adminNewDispute?snapshot.ids:null,reserveNano:p.dappConfigLowBalance?snapshot.reserveNano:null})},wallet:'0:'+grant.wallet.slice(66),prefs:p,check,publish:async cards=>{check();tx(()=>{for(const raw of cards){const card=raw.type==='admin-dappconfig-low'?{...raw,id:raw.id.replace('-'+grant.owner+'-','-'+grant.owner+'-server-')}:raw;record(grant.wallet,card);run('INSERT OR IGNORE INTO admin_notice_jobs(wallet,device,id,owner,card) VALUES(?,?,?,?,?)',grant.wallet,grant.device,card.id,grant.owner,JSON.stringify(card));}});}});}catch{continue;}
  }
  for(const job of all('SELECT * FROM admin_notice_jobs WHERE done=0 LIMIT 100')){
   const g=one('SELECT * FROM admin_notice_grants WHERE wallet=? AND device=? AND expires>?',job.wallet,job.device,now()),dev=devices(job.wallet).find(d=>d.deviceId===job.device),card=JSON.parse(job.card);
   if(!g||g.owner!==snapshot.owner||!dev||card.timestamp<now()-86400000||JSON.parse(g.settings)[card.preferenceKey]===false){run('UPDATE admin_notice_jobs SET done=1 WHERE wallet=? AND device=? AND id=?',job.wallet,job.device,job.id);continue;}
   const en=JSON.parse(g.settings).locale==='en';if(await deliver(dev,{version:1,type:card.type,notificationId:card.id,preferenceKey:card.preferenceKey,targetScreen:'admin-market',createdAt:card.timestamp,title:card.localized[en?'titleEn':'titleRu'],body:card.localized[en?'bodyEn':'bodyRu']}))run('UPDATE admin_notice_jobs SET done=1 WHERE wallet=? AND device=? AND id=?',job.wallet,job.device,job.id);
  }
  run('DELETE FROM admin_notice_jobs WHERE done=1 AND rowid NOT IN (SELECT rowid FROM admin_notice_jobs WHERE done=1 ORDER BY rowid DESC LIMIT 10000)');
 }finally{busy=false;}}
 return {tick};
}
module.exports={installAdminNotifications,DOMAIN};
