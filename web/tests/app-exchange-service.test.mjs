import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {AppExchangeService,appExchangeError} from '../src/core/app-exchange-service.js';
const fixtures=JSON.parse(await readFile(new URL('fixtures/exchange.json',import.meta.url)));
const entry=fixtures['USDC-NACKL-false'].entry,A=entry.wallet,B='0:'+'b'.repeat(64);
function fixture(overrides={}){
 const access=new AbortController(),session={identity:{name:'Synthetic',publicKey:entry.signer,binding:{address:A}},actionSignal:access.signal},state={records:[],blocked:false},calls=[];
 const exchange={rates:async()=>[],preview:async(draft)=>{calls.push(draft);return {draft};},state:async()=>state,recheck:async()=>{throw Error('UNEXPECTED_RECHECK');},submit:async(review,password)=>{calls.push({review,password});return {record:{kind:'exchange',entry}};},...overrides.exchange};
 const archive={history:async args=>{calls.push(args);return {version:1,wallet:A,records:[],before:null};},exchangePut:async args=>{calls.push(args);return {ok:true};},connect:async()=>({ok:true}),...overrides.archive};
 const service=new AppExchangeService({session,exchange,vault:{operationState:async()=>state},archive,...overrides.service});return {service,session,access,state,calls};
}
test('App preview keeps exact token units and rejects another wallet before reading',async()=>{
 const f=fixture();await f.service.invoke('get_exchange_preview',{expectedWallet:A,fromToken:'USDC',toToken:'NACKL',amountInNano:'1234567'});assert.deepEqual(f.calls,[{from:'USDC',to:'NACKL',amount:'1.234567'}]);
 await assert.rejects(f.service.invoke('get_exchange_preview',{expectedWallet:B,fromToken:'USDC',toToken:'NACKL',amountInNano:'1'}),/WEB_FEATURE_SCOPE/);assert.equal(f.calls.length,1);
});
test('late preview is discarded on lock or replacement of the wallet',async()=>{
 for(const mode of ['lock','replace']){let release;const f=fixture({exchange:{preview:()=>new Promise(r=>release=r)}});const result=f.service.invoke('get_exchange_preview',{expectedWallet:A,fromToken:'USDC',toToken:'NACKL',amountInNano:'1'});if(mode==='lock')f.access.abort();else f.session.identity={...f.session.identity,binding:{address:B}};release({});await assert.rejects(result);}
});
test('App state preserves a pending payment and does not silently clear a cross-feature lock',async()=>{
 const f=fixture();f.state.records=[{kind:'exchange',entry:structuredClone(entry)}];f.state.blocked=true;const pending=await f.service.invoke('get_exchange_operations',{expectedWallet:A});assert.equal(pending.entries[0].outcome,'pending');assert.equal(pending.blocked,true);assert.equal(pending.other_pending,false);
 f.state.records=[{kind:'transfer',entry:{outcome:'pending',signer:entry.signer}}];const other=await f.service.invoke('get_exchange_operations',{expectedWallet:A});assert.equal(other.blocked,true);assert.equal(other.other_pending,true);assert.deepEqual(other.entries,[]);
});
test('quarantine blocks subsequent exchange submission even with an empty journal',async()=>{
 const f=fixture();assert.equal((await f.service.invoke('get_exchange_operations',{expectedWallet:A,quarantine:true})).unidentified,true);
 const args={password:'SyntheticOnly1',reviewed:entry.quote};await assert.rejects(f.service.invoke('exchange_tokens_with_password',args),/EXCHANGE_JOURNAL/);assert.equal('password' in args,false);assert.deepEqual(f.calls,[]);
});
test('App submit forwards the exact reviewed quote to existing guarded signer once',async()=>{
 const f=fixture(),quote={...entry.quote,expires_at:Math.floor(Date.now()/1000)+60},args={password:'SyntheticOnly1',reviewed:quote};
 const result=await f.service.invoke('exchange_tokens_with_password',args);assert.equal(result.outcome,'pending');assert.equal(f.calls.length,1);assert.equal(f.calls[0].review.signer,entry.signer);assert.deepEqual(f.calls[0].review.quote,quote);assert.equal(f.calls[0].review.intent.amount,'1');assert.equal('password' in args,false);
 const bad={password:'SyntheticOnly1',reviewed:{...quote,wallet:B}};await assert.rejects(f.service.invoke('exchange_tokens_with_password',bad),/WEB_FEATURE_SCOPE/);assert.equal('password' in bad,false);assert.equal(f.calls.length,1);
});
test('exchange archive upload only accepts matching durable local operations',async()=>{
 const f=fixture();f.state.records=[{kind:'exchange',entry:structuredClone(entry)}];await f.service.invoke('financial_archive_action',{action:'exchange-put',args:{expectedWallet:A,entries:[entry]}});assert.equal(f.calls.length,1);
 await assert.rejects(f.service.invoke('financial_archive_action',{action:'exchange-put',args:{expectedWallet:A,entries:[{...entry,outcome:'delivered'}]}}),/ARCHIVE_PROOF/);
 assert.equal(f.service.handles('financial_archive_action',{action:'history',args:{category:'secondary'}}),false);
});
test('recovery only rechecks pending exchange records and never submits again',async()=>{
 let checks=0,sends=0;const f=fixture({exchange:{recheck:async()=>{checks++;},submit:async()=>{sends++;}}});f.state.records=[{kind:'exchange',entry}];f.state.blocked=true;await f.service.invoke('recheck_exchange_operations',{expectedWallet:A});assert.equal(checks,1);assert.equal(sends,0);
});
test('browser error boundary hides transport details and keeps actionable app error codes',()=>{
 assert.equal(appExchangeError(Error('WALLET_DECRYPT_FAILED')),'EXCHANGE_PASSWORD');assert.equal(appExchangeError(Error('TRANSFER_PENDING')),'EXCHANGE_PENDING');assert.equal(appExchangeError(Error('Unknown data SyntheticOnly1')),'EXCHANGE_READ');
});

test('a journal signed by another owner never becomes a usable app state',async()=>{
 const f=fixture();f.state.records=[{kind:'exchange',entry:{...entry,signer:'d'.repeat(64)}}];await assert.rejects(f.service.invoke('get_exchange_operations',{expectedWallet:A}),/EXCHANGE_JOURNAL/);
});
