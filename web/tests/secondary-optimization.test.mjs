import test from 'node:test';import assert from 'node:assert/strict';import {readFile}from'node:fs/promises';
import {AppMarketService,appMarketOutcome}from'../src/core/app-market-service.js';import {createMarketEventsModel}from'../server/market-events-model.mjs';
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),PM='0:'+'c'.repeat(64);
function fixture({token=1,price='1234567890',action='create',change={}}={}){
 let sends=0,checks=0;const access=new AbortController(),session={identity:{name:'Synthetic_1',binding:{address:A}},actionSignal:access.signal};const quote={event_id:73,bet_id:101,action,bet_token:token,current_price:action==='create'?'0':'100',fee:action==='create'?'2':'0',fee_recipient:action==='create'?PM:'',sale_percent:2,seller:B,price};
 const review={feeNano:quote.fee,currentPriceNano:quote.current_price,tokenId:token,feeRecipient:quote.fee_recipient,salePercent:2,seller:B,priceNano:price,...change};
 const actions={prepare:async(eventId,request)=>{assert.equal(eventId,'73');assert.equal(request.selection.betId,'101');if(action!=='purchase')assert.equal(request.selection.priceNano,action==='cancel'?'0':price);return review;},submit:async()=>{sends++;return {record:{kind:'secondary_trade',entry:{event_id:'73',outcome:action==='purchase'?'bought':'changed',secondary:{action,bet_id:'101',price_nano:action==='cancel'?'0':price}}}};},recheck:async row=>{checks++;return row;}};
 const service=new AppMarketService({session,actions,reader:{overview:()=>assert.fail('unneeded balance')},account:()=>assert.fail('unneeded PM5 read')});return {service,quote,access,get sends(){return sends;},get checks(){return checks;}};
}
test('listing create/edit/cancel preserve exact minimal token units once, including beyond safe JS integers',async()=>{
 for(const token of [1,2,3])for(const action of ['create','edit','cancel'])for(const price of ['1','9007199254740993']){
  const f=fixture({token,action,price}),args={password:'SyntheticOnly1',quote:f.quote,price:action==='cancel'?'0':price};const out=await f.service.invoke('submit_listing_action',args);assert.equal(f.sends,1);assert.equal(args.password,'');assert.equal(out.state,'listing_changed');assert.equal(out.price,action==='cancel'?'0':price);
 }
});
test('the purchase payload used by the copied app screen reaches the fresh-quote adapter and binds recipient, price and commission',async()=>{
 const f=fixture({action:'purchase',price:'1',change:{feeRecipient:PM}});f.quote.fee_recipient=PM;
 const args={password:'SyntheticOnly1',eventId:73,quote:f.quote,betId:101,priceNacklNano:'1',betToken:1,seller:B,salePercent:2,feeRecipient:PM};assert.equal((await f.service.invoke('buy_secondary_listing',args)).state,'position_bought');assert.equal(f.sends,1);assert.equal(args.password,'');
 for(const change of [{priceNano:'2'},{seller:PM},{salePercent:3},{feeRecipient:B}]){const g=fixture({action:'purchase',price:'1',change:{feeRecipient:PM,...change}});g.quote.fee_recipient=PM;await assert.rejects(g.service.invoke('buy_secondary_listing',{password:'SyntheticOnly1',eventId:73,quote:g.quote}),/MARKET_REVIEW_CHANGED/);assert.equal(g.sends,0);}
 const screen=await readFile(new URL('../src/generated/app/utils/secondary-purchase.js',import.meta.url),'utf8');assert.match(screen,/quote: captured, betId: captured.bet_id/);
});
test('unconfirmed secondary submission remains pending, is looked up several times and never signed again',async()=>{
 const c=new AbortController(),entry={event_id:'73',message_id:'d'.repeat(64),outcome:'pending'},record={kind:'secondary_trade',entry};let sends=0,checks=0;
 const service=new AppMarketService({session:{identity:{binding:{address:A}},actionSignal:c.signal},actions:{prepare:async()=>({feeNano:'0',currentPriceNano:'100',tokenId:1,feeRecipient:'',salePercent:0}),submit:async()=>{sends++;return {record};},recheck:async()=>{checks++;return record;}}});
 await assert.rejects(service.invoke('submit_listing_action',{password:'SyntheticOnly1',quote:{action:'cancel',event_id:73,bet_id:101,bet_token:1,current_price:'100',fee:'0',fee_recipient:'',sale_percent:0},price:'0'}),/CREATE_PENDING/);assert.equal(sends,1);assert.equal(checks,6);
 assert.equal(appMarketOutcome({kind:'secondary_trade',entry:{event_id:'73',outcome:'refunded',secondary:{action:'create',bet_id:'101',fee_nano:'2'}}}).state,'listing_refunded');
});
test('server secondary pages reuse one PM5 snapshot, original native DTOs and signed-in wallet scope',async()=>{
 const snapshot=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account;let reads=0;const model=createMarketEventsModel({readAccount:async()=>{reads++;return snapshot;}});
 try{
  const listings=await model.scoped(A,'secondary',{view:'listings',offset:0,indexRevision:null,limit:20});assert.ok(Array.isArray(listings.value.page.listings));assert.ok(listings.value.names);
  const own=await model.scoped(A,'secondary',{view:'positions',sold:false,before:null,historyTotal:null,limit:20});assert.equal(own.value.page.wallet,A);assert.equal(own.value.page.sold,false);assert.equal(reads,1);
  await assert.rejects(model.scoped(A,'secondary',{view:'positions',sold:'false',before:null,historyTotal:null,limit:20}),/EVENTS_SECONDARY/);
  await assert.rejects(model.scoped(A,'secondary',{view:'listings',offset:0,indexRevision:null,limit:500}),/EVENTS_SECONDARY/);
 }finally{model.close();}
});
