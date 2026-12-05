import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';
import {createMarketEventsModel} from '../server/market-events-model.mjs';
const require=createRequire(new URL('../../media-server/server.js',import.meta.url)),express=require('express'),{installMarketEventsApi}=require('./market-events-api');
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64);
test('100 HTTP readers and 100 SSE connections share the upstream; private identity comes from auth only',async()=>{
 let reads=0,prepares=0,markers=0;const model=createMarketEventsModel({intervalMs:20,readMarker:async()=>{markers++;return 'first';},readAccount:async()=>{reads++;await new Promise(r=>setTimeout(r,30));return 'snapshot';},reader:{call:async r=>{if(r.op==='prepare'){prepares++;return {catalog:{events:[],thresholds:{}},counts:{}};}return [{id:r.wallet===A?1:2,owner:r.wallet}];}}});
 const app=express();installMarketEventsApi({app,getModel:async()=>model,authorize:req=>{if(req.get('Authorization')!=='Bearer synthetic-owner-a')throw Object.assign(Error('AUTH'),{status:401});return 'd'.repeat(64)+'::'+A.slice(2);}});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/api/market/read/v1',streams=[];
 try{
  const responses=await Promise.all(Array.from({length:100},()=>fetch(url+'/events')));const payloads=await Promise.all(responses.map(r=>r.json()));assert.ok(responses.every(r=>r.ok));assert.ok(payloads.every(r=>r.revision===payloads[0].revision));assert.equal(reads,1);assert.equal(prepares,1);
  const noChange=await fetch(url+'/events',{headers:{'If-None-Match':responses[0].headers.get('etag')}});assert.equal(noChange.status,304);assert.equal(reads,1);
  await Promise.all(Array.from({length:100},async()=>{const controller=new AbortController();streams.push(controller);const response=await fetch(url+'/stream',{signal:controller.signal});assert.equal(response.headers.get('content-type').split(';')[0],'text/event-stream');const reader=response.body.getReader();const {value}=await reader.read();assert.match(new TextDecoder().decode(value),/revision/);}));assert.equal(reads,1);await new Promise(r=>setTimeout(r,60));assert.ok(markers>1,'Watcher must stay subscribed until the response connection closes');
  const denied=await fetch(url+'/private',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'catalog',wallet:A})});assert.equal(denied.status,401);
  const own=await fetch(url+'/private',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer synthetic-owner-a'},body:JSON.stringify({action:'catalog',wallet:B})});const value=await own.json();assert.equal(value.wallet,A);assert.equal(value.value[0].owner,A);const unchanged=await fetch(url+'/private',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer synthetic-owner-a'},body:JSON.stringify({action:'catalog',ifVersion:value.valueVersion})});const compact=await unchanged.json();assert.equal(compact.notModified,true);assert.equal('value' in compact,false);
 }finally{streams.forEach(c=>c.abort());model.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('existing signed archive capability authenticates the Events client end to end; locking revokes local access',async()=>{
 const {createFinancialArchive}=require('./financial-archive');
 const {readFile}=await import('node:fs/promises'),{default:init,execute}=await import('../public/sdk/fourall_web_chain.js'),{FinancialArchive}=await import('../src/core/financial-archive.js'),{publicKey}=await import('../src/core/wallet-crypto.js'),{CONFIG}=await import('../src/config.js');
 await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
 const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',pub=await publicKey(phrase),access=new AbortController(),session={identity:{name:'Synthetic_1',publicKey:pub,binding:{address:A}},actionSignal:access.signal,withSecret:async(_password,fn)=>fn({phrase},{checkpoint:()=>access.signal.throwIfAborted()})};
 const archive=createFinancialArchive({file:':memory:',origin:CONFIG.api,dapp:CONFIG.dapp,derive:async()=>({address:A,dapp:CONFIG.dapp,walletCodeHash:'c'.repeat(64)})});
 const fixture=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url)));const model=createMarketEventsModel({readAccount:async()=>fixture.account}),app=express();app.use('/api/archive/v1',archive.router);installMarketEventsApi({app,getModel:async()=>model,authorize:req=>archive.authorize(req)});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const base='http://127.0.0.1:'+server.address().port;
 const client=new FinancialArchive({session,chain:{call:async r=>JSON.parse(execute(JSON.stringify(r)))},fetchImpl:function(url,options){assert.equal(this,globalThis,'Browser fetch must be invoked with its Window receiver, including challenge/confirm');return fetch(base+new URL(url).pathname,options);}});
 try{await client.connect('PublicTestPassword1');const value=await client.marketRead('catalog');assert.equal(value.wallet,A);assert.ok(value.value.some(event=>event.id===13));const ban=await client.marketRead('ban');assert.equal(typeof ban.value.permanent,'boolean');const counts=await client.marketRead('counts',{eventId:13});assert.deepEqual(counts.value,{total:6,outcomes:[2,4]});client.clear();access.abort();await assert.rejects(client.marketRead('catalog'));}finally{model.close();server.closeAllConnections();await new Promise(r=>server.close(r));archive.close();}
});
test('profile endpoints require existing authorization and ignore a caller-supplied wallet',async()=>{
 const reader={call:async q=>q.op==='prepare'?{catalog:{events:[]},counts:{}}:{owner:q.wallet,view:q.view}};
 const model=createMarketEventsModel({readAccount:async()=> 'profile-snapshot',reader}),app=express();installMarketEventsApi({app,getModel:async()=>model,authorize:req=>{if(req.get('authorization')!=='Bearer synthetic-profile'){const e=Error('AUTH');e.status=401;throw e;}return 'd'.repeat(64)+'::'+A.slice(2);}});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/api/market/read/v1/private';
 try{
  const request=(body,authorized=true)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(authorized?{Authorization:'Bearer synthetic-profile'}:{})},body:JSON.stringify(body)});
  assert.equal((await request({action:'profile',view:'summary'},false)).status,401);
  const out=await(await request({action:'profile',view:'summary',wallet:B,address:B})).json();assert.equal(out.wallet,A);assert.equal(out.value.owner,A);assert.equal(out.value.view,'summary');
  assert.equal((await request({action:'profile',view:'personal',before:null,limit:500})).status,400);
 }finally{model.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});
