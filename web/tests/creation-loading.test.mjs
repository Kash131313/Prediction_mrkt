import test from 'node:test';import assert from 'node:assert/strict';import {readFile}from'node:fs/promises';
import {createMarketEventsModel}from'../server/market-events-model.mjs';import {AppMarketService}from'../src/core/app-market-service.js';
const A='0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77',B='0:'+'b'.repeat(64);
test('creation options for all three currencies reuse the server snapshot and authenticated owner',async()=>{
 let reads=0;const account=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account,model=createMarketEventsModel({readAccount:async()=>{reads++;return account;}});
 try{
  const out=await model.scoped(A,'creation',{view:'options',tokens:[1,2,3],privateMode:false,wantsFee:true});assert.equal(out.wallet,A);assert.deepEqual(out.value.quotes.map(q=>q.bet_token),[1,2,3]);assert.ok(out.value.quotes.every(q=>q.wallet===A));
  const privateQuote=await model.scoped(A,'creation',{view:'options',tokens:[3],privateMode:true,wantsFee:false});assert.equal(privateQuote.value.quotes.length,1);assert.equal(privateQuote.value.quotes[0].is_private,true);assert.equal(privateQuote.value.quotes[0].creator_percent,0);
  const access=await model.scoped(A,'creation',{view:'access'});assert.equal(typeof access.value.permanent,'boolean');assert.equal(reads,1);
  for(const args of [{tokens:[1,1],privateMode:false,wantsFee:true},{tokens:[4],privateMode:false,wantsFee:true},{tokens:[1,2],privateMode:true,wantsFee:false},{tokens:[1],privateMode:true,wantsFee:true},{tokens:[1],privateMode:'false',wantsFee:true}])await assert.rejects(model.scoped(A,'creation',{view:'options',...args}),/EVENTS_CREATION/);
 }finally{model.close();}
});
function session(){return {identity:{name:'Synthetic_1',publicKey:'a'.repeat(64),binding:{address:A,kind:'existing'}},actionSignal:new AbortController().signal};}
test('creation initial identity and options never load a balance or direct PM5 state',async()=>{
 let reads=0;const service=new AppMarketService({session:session(),reader:{overview:()=>assert.fail('unneeded balance')},account:()=>assert.fail('unneeded chain read'),eventsClient:{read:async(action,args)=>{reads++;assert.equal(action,'creation');return {value:{quotes:args.tokens}};}}});
 assert.equal((await service.invoke('get_wallet_info',{_webCreation:true})).address,A);assert.deepEqual(await service.invoke('get_web_creation',{tokens:[1,3],privateMode:false,wantsFee:true,wallet:B}),{quotes:[1,3]});assert.equal(reads,1);
});
test('a newer option request aborts the previous creation read without affecting a successful successor',async()=>{
 let firstSignal,started;const entered=new Promise(resolve=>{started=resolve;});const service=new AppMarketService({session:session(),eventsClient:{read:async(action,args,{signal})=>{if(args.tokens[0]===1){firstSignal=signal;started();await new Promise((resolve,reject)=>signal.addEventListener('abort',()=>reject(Error('CANCELLED')),{once:true}));}return {value:{quotes:args.tokens}};}}});
 const old=service.invoke('get_web_creation',{tokens:[1],privateMode:false,wantsFee:true});const rejected=assert.rejects(old,/CANCELLED/);await entered;assert.deepEqual(await service.invoke('get_web_creation',{tokens:[2],privateMode:false,wantsFee:true}),{quotes:[2]});await rejected;assert.ok(firstSignal.aborted);
});
test('review reads one fresh PM5 and owned wallet concurrently and decodes every currency from the same state',async()=>{
 let release;const wallet=new Promise(resolve=>{release=resolve;});let accounts=0,balances=0;const calls=[];
 const service=new AppMarketService({session:session(),reader:{snapshot:async()=>{balances++;return wallet;}},account:async()=>{accounts++;return 'fresh';},chain:{call:async request=>{assert.equal(request.account,'fresh');assert.equal(request.wallet,A);calls.push(request.token);return {bet_token:request.token};}}});
 const flight=service.invoke('get_web_creation_review',{tokens:[1,2,3],privateMode:false,wantsFee:true});assert.equal(accounts,1);assert.equal(balances,1);release({balances:{nackl:'10',shell:'20',usdc:'30'}});const out=await flight;assert.deepEqual(calls,[1,2,3]);assert.equal(out.balances.token_balances_nano[3],'30');assert.equal(accounts,1);assert.equal(balances,1);
});
