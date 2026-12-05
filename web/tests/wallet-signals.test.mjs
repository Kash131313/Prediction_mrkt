import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {createHash} from 'node:crypto';
import {CONFIG} from '../src/config.js';import {publicKey,signBytes} from '../src/core/wallet-crypto.js';import {utf8} from '../src/core/bytes.js';
import {WalletSignals,WALLET_CHECK_MS} from '../src/core/wallet-signals.js';
const require=createRequire(import.meta.url),express=require('../../media-server/node_modules/express'),{createFinancialArchive}=require('../../media-server/financial-archive');
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',hash=s=>createHash('sha256').update(s).digest('hex'),now=1800000000000;
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),wa=CONFIG.dapp+'::'+'a'.repeat(64),wb=CONFIG.dapp+'::'+'b'.repeat(64);
async function server(){
 const pub=await publicKey(phrase);let address=A;
 const archive=createFinancialArchive({file:':memory:',origin:CONFIG.api,dapp:CONFIG.dapp,derive:async()=>({address,dapp:CONFIG.dapp,walletCodeHash:'c'.repeat(64)}),now:()=>now}),app=express();app.use('/a',archive.router);
 const http=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});const base='http://127.0.0.1:'+http.address().port;
 const post=async(route,body)=>(await fetch(base+'/a/'+route,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})).json();
 const login=async(addr,wallet,secret)=>{address=addr;const c=await post('challenge',{publicKey:pub,walletName:'Synthetic_1',walletAddress:wallet,secretHash:hash(secret)});const ok=await post('confirm',{challengeId:c.challengeId,signature:await signBytes(phrase,utf8(c.message),pub)});assert.equal(ok.wallet,wallet);return secret;};
 const open=secret=>{const ctl=new AbortController(),events=[],state={status:0};const done=fetch(base+'/a/wallet-stream',{headers:{Authorization:'Bearer '+secret},signal:ctl.signal}).then(async res=>{state.status=res.status;if(!res.ok)return;const r=res.body.getReader(),d=new TextDecoder();let buf='';for(;;){const {value,done}=await r.read();if(done)return;buf+=d.decode(value);let i;while((i=buf.indexOf('\n\n'))>=0){const b=buf.slice(0,i);buf=buf.slice(i+2);if(b.startsWith('data: '))events.push(JSON.parse(b.slice(6)).kind);}}}).catch(()=>{});return {events,get status(){return state.status;},close:()=>ctl.abort(),done};};
 return {archive,base,login,open,close:async()=>{http.closeAllConnections?.();await new Promise(r=>http.close(r));archive.close();}};
}
const tick=(ms=80)=>new Promise(r=>setTimeout(r,ms));
test('server sends a wallet only its own signals; new archive facts signal history once; auth and limits enforced',async()=>{
 const s=await server();
 try{
  const sa=await s.login(A,wa,'d'.repeat(64)),sb=await s.login(B,wb,'e'.repeat(64));
  const noAuth=s.open('f'.repeat(64));await tick();assert.equal(noAuth.status,401);
  const a=s.open(sa),b=s.open(sb);await tick();assert.deepEqual(a.events,['ready']);assert.deepEqual(b.events,['ready']);
  assert.equal(s.archive.walletChanged(A,'notifications'),1);await tick();assert.deepEqual(a.events,['ready','notifications']);assert.deepEqual(b.events,['ready'],'other wallet hears nothing');
  const tx='1'.repeat(64),fact={id:tx+':credit',category:'transfer',kind:'IncomingCredit',created:100,transaction_id:tx,participants:[{wallet:wb,role:'recipient'}],payload:{amount:'1'}},proof={id:tx,account:wb,created:100,boc:'boc-1'};
  s.archive.commitBatch({account:wb,cursor:'7aa',through:100,availableSince:1,proofs:[proof],facts:[fact]});await tick();assert.deepEqual(b.events,['ready','history']);
  s.archive.commitBatch({account:wb,expectedCursor:'7aa',cursor:'7ab',through:100,availableSince:1,proofs:[proof],facts:[fact]});await tick();assert.deepEqual(b.events,['ready','history'],'re-reading the same fact stays silent');
  const extra=[1,2,3,4].map(()=>s.open(sa));await tick();const sixth=s.open(sa);await tick();assert.equal(sixth.status,429,'max 5 streams per wallet');
  [a,b,...extra,sixth,noAuth].forEach(x=>x.close());await tick();assert.equal(s.archive.streams(),0,'closed streams are released');
 }finally{await s.close();}
});
test('client: signals become window events; one 30 s fallback only while visible; hidden tab closes the stream; return refreshes',async()=>{
 const doc=new EventTarget();doc.hidden=false;const timers=new Map();let id=0,streams=0,aborted=0;const emitted=[];let push;
 const archive={walletStream:({signal,onEvent})=>{streams++;push=onEvent;onEvent('ready');return new Promise((_,reject)=>signal.addEventListener('abort',()=>{aborted++;reject(new DOMException('a','AbortError'));}));}};
 const s=new WalletSignals({archive,doc,emit:d=>emitted.push(d),setTimer:(fn,ms)=>{timers.set(++id,{fn,ms});return id;},clearTimer:t=>timers.delete(t),wait:()=>new Promise(()=>{})});
 s.start();await tick(5);assert.equal(streams,1);assert.equal([...timers.values()].filter(t=>t.ms===WALLET_CHECK_MS).length,1);
 push('history');push('notifications');assert.deepEqual(emitted.map(e=>e.kind),['history','notifications']);
 [...timers.values()][0].fn();assert.equal(emitted.at(-1).kind,'refresh');
 doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));await tick(5);assert.equal(aborted,1);assert.equal(timers.size,0,'hidden: no checks');
 doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));await tick(5);assert.equal(streams,2);assert.equal(emitted.at(-1).kind,'refresh');assert.equal(timers.size,1);
 s.stop();await tick(5);assert.equal(timers.size,0);assert.equal(s.running,false);
});
