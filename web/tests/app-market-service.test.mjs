import test from 'node:test';
import assert from 'node:assert/strict';
import {AppMarketService,appMarketOutcome} from '../src/core/app-market-service.js';
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64);
function fixture({get=async()=>({}),call=async()=>({}),actions={},reader={overview:async()=>({state:'active',balances:{nackl:'1000000000',shell:'2000000000',usdc:'3000000',vmshell:'4000000000'}})}}={}){
 const access=new AbortController(),identity={name:'Synthetic_1',publicKey:'d'.repeat(64),binding:{address:A}},session={identity,actionSignal:access.signal};
 const requests=[];const chain={call:async(request,options)=>{requests.push(request);return call(request,options);}};
 const service=new AppMarketService({session,reader,chain,actions,account:async()=> 'synthetic-snapshot',snapshot:()=>({get}),onAuthorized:()=>{},now:()=>100000});return {access,session,service,requests};
}
test('App catalog runs the original native read operation against one account and bounded page',async()=>{
 const page={events:[],has_more:false,next_before:null};const f=fixture({call:async request=>{assert.equal(request.op,'nativeMarketRead');assert.equal(request.view,'events');assert.equal(request.account,'synthetic-snapshot');assert.equal(request.limit,20);assert.equal(request.wallet,A);return page;}});
 assert.deepEqual(await f.service.invoke('get_market_events_page',{beforeId:null,limit:20}),page);await assert.rejects(f.service.invoke('get_market_events_page',{limit:500}),/MARKET_ARGUMENT/);
});
test('private event text is not read for a foreign wallet',async()=>{
 const f=fixture({get:async()=>({isPrivate:true,isPublished:false,creator:B,opponent:C})});await assert.rejects(f.service.invoke('get_market_event',{eventId:7}),/MARKET_PRIVATE/);assert.equal(f.requests.length,0);
});
test('balance/own-position reads stay in the authenticated wallet scope',async()=>{
 const f=fixture();await assert.rejects(f.service.invoke('get_wallet_balances',{address:B}),/MARKET_REVIEW_CHANGED/);await assert.rejects(f.service.invoke('get_my_bet',{bettorAddress:B,eventId:7,outcomeIndex:1}),/MARKET_REVIEW_CHANGED/);
 const value=await f.service.invoke('get_wallet_balances',{address:A});assert.equal(value.usdc,'3');assert.equal(value.token_balances_nano[3],'3000000');assert.equal((await f.service.invoke('get_wallet_info')).deployed,true);
 const inactive=fixture({reader:{overview:async()=>({state:'unregistered'})}});assert.equal((await inactive.service.invoke('get_wallet_info')).deployed,false);await assert.rejects(inactive.service.invoke('get_wallet_balances',{address:A}),/WALLET_INACTIVE/);
});
test('wallet created on the site counts as active in profile, secondary and creation once the network says so',async()=>{
 for(const mode of ['_webProfile','_webSecondary','_webCreation']){
  let reads=0;const f=fixture({reader:{overview:async()=>{reads++;return {state:'active'};}}});f.session.identity.binding.kind='new';
  assert.equal((await f.service.invoke('get_wallet_info',{[mode]:true})).deployed,true);assert.equal((await f.service.invoke('get_wallet_info',{[mode]:true})).deployed,true);assert.equal(reads,1);
  const fresh=fixture({reader:{overview:async()=>({state:'unregistered'})}});fresh.session.identity.binding.kind='new';
  assert.equal((await fresh.service.invoke('get_wallet_info',{[mode]:true})).deployed,false);
  let restoredReads=0;const restored=fixture({reader:{overview:async()=>{restoredReads++;return {state:'unregistered'};}}});restored.session.identity.binding.kind='existing';
  assert.equal((await restored.service.invoke('get_wallet_info',{[mode]:true})).deployed,true);assert.equal(restoredReads,0);
 }
});
test('wallet change cancels an otherwise successful native read result',async()=>{
 let finish;const delayed=new Promise(resolve=>finish=resolve),f=fixture({call:()=>delayed});const request=f.service.invoke('get_market_events_page',{limit:20});await new Promise(resolve=>setImmediate(resolve));f.access.abort();finish({events:[],has_more:false,next_before:null});await assert.rejects(request);
});
test('changed cancellation mode cannot sign and the transient input password is cleared',async()=>{
 let sent=0;const f=fixture({actions:{prepare:async()=>({expectedMode:3}),submit:async()=>sent++}}),args={password:'SyntheticOnly1',eventId:7,expectedRefundMode:4};await assert.rejects(f.service.invoke('cancel_event',args),/MARKET_REVIEW_CHANGED/);assert.equal(args.password,'');assert.equal(sent,0);
});
test('a confirmed result comes only from the persisted proof record, pending remains pending',()=>{
 assert.deepEqual(appMarketOutcome({kind:'public_bet',entry:{event_id:'7',outcome:'accepted',bet:{bet_id:'25'}}}),{state:'bet_placed',bet_id:25});
 assert.deepEqual(appMarketOutcome({kind:'position_claim',entry:{event_id:'7',outcome:'credited',claim:{amount_nano:'123'}}}),{state:'payout_received',event_id:7,amount:'123'});
 assert.deepEqual(appMarketOutcome({kind:'event_timeout',entry:{event_id:'7',outcome:'cancelled',timeout:{refund_mode:2}}}),{state:'timeout_applied',event_id:7,refund_mode:2});
 assert.deepEqual(appMarketOutcome({kind:'public_bet',entry:{event_id:'7',outcome:'pending'}}),{state:'pending'});
 assert.throws(()=>appMarketOutcome({kind:'public_bet',entry:{event_id:'7',outcome:'delivered',bet:{bet_id:'25'}}}),/MARKET_OUTCOME_INVALID/);
});
test('recovery checks existing requests without resubmitting or turning uncertainty into success',async()=>{
 let submits=0,checks=0;const record={kind:'public_bet',entry:{event_id:'7',message_id:'e'.repeat(64),outcome:'pending'}};
 const f=fixture({actions:{state:async()=>({records:[record]}),recheck:async()=>{checks++;return record;},submit:async()=>{submits++;}}});const rows=await f.service.invoke('recheck_market_operations');assert.equal(rows[0].outcome.state,'pending');assert.equal(checks,1);assert.equal(submits,0);
});
test('no caller-selected command or target is accepted by the app bridge',async()=>{const f=fixture();await assert.rejects(f.service.invoke('execute_arbitrary',{address:B}),/WEB_COMMAND_NOT_CONNECTED/);});
test('completed messenger registration cannot block market recovery',async()=>{const f=fixture({actions:{state:async()=>({records:[{kind:'messenger_registration',entry:{event_id:'0',outcome:'registered',message_id:'f'.repeat(64)}}]})}});assert.deepEqual(await f.service.invoke('get_market_operations'),[]);});
test('fee display uses the exact original amounts and rejects unknown actions',async()=>{const f=fixture();assert.deepEqual(await f.service.invoke('estimate_market_action_fee',{action:'place_bet',eventId:7}),{vmshell_nano:'1000000',shell_fee_nano:'0',nackl_fee_nano:'0'});await assert.rejects(f.service.invoke('estimate_market_action_fee',{action:'unknown',eventId:7}),/MARKET_ARGUMENT/);});
test('the frame receives only fixed/sanitized errors and retains pending/refund semantics',async()=>{const {appMarketError}=await import('../src/core/app-market-commands.js');assert.match(appMarketError(Error('MARKET_PENDING')),/^\[CREATE_PENDING\]/);assert.match(appMarketError(Error('MARKET_REFUNDED')),/^\[BET_REFUNDED\]/);assert.equal(appMarketError(Error('WALLET_DECRYPT_FAILED')),'Неверный пароль или повреждены данные кошелька');assert.equal(appMarketError(Error('unknown SDK internal password SyntheticOnly1')),'MARKET_READ_FAILED');});
