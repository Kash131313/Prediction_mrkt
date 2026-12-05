import test from 'node:test';import assert from 'node:assert/strict';
import {createMarketEventsModel,workerReader} from '../server/market-events-model.mjs';
import {fetchEventsAccount,fetchEventsMarker,EVENTS_ENDPOINT} from '../src/core/events-network.js';
import {CONFIG} from '../src/config.js';
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64);
const built={catalog:{events:[],thresholds:{bronze:400,silver:600,gold:800}},counts:{}};
test('BK read retries the primary only, seven retries, and never retries a different error',async()=>{
 let requests=0;const waits=[];const fetchImpl=async url=>{assert.equal(url,EVENTS_ENDPOINT);requests++;return Response.json(requests<8?{errors:[{message:'All BK API endpoints failed'}]}:{data:{blockchain:{account:{info:{boc:'public-boc'}}}}});};
 assert.equal(await fetchEventsAccount(CONFIG.market,{fetchImpl,pause:async ms=>waits.push(ms)}),'public-boc');assert.equal(requests,8);assert.deepEqual(waits,Array(7).fill(500));
 requests=0;await assert.rejects(fetchEventsAccount(CONFIG.market,{fetchImpl:async()=>{requests++;return Response.json({errors:[{message:'Unknown field'}]});},pause:async()=>{throw Error('must not retry');}}),/EVENTS_QUERY/);assert.equal(requests,1);
});
test('100 simultaneous readers and stream subscribers share one load and one preparation',async()=>{
 let reads=0,prepares=0,time=100000,marker='a';const model=createMarketEventsModel({readAccount:async()=>{reads++;await new Promise(r=>setTimeout(r,10));return 'account-'+marker;},readMarker:async()=>marker,reader:{call:async()=>{prepares++;return built;}},now:()=>time});
 const received=Array.from({length:100},()=>[]),offs=received.map(rows=>model.subscribe(x=>rows.push(x)));
 await Promise.all(Array.from({length:100},()=>model.publicRead()));assert.equal(reads,1);assert.equal(prepares,1);assert.ok(received.every(x=>x.some(y=>y.revision)));
 time+=3000;await model.update();assert.equal(reads,1);marker='b';time+=3000;await model.update();assert.equal(reads,2);assert.equal(prepares,2);offs.forEach(off=>off());model.close();
});
test('failed update preserves the last snapshot and retries the uncommitted marker later',async()=>{
 let bad=false,marker='a',time=100000;const model=createMarketEventsModel({now:()=>time,readMarker:async()=>marker,readAccount:async()=>{if(bad)throw Error('EVENTS_BK_UNAVAILABLE');return marker;},reader:{call:async()=>built}});
 const first=await model.publicRead();bad=true;marker='b';time+=3000;await assert.rejects(model.update());assert.equal(model.status().revision,first.revision);assert.equal(model.status().fresh,false);
 bad=false;time+=3000;await model.update();assert.notEqual(model.status().revision,first.revision);assert.equal(model.status().fresh,true);model.close();
});
test('wallet-scoped memo never shares private output between users',async()=>{
 const calls=[];const model=createMarketEventsModel({readAccount:async()=> 'account',reader:{call:async q=>{if(q.op==='prepare')return built;calls.push(q);return q.wallet;}}});
 assert.equal((await model.scoped(A,'catalog')).value,A);assert.equal((await model.scoped(B,'catalog')).value,B);await model.scoped(A,'catalog');assert.equal(calls.length,2);await assert.rejects(model.scoped('arbitrary','catalog'),/EVENTS_WALLET/);model.close();
});
test('real WASM reader builds public cards without exposing unpublished private events',async()=>{
 const {readFile}=await import('node:fs/promises');const account=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account;
 const reader=workerReader();try{const view=await reader.call({op:'prepare',account,now:Math.floor(Date.now()/1000)});const event=view.catalog.events.find(x=>x.id==='13');assert.equal(event.totalPool,'2.08');assert.equal(event.model.creator.name,'Jon');assert.deepEqual(view.counts['13'],{total:6,outcomes:[2,4]});assert.ok(view.catalog.events.every(e=>!e.isPrivate||e.isPublished));assert.equal('account' in view,false);const wallet=event.model._raw.creator;const settlement=await reader.call({op:'settlement',eventId:13,wallet});assert.ok(settlement&&typeof settlement==='object');const claim=await reader.call({op:'claim',eventId:13,wallet});assert.equal(claim.event_id,13);assert.ok(Array.isArray(claim.positions));const ban=await reader.call({op:'ban',wallet});assert.equal(typeof ban.permanent,'boolean');}finally{reader.close();}
});
test('worker failure while rebuilding leaves the last successful snapshot readable',async()=>{
 const {readFile}=await import('node:fs/promises');const account=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account;
 const reader=workerReader();try{await reader.call({op:'prepare',account,now:Math.floor(Date.now()/1000)});await assert.rejects(reader.call({op:'prepare',account:'invalid-boc',now:1}));const event=await reader.call({op:'event',eventId:13});assert.equal(event.id,13);}finally{reader.close();}
});
test('saved private event is readable by its participant only and never enters the guest response',async()=>{
 const {readFile}=await import('node:fs/promises'),{default:init,execute}=await import('../public/sdk/fourall_web_chain.js'),{default:contracts}=await import('../src/generated/contracts.json',{with:{type:'json'}});
 await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});const account=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account;
 const get=(name,input={})=>JSON.parse(execute(JSON.stringify({op:'getter',account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),name,input,now:Math.floor(Date.now()/1000)})));
 const total=Number(get('getTotalEvents').value0);let candidate;for(let id=1;id<=total;id++){const meta=get('getEventMeta',{eventId:String(id)});if(meta.isPrivate&&!meta.isPublished){candidate={id,meta};break;}}
 assert.ok(candidate,'Fixture must include an unpublished private event');const reader=workerReader();try{
  const publicView=await reader.call({op:'prepare',account,now:Math.floor(Date.now()/1000)});assert.ok(!publicView.catalog.events.some(e=>Number(e.id)===candidate.id));await assert.rejects(reader.call({op:'event',eventId:candidate.id,wallet:A}),/MARKET_PRIVATE/);
  const own=await reader.call({op:'event',eventId:candidate.id,wallet:candidate.meta.creator});assert.equal(own.id,candidate.id);assert.equal(own.is_private,true);
  const catalog=await reader.call({op:'catalog',wallet:candidate.meta.creator});assert.ok(catalog.some(e=>e.id===candidate.id));
 }finally{reader.close();}
});
test('a new transaction marker cannot be acknowledged with the previous account snapshot',async()=>{
 let marker='first',account='old',reads=0;const model=createMarketEventsModel({readMarker:async()=>marker,readAccount:async()=>{reads++;return account;},reader:{call:async()=>built}});
 await model.update();marker='second';await model.update();assert.equal(model.status().fresh,false);account='new';await model.update();assert.equal(reads,3);assert.equal(model.status().fresh,true);model.close();
});