test('secondary HTTP reads are authorized, bound to the owner, bounded and return index conflicts without retry ambiguity',async()=>{
 const reader={call:async q=>{if(q.op==='prepare')return {catalog:{events:[]},counts:{}};if(q.offset===20)throw Error('SECONDARY_INDEX_CHANGED');return {wallet:q.wallet};}};
 const model=createMarketEventsModel({readAccount:async()=> 'secondary-snapshot',reader}),app=express();installMarketEventsApi({app,getModel:async()=>model,authorize:req=>{if(req.get('authorization')!=='Bearer synthetic-secondary'){const e=Error('AUTH');e.status=401;throw e;}return 'd'.repeat(64)+'::'+A.slice(2);}});
 const server=app.listen(0,'127.0.0.1');await new Promise(r=>server.once('listening',r));const url='http://127.0.0.1:'+server.address().port+'/api/market/read/v1/private';
 const send=(body,auth=true)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer synthetic-secondary'}:{})},body:JSON.stringify({action:'secondary',view:'listings',offset:0,indexRevision:null,limit:20,wallet:B,...body})});
 try{assert.equal((await send({},false)).status,401);const owner=await(await send({})).json();assert.equal(owner.wallet,A);assert.equal(owner.value.wallet,A);assert.equal((await send({limit:500})).status,400);const conflict=await send({offset:20});assert.equal(conflict.status,409);assert.equal((await conflict.json()).error,'SECONDARY_INDEX_CHANGED');}
 finally{model.close();server.closeAllConnections();await new Promise(r=>server.close(r));}
});

test('creation HTTP batches currency options, rejects malformed selection and binds access to the authenticated owner',async()=>{
 let upstream=0;const model=createMarketEventsModel({readAccount:async()=>{upstream++;return 'creation-snapshot';},reader:{call:async q=>q.op==='prepare'?{catalog:{events:[]},counts:{}}:{owner:q.wallet,tokens:q.tokens,privateMode:q.privateMode,wantsFee:q.wantsFee}}});
 const app=express();installMarketEventsApi({app,getModel:async()=>model,authorize:req=>{if(req.get('authorization')!=='Bearer synthetic-creation')throw Object.assign(Error('AUTH'),{status:401});return 'd'.repeat(64)+'::'+A.slice(2);}});
 const server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const url='http://127.0.0.1:'+server.address().port+'/api/market/read/v1/private';
 try{const request=(body,auth=true)=>fetch(url,{method:'POST',headers:{'Content-Type':'application/json',...(auth?{Authorization:'Bearer synthetic-creation'}:{})},body:JSON.stringify(body)}),body={action:'creation',view:'options',tokens:[1,2,3],privateMode:false,wantsFee:true,wallet:B};
 assert.equal((await request(body,false)).status,401);const out=await(await request(body)).json();assert.equal(out.wallet,A);assert.equal(out.value.owner,A);assert.deepEqual(out.value.tokens,[1,2,3]);assert.equal(out.value.privateMode,false);assert.equal(out.value.wantsFee,true);assert.equal((await request({...body,tokens:[1,1]})).status,400);assert.equal(upstream,1);
 }finally{model.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
