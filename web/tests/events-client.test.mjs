import test from 'node:test';import assert from 'node:assert/strict';
import {EventsClient} from '../src/core/events-client.js';
import {AppMarketService} from '../src/core/app-market-service.js';
const REV='a'.repeat(64),A='0:'+'a'.repeat(64);
test('client coalesces refresh, uses conditional reads and never downloads unchanged bodies',async()=>{
 let calls=0;const value={version:1,revision:REV,catalog:{events:[]},counts:{}};
 const client=new EventsClient({fetchImpl:async(url,args)=>{calls++;await new Promise(r=>setTimeout(r,10));if(calls===2){assert.equal(args.headers['If-None-Match'],'"'+REV+'"');return new Response(null,{status:304});}return Response.json(value);}});
 const results=await Promise.all(Array.from({length:100},()=>client.publicRead()));assert.equal(calls,1);assert.ok(results.every(x=>x.revision===REV));assert.equal((await client.publicRead()).revision,value.revision);assert.equal(calls,2);client.close();
});
test('closing discards a late read and a new stream invalidates private memo by revision',async()=>{
 let finish;const client=new EventsClient({fetchImpl:()=>new Promise(resolve=>finish=resolve)});const task=client.publicRead();client.close();finish(Response.json({version:1,revision:REV,catalog:{events:[]},counts:{}}));await assert.rejects(task,/EVENTS_CLOSED/);
 let source,reads=0;const authenticated=new EventsClient({archive:{marketRead:async()=>{reads++;return reads;}},source:()=>source={close(){}}});const updates=[];const off=authenticated.subscribe(state=>updates.push(state));source.onmessage({data:JSON.stringify({version:1,revision:REV})});await authenticated.read('catalog');await authenticated.read('catalog');assert.equal(reads,1);source.onmessage({data:JSON.stringify({version:1,revision:'b'.repeat(64)})});await authenticated.read('catalog');assert.equal(reads,2);off();authenticated.close();
});
test('Events commands use the shared model; other sections keep the existing native transport',async()=>{
 let direct=0,native=0,shared=0;const access=new AbortController(),session={identity:{binding:{address:A}},actionSignal:access.signal};
 const eventsClient={read:async action=>{shared++;assert.equal(action,'catalog');return {value:[{id:3},{id:2},{id:1}]};},close(){}};
 const service=new AppMarketService({session,eventsClient,account:async()=>{direct++;return 'legacy-account';},snapshot:()=>({}),chain:{call:async()=>{native++;return {events:[],has_more:false,next_before:null};}},now:()=>1000});
 const result=await service.invoke('get_market_events_page',{_webEvents:true,beforeId:null,limit:2});assert.deepEqual(result,{events:[{id:3},{id:2}],has_more:true,next_before:2});assert.equal(direct,0);assert.equal(native,0);assert.equal(shared,1);
 await service.invoke('get_market_events_page',{beforeId:null,limit:2});assert.equal(direct,1);assert.equal(native,1);assert.equal(shared,1);service.close();
});
test('only a public snapshot is persisted and a reload treats it as unverified until checked',async()=>{
 const saved=new Map(),storage={getItem:k=>saved.get(k),setItem:(k,v)=>saved.set(k,v)};
 const value={version:1,revision:REV,catalog:{events:[{id:'13',isPrivate:false}]},counts:{}};
 const first=new EventsClient({storage,fetchImpl:async()=>Response.json(value)});await first.publicRead();const next=new EventsClient({storage});assert.equal(next.cachedPublic.revision,REV);assert.equal(next.cachedPublic.fresh,false);
 const text=[...saved.values()][0],bad=JSON.parse(text);bad.data.catalog.events=[{isPrivate:true,isPublished:false}];storage.setItem('4all.events.public.v1',JSON.stringify(bad));assert.equal(new EventsClient({storage}).cachedPublic,null);first.close();next.close();
});
test('hidden page disconnects the stream and returning reconnects without polling',()=>{
 const previous=globalThis.document;const doc=new EventTarget();doc.hidden=false;globalThis.document=doc;let opened=0,closed=0;
 try{const client=new EventsClient({storage:null,source:()=>{opened++;return {close(){closed++;}};}});const off=client.subscribe(()=>{});assert.equal(opened,1);doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));assert.equal(closed,1);doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));assert.equal(opened,2);off();client.close();}finally{if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
test('switching Events to another market tab and back reopens the correct single stream',()=>{
 const previous=globalThis.EventSource;let opened=0,off=0,legacy=0,legacyClosed=0;globalThis.EventSource=class{constructor(){legacy++;}close(){legacyClosed++;}};
 try{const access=new AbortController(),service=new AppMarketService({session:{identity:{binding:{address:A}},actionSignal:access.signal},eventsClient:{subscribe(){opened++;return()=>off++;},close(){}}});service.eventsView(true);service.eventsView(true);assert.equal(opened,1);service.eventsView(false,true);assert.equal(off,1);assert.equal(legacy,1);service.eventsView(true);assert.equal(opened,2);assert.equal(legacyClosed,1);service.close();assert.equal(off,2);}finally{if(previous===undefined)delete globalThis.EventSource;else globalThis.EventSource=previous;}
});

test('locking drops a late authenticated read and cannot repopulate the next session memo',async()=>{
 let finish,attempts=0;const client=new EventsClient({archive:{marketRead:()=>{attempts++;return new Promise(resolve=>finish=resolve);}}});
 const old=client.read('catalog');client.close();finish({valueVersion:'old',value:['private-old']});await assert.rejects(old,/EVENTS_CLOSED/);
 const next=client.read('catalog');assert.equal(attempts,2);finish({valueVersion:'new',value:[]});assert.deepEqual((await next).value,[]);client.close();
});
test('fallback check every 30 s only while visible; a changed marker refreshes subscribers and drops stale reads',async()=>{
 const previous=globalThis.document;const doc=new EventTarget();doc.hidden=false;globalThis.document=doc;
 const realSet=globalThis.setInterval,realClear=globalThis.clearInterval;const timers=new Map();let id=0;globalThis.setInterval=(fn,ms)=>{timers.set(++id,{fn,ms});return id;};globalThis.clearInterval=t=>timers.delete(t);
 try{let marker=REV,calls=0;const archive={marketRead:async action=>{calls++;assert.equal(action,'marker');return {version:1,revision:marker};}};
  const client=new EventsClient({storage:null,archive,source:()=>({close(){}})}),seen=[];const off=client.subscribe(s=>seen.push(s));
  assert.equal([...timers.values()].filter(t=>t.ms===30000).length,1,'one fallback timer');
  await client.check();assert.equal(seen.filter(s=>s.changed).length,1);await client.check();assert.equal(seen.filter(s=>s.changed).length,1,'same revision: no refresh');
  marker='b'.repeat(64);await [...timers.values()].find(t=>t.ms===30000).fn();assert.equal(seen.filter(s=>s.changed).length,2);assert.equal(client.revision,marker);
  doc.hidden=true;doc.dispatchEvent(new Event('visibilitychange'));assert.equal([...timers.values()].filter(t=>t.ms===30000).length,0,'hidden tab never checks');const n=calls;await client.check();assert.equal(calls,n);
  doc.hidden=false;doc.dispatchEvent(new Event('visibilitychange'));assert.equal([...timers.values()].filter(t=>t.ms===30000).length,1);
  off();assert.equal([...timers.values()].filter(t=>t.ms===30000).length,0,'no listeners: no timer');client.close();
 }finally{globalThis.setInterval=realSet;globalThis.clearInterval=realClear;if(previous===undefined)delete globalThis.document;else globalThis.document=previous;}
});
test('after an own action the client re-checks at 1, 3, 6, 12, 20 s and stops once the market changed',async()=>{
 const realSet=globalThis.setTimeout,realClear=globalThis.clearTimeout;const pending=new Map();let id=0;globalThis.setTimeout=(fn,ms)=>{pending.set(++id,{fn,ms});return id;};globalThis.clearTimeout=t=>pending.delete(t);
 try{let marker=REV,calls=0;const archive={marketRead:async()=>{calls++;return {version:1,revision:marker};}};const client=new EventsClient({storage:null,archive,source:()=>({close(){}})});const seen=[];client.subscribe(s=>seen.push(s));await client.check();calls=0;
  client.expectChange();assert.deepEqual([...pending.values()].map(t=>t.ms),[1000,3000,6000,12000,20000]);
  const run=async ms=>{const [k,t]=[...pending.entries()].find(([,t])=>t.ms===ms);pending.delete(k);t.fn();await new Promise(r=>realSet(r,0));};
  await run(1000);assert.equal(calls,1);marker='c'.repeat(64);await run(3000);assert.equal(calls,2);assert.equal(seen.filter(s=>s.changed).length,2);
  await run(6000);assert.equal(calls,2,'changed: remaining checks cancelled');assert.equal(pending.size,0);client.close();
 }finally{globalThis.setTimeout=realSet;globalThis.clearTimeout=realClear;}
});
test('every market write triggers the post-action refresh, even when the write fails',async()=>{
 const access=new AbortController();let expected=0;const service=new AppMarketService({session:{identity:{binding:{address:A}},actionSignal:access.signal},eventsClient:{expectChange(){expected++;},subscribe(){return()=>{};},close(){}}});
 await assert.rejects(service.invoke('submit_listing_action',{password:'x'}));assert.equal(expected,1);service.close();
});
test('market account copy: verified by sha256, cached per revision, tampered copy rejected',async()=>{
 const {createHash}=await import('node:crypto');const boc='te6ccgEC'+'A'.repeat(500),rev=createHash('sha256').update(boc).digest('hex');let calls=0,urls=[],tamper=false;
 const client=new EventsClient({storage:null,fetchImpl:async url=>{calls++;urls.push(url);return new Response(JSON.stringify({version:1,revision:rev,boc:tamper?boc+'X':boc}));}});
 const a=await client.account();assert.deepEqual(a,{revision:rev,boc});await client.account();assert.equal(calls,2,'no revision known yet: asks for latest each time');
 tamper=true;const fresh=new EventsClient({storage:null,fetchImpl:async()=>new Response(JSON.stringify({version:1,revision:rev,boc:boc+'X'}))});await assert.rejects(fresh.account(),/EVENTS_PROOF/);
 client.close();fresh.close();
});
test('expectAll refreshes every open market client (used after AI agent market actions)',()=>{
 const realSet=globalThis.setTimeout,realClear=globalThis.clearTimeout;let scheduled=0;globalThis.setTimeout=()=>++scheduled;globalThis.clearTimeout=()=>{};
 try{EventsClient.expectAll();const before=scheduled;const a=new EventsClient({storage:null}),b=new EventsClient({storage:null}),c=new EventsClient({storage:null});c.close();scheduled=0;EventsClient.expectAll();assert.equal(scheduled-before,10,'two more open clients × five checks; a closed one is skipped');a.close();b.close();}
 finally{globalThis.setTimeout=realSet;globalThis.clearTimeout=realClear;}
});
test('Profile «my bets» is computed in the browser from the verified copy; falls back to the server read',async()=>{
 const access=new AbortController(),calls=[];let accountFails=false;
 const eventsClient={account:async()=>{if(accountFails)throw Error('EVENTS_UNAVAILABLE');return {revision:REV,boc:'boc'};},read:async(action,args)=>{calls.push('server:'+args.view);return {version:1,revision:'b'.repeat(64),value:{wallet:A,events:[],positions:[]}};},subscribe(){return()=>{};},close(){}};
 const chain={call:async v=>{calls.push('local:'+v.view+':'+v.account);return {wallet:v.wallet,events:[],positions:[]};}};
 const service=new AppMarketService({session:{identity:{name:'S',binding:{address:A}},actionSignal:access.signal},chain,eventsClient});
 const local=await service.invoke('get_web_profile',{view:'personal',beforeId:null,limit:20});assert.equal(local.revision,REV);assert.equal(local.address,A);assert.deepEqual(calls,['local:personal:boc']);
 accountFails=true;const remote=await service.invoke('get_web_profile',{view:'personal',beforeId:null,limit:20});assert.equal(remote.revision,'b'.repeat(64));assert.equal(calls.at(-1),'server:personal');
 await service.invoke('get_web_profile',{view:'summary'});assert.equal(calls.at(-1),'server:summary','summary stays on the server');service.close();
});