test('marker reads use the same primary endpoint and BK retry interval as account reads',async()=>{
 let calls=0;const waits=[];const marker=await fetchEventsMarker(CONFIG.market,{fetchImpl:async(url,options)=>{assert.equal(url,EVENTS_ENDPOINT);assert.match(JSON.parse(options.body).query,/info\s*\{\s*last_trans_lt\s*\}/);calls++;return Response.json(calls===1?{errors:[{message:'All BK API endpoints failed'}]}:{data:{blockchain:{account:{info:{last_trans_lt:'0x10'}}}}});},pause:async ms=>waits.push(ms)});
 assert.equal(marker,'16');assert.equal(calls,2);assert.deepEqual(waits,[500]);
});

test('stale last-good server data remains readable during a marker outage, without replacing it with 503',async()=>{
 let time=100000,bad=false;const model=createMarketEventsModel({now:()=>time,readMarker:async()=>{if(bad)throw Error('EVENTS_BK_UNAVAILABLE');return 'first';},readAccount:async()=> 'same',reader:{call:async q=>q.op==='prepare'?built:[]}});
 const first=await model.publicRead();bad=true;time+=16000;const stale=await model.publicRead();assert.equal(stale.revision,first.revision);assert.equal(stale.fresh,false);assert.deepEqual((await model.scoped(A,'catalog')).value,[]);model.close();
});
test('reads re-check the market every 3 seconds, one shared marker query for any number of wallets',async()=>{
 let markers=0,reads=0,time=100000,marker='a';const model=createMarketEventsModel({readAccount:async()=>{reads++;return 'account-'+marker;},readMarker:async()=>{markers++;return marker;},reader:{call:async()=>built},now:()=>time});
 await model.publicRead();assert.equal(reads,1);const before=markers;
 time+=2000;await Promise.all(Array.from({length:500},()=>model.scoped(A,'marker')));assert.equal(markers,before,'within 3 s no network at all');
 marker='b';time+=1500;const out=await Promise.all(Array.from({length:500},(_,i)=>model.scoped(i%2?A:B,'marker')));
 assert.equal(markers,before+1,'500 wallets share one marker query');assert.equal(reads,2);assert.ok(out.every(x=>x.revision===out[0].revision));
 time+=3000;await model.publicRead();assert.equal(markers,before+2);assert.equal(reads,2,'unchanged market is not re-read');model.close();
});
test('server hands out the market account copy whose revision is its sha256',async()=>{
 const {createHash}=await import('node:crypto');let marker='a';const model=createMarketEventsModel({readAccount:async()=>'account-'+marker,readMarker:async()=>marker,reader:{call:async()=>built},now:()=>100000});
 const out=await model.accountRead();assert.equal(out.boc,'account-a');assert.equal(out.revision,createHash('sha256').update('account-a').digest('hex'));model.close();
});
