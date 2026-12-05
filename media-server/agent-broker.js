'use strict';
const crypto=require('node:crypto');const hash=s=>crypto.createHash('sha256').update(s).digest('hex'),HEX=/^[a-f0-9]{64}$/;
function installAgentBroker({db,router,route,auth,one,all,run,tx,now,fail},operations,{storageKey=null}={}){
 db.exec(`CREATE TABLE IF NOT EXISTS agent_grants(id TEXT PRIMARY KEY,wallet TEXT NOT NULL,client TEXT NOT NULL,label TEXT NOT NULL,scopes TEXT NOT NULL,mode TEXT NOT NULL,expires INTEGER NOT NULL,token_hash TEXT NOT NULL UNIQUE,revoked INTEGER NOT NULL DEFAULT 0) STRICT;
 CREATE TABLE IF NOT EXISTS agent_requests(grant_id TEXT NOT NULL,id TEXT NOT NULL,operation TEXT NOT NULL,args TEXT NOT NULL,state TEXT NOT NULL,result TEXT,created INTEGER NOT NULL,PRIMARY KEY(grant_id,id)) STRICT;`);
 const storage=typeof storageKey==='string'&&/^[a-f0-9]{64}$/.test(storageKey)?Buffer.from(storageKey,'hex'):null;
 const enabled=()=>{if(!storage)fail('AGENT_STORAGE_UNAVAILABLE',503);};
 const encrypt=(text,context)=>{enabled();const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',storage,iv);cipher.setAAD(Buffer.from(context));return JSON.stringify({v:1,iv:iv.toString('hex'),data:Buffer.concat([cipher.update(text,'utf8'),cipher.final()]).toString('base64'),tag:cipher.getAuthTag().toString('hex')});};
 const decrypt=(text,context)=>{enabled();try{const p=JSON.parse(text);if(p.v!==1)throw Error();const decipher=crypto.createDecipheriv('aes-256-gcm',storage,Buffer.from(p.iv,'hex'));decipher.setAAD(Buffer.from(context));decipher.setAuthTag(Buffer.from(p.tag,'hex'));return Buffer.concat([decipher.update(Buffer.from(p.data,'base64')),decipher.final()]).toString('utf8');}catch{fail('AGENT_STORAGE_CORRUPT',503);}};
 const safe=v=>{if(v===null||typeof v!=='object')return;for(const[k,x]of Object.entries(v)){if(/^(password|phrase|seed|privateKey|secret|adminKey|signature)$/i.test(k))fail('AGENT_SECRET_INPUT');safe(x);}};
 const publicGrant=r=>({id:r.id,label:r.label,scopes:JSON.parse(r.scopes),mode:r.mode,expiresAt:r.expires,revoked:!!r.revoked});
 function active(id){const g=one('SELECT * FROM agent_grants WHERE id=? AND revoked=0 AND expires>?',id,now());if(!g)fail('AGENT_REVOKED',403);return g;}
 router.post('/agent-create',route(req=>{
  enabled();const wallet=auth(req),{label,scopes,mode,clientId,expiresAt}=req.body;if(typeof label!=='string'||!label.trim()||label.length>80||!Array.isArray(scopes)||!scopes.length||new Set(scopes).size!==scopes.length||scopes.some(s=>!Object.values(operations).some(o=>o.scope===s))||!['confirm','automatic'].includes(mode)||!HEX.test(clientId)||!Number.isSafeInteger(expiresAt)||expiresAt<=now())fail('AGENT_POLICY');
  if(one('SELECT COUNT(*) n FROM agent_grants WHERE wallet=? AND revoked=0',wallet).n>=100)fail('AGENT_LIMIT',429);
  const id=crypto.randomBytes(32).toString('hex'),token=crypto.randomBytes(32).toString('hex');run('INSERT INTO agent_grants(id,wallet,client,label,scopes,mode,expires,token_hash) VALUES(?,?,?,?,?,?,?,?)',id,wallet,clientId,label,JSON.stringify(scopes),mode,expiresAt,hash(token));return {grant:publicGrant(active(id)),token};
 }));
 router.post('/agent-list',route(req=>({grants:all('SELECT * FROM agent_grants WHERE wallet=?',auth(req)).map(publicGrant)})));
 router.post('/agent-revoke',route(req=>{const wallet=auth(req);tx(()=>{run('UPDATE agent_grants SET revoked=1 WHERE wallet=? AND id=?',wallet,req.body.id);run("UPDATE agent_requests SET state='revoked' WHERE grant_id=? AND state='queued' AND grant_id IN (SELECT id FROM agent_grants WHERE wallet=?)",req.body.id,wallet);});return {ok:true};}));
// Удаление из списка: только отозванные или истёкшие подключения своего кошелька (11.11.2026).
 router.post('/agent-delete',route(req=>{const wallet=auth(req);if(!HEX.test(req.body?.id||''))fail('AGENT_REQUEST',400);tx(()=>{const g=one('SELECT id,revoked,expires FROM agent_grants WHERE wallet=? AND id=?',wallet,req.body.id);if(!g)fail('AGENT_REQUEST',404);if(!g.revoked&&g.expires>now())fail('AGENT_ACTIVE',409);run('DELETE FROM agent_requests WHERE grant_id=?',g.id);run('DELETE FROM agent_grants WHERE id=?',g.id);});return {ok:true};}));

 // Журнал действий агентов владельца (12.11.2026): когда, какой агент, что сделал и чем закончилось.
 // Отдаём только краткое безопасное описание: полные результаты, подписи и секреты наружу не идут.
 const LOG_ARG=['recipients','token','amount','batchMode','from','to','eventId','action','kind','creator','follow','query','status','category','sort'],LOG_SEL=['tokenId','outcomeIndex','amountNano','winner','betId','priceNano'];
 const EXECUTE_OF={'transfer.execute':'transfer.prepare','exchange.execute':'exchange.prepare','market.execute':'market.prepare','market.executeBatch':'market.prepareBatch','wallet.executeUpgrade':'wallet.prepareUpgrade','admin.execute':'admin.prepare'};
 const MONEY_SCOPES=['transfer','market','exchange','wallet_update','admin'];
 const short=v=>typeof v==='string'?v.slice(0,200):(typeof v==='number'||typeof v==='boolean')?v:Array.isArray(v)?v.slice(0,10).filter(x=>typeof x==='string').map(x=>x.slice(0,100)):undefined;
 const pickKeys=(o,keys)=>{const out={};if(o&&typeof o==='object')for(const k of keys){const v=short(o[k]);if(v!==undefined)out[k]=v;}return out;};
 const briefArgs=a=>({...pickKeys(a,LOG_ARG),...(a?.selection&&typeof a.selection==='object'?{selection:pickKeys(a.selection,LOG_SEL)}:{}),...(Array.isArray(a?.ids)?{idsCount:a.ids.length}:{})});
 const briefReview=v=>{const r=v?.review;if(!r||typeof r!=='object')return undefined;const out=pickKeys(r,['recipients','token','totalNano','amountEachNano','eventId','action','kind']);if(r.intent&&typeof r.intent==='object')out.intent=pickKeys(r.intent,['from','to','amount']);if(r.quote&&typeof r.quote==='object')out.quote=pickKeys(r.quote,['from_token','to_token','amount_in_nano','amount_out_nano']);if(typeof r.title==='string')out.title=r.title.slice(0,80);return out;};
 const openPart=(r,part)=>{try{return r[part]?JSON.parse(decrypt(r[part],r.grant_id+':'+r.id+':'+part)):null;}catch{return null;}};
 router.post('/agent-log',route(req=>{
  const wallet=auth(req);enabled();const before=Number.isSafeInteger(req.body?.before)?req.body.before:Number.MAX_SAFE_INTEGER;
  const rows=all('SELECT r.grant_id,r.id,r.operation,r.args,r.state,r.result,r.created,g.label FROM agent_requests r JOIN agent_grants g ON g.id=r.grant_id WHERE g.wallet=? AND r.created<? ORDER BY r.created DESC,r.id DESC LIMIT 101',wallet,before);
  const more=rows.length>100,page=rows.slice(0,100),prepared=new Map();
  const preparedFor=(grantId,operation,reviewId)=>{const key=grantId+':'+operation;if(!prepared.has(key))prepared.set(key,all("SELECT grant_id,id,args,result FROM agent_requests WHERE grant_id=? AND operation=? AND state='done' ORDER BY created DESC LIMIT 200",grantId,operation).map(p=>({args:openPart(p,'args'),result:openPart(p,'result')})));return prepared.get(key).find(p=>p.result?.value?.reviewId===reviewId);};
  const entries=page.map(r=>{
   const args=openPart(r,'args')||{},res=r.state==='done'?openPart(r,'result'):null,def=operations[r.operation];
   const entry={id:r.id,grantId:r.grant_id,label:r.label,operation:r.operation,state:r.state,createdAt:r.created,outcome:res?(res.ok===true?'ok':String(res.error||'AGENT_EXECUTION_FAILED').slice(0,90)):null,money:!!(def?.write&&MONEY_SCOPES.includes(def.scope)),brief:briefArgs(args)};
   const prepOp=EXECUTE_OF[r.operation];
   if(prepOp&&typeof args.reviewId==='string'){const p=preparedFor(r.grant_id,prepOp,args.reviewId);if(p){entry.brief={...briefArgs(p.args),...entry.brief};const review=briefReview(p.result.value);if(review)entry.review=review;}}
   return entry;});
  return {version:1,entries,nextBefore:more?page.at(-1).created:null};
 }));
 router.post('/agent-next',route(req=>{const wallet=auth(req);if(!HEX.test(req.body.clientId||''))fail('AGENT_CLIENT');let item=null;tx(()=>{const r=one("SELECT r.*,g.mode,g.label,g.scopes FROM agent_requests r JOIN agent_grants g ON g.id=r.grant_id WHERE g.wallet=? AND g.client=? AND g.revoked=0 AND g.expires>? AND r.state='queued' ORDER BY r.created,r.id LIMIT 1",wallet,req.body.clientId,now());if(r){run("UPDATE agent_requests SET state='running' WHERE grant_id=? AND id=? AND state='queued'",r.grant_id,r.id);item={grantId:r.grant_id,id:r.id,operation:r.operation,args:JSON.parse(decrypt(r.args,r.grant_id+':'+r.id+':args')),mode:r.mode,label:r.label,scopes:JSON.parse(r.scopes)};}});return {request:item};}));
 router.post('/agent-check',route(req=>{const wallet=auth(req),g=active(req.body.grantId);if(g.wallet!==wallet||g.client!==req.body.clientId)fail('AGENT_CLIENT',403);return {grant:publicGrant(g)};}));
 router.post('/agent-complete',route(req=>{const wallet=auth(req),r=one('SELECT r.* FROM agent_requests r JOIN agent_grants g ON g.id=r.grant_id WHERE r.grant_id=? AND r.id=? AND g.wallet=? AND g.client=?',req.body.grantId,req.body.id,wallet,req.body.clientId);if(!r)fail('AGENT_REQUEST',404);const result=JSON.stringify(req.body.result);if(result===undefined||result.length>256000)fail('AGENT_RESULT');safe(req.body.result);if(r.state==='done'){if(decrypt(r.result,r.grant_id+':'+r.id+':result')!==result)fail('AGENT_CONFLICT',409);return {ok:true};}if(r.state!=='running')fail('AGENT_CONFLICT',409);run("UPDATE agent_requests SET state='done',result=? WHERE grant_id=? AND id=?",encrypt(result,r.grant_id+':'+r.id+':result'),req.body.grantId,req.body.id);return {ok:true};}));
 return {
  authenticate(token){enabled();if(!HEX.test(token||''))fail('AGENT_AUTH',401);const row=one('SELECT id FROM agent_grants WHERE token_hash=?',hash(token));if(!row)fail('AGENT_AUTH',401);return publicGrant(active(row.id));},
  request(grantId,{id,operation,args={}}){const g=active(grantId),definition=operations[operation];if(!HEX.test(id||'')||!definition||!JSON.parse(g.scopes).includes(definition.scope))fail('AGENT_SCOPE',403);if(!args||Array.isArray(args)||typeof args!=='object')fail('AGENT_ARGUMENT');const body=JSON.stringify(args);if(body.length>128000)fail('AGENT_ARGUMENT');safe(args);const old=one('SELECT * FROM agent_requests WHERE grant_id=? AND id=?',g.id,id);if(old){if(old.operation!==operation||decrypt(old.args,g.id+':'+id+':args')!==body)fail('AGENT_CONFLICT',409);return {id,state:old.state};}if(one('SELECT COUNT(*) n FROM agent_requests WHERE grant_id=?',g.id).n>=10000)fail('AGENT_LIMIT',429);run("INSERT INTO agent_requests(grant_id,id,operation,args,state,created) VALUES(?,?,?,?,'queued',?)",g.id,id,operation,encrypt(body,g.id+':'+id+':args'),now());return {id,state:'queued'};},
  result(grantId,id){active(grantId);const r=one('SELECT * FROM agent_requests WHERE grant_id=? AND id=?',grantId,id);if(!r)fail('AGENT_REQUEST',404);return {id,state:r.state,result:r.result?JSON.parse(decrypt(r.result,grantId+':'+id+':result')):null};},
 };
}
module.exports={installAgentBroker};
