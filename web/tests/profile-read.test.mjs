import test from 'node:test';import assert from 'node:assert/strict';import {readFile}from'node:fs/promises';
import {readProfile}from'../src/core/profile-read.js';import {createMarketEventsModel}from'../server/market-events-model.mjs';import {AppMarketService}from'../src/core/app-market-service.js';
const A='0:07b4a18b45654ff40f57caec127b4672aed218418944589bcb3edd43ef015b00',B='0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77';
test('profile retries exactly seven times at 500ms on transient failures, never authentication or proof failures',async()=>{
 let calls=0;const pauses=[];assert.equal(await readProfile(async()=>{if(++calls<8)throw Error('EVENTS_UNAVAILABLE');return 'ok';},{pause:async ms=>pauses.push(ms)}),'ok');assert.equal(calls,8);assert.deepEqual(pauses,Array(7).fill(500));
 for(const code of ['ARCHIVE_AUTH_REQUIRED','ARCHIVE_PROOF','EVENTS_RESPONSE','MARKET_PRIVATE']){calls=0;await assert.rejects(readProfile(async()=>{calls++;throw Error(code);},{pause:async()=>assert.fail('unexpected retry')}),new RegExp(code));assert.equal(calls,1);}
 calls=0;await assert.rejects(readProfile(async()=>{calls++;throw Error('ARCHIVE_NETWORK');},{pause:async()=>{}}),/ARCHIVE_NETWORK/);assert.equal(calls,8);
});
test('profile abort prevents another read and another retry',async()=>{const c=new AbortController();let calls=0;await assert.rejects(readProfile(async()=>{calls++;throw Error('EVENTS_UNAVAILABLE');},{signal:c.signal,pause:async()=>{c.abort();}}));assert.equal(calls,1);});
test('real profile summary, pages and invitations use the single prepared PM5 snapshot and wallet ownership',async()=>{
 const account=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account;let reads=0;
 const model=createMarketEventsModel({readAccount:async()=>{reads++;return account;}});
 try{
  const summary=await model.scoped(A,'profile',{view:'summary'});assert.equal(summary.wallet,A);assert.ok(Number(summary.value.stats.reputation)>=0);assert.deepEqual(summary.value.configs.map(x=>x.key),[15,24,25,68]);
  const personal=await model.scoped(A,'profile',{view:'personal',before:null,limit:20});assert.equal(personal.wallet,A);assert.equal(personal.value.wallet,A);assert.ok(Array.isArray(personal.value.positions));assert.ok(personal.value.events.length<=20);
  const invitations=await model.scoped(A,'profile',{view:'invitations'});assert.ok(Array.isArray(invitations.value));
  const foreign=await model.scoped(B,'profile',{view:'personal',before:null,limit:20});assert.equal(foreign.value.wallet,B);assert.equal(reads,1);
  await assert.rejects(model.scoped(A,'profile',{view:'personal',before:null,limit:500}),/EVENTS_PROFILE/);await assert.rejects(model.scoped(A,'profile',{view:'history'}),/EVENTS_PROFILE/);
 }finally{model.close();}
});
test('profile adapter never loads a wallet balance or a direct PM5 snapshot and uses the signed-in identity',async()=>{
 const c=new AbortController(),session={identity:{name:'Synthetic_1',binding:{address:A}},actionSignal:c.signal};let requests=0;
 const service=new AppMarketService({session,reader:{overview:()=>assert.fail('balance read')},account:()=>assert.fail('direct PM5 read'),eventsClient:{read:async(action,args)=>{requests++;assert.equal(action,'profile');return {wallet:A,revision:'a'.repeat(64),value:{view:args.view}};}}});
 const out=await service.invoke('get_web_profile',{view:'summary',address:B,wallet:B});assert.equal(out.address,A);assert.equal(out.name,'Synthetic_1');assert.equal(requests,1);c.abort();await assert.rejects(service.invoke('get_web_profile',{view:'summary'}));assert.equal(requests,1);
});
