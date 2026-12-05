import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet,publicKey,signBytes} from '../src/core/wallet-crypto.js';
import {WalletMarketActions,MARKET_RESERVE} from '../src/core/wallet-market-actions.js';
import {WalletTransfers} from '../src/core/wallet-transfers.js';
import {validateOperation,validOperationUpdate} from '../src/core/transfer-model.js';
import {unhex} from '../src/core/bytes.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url))),fixtures=JSON.parse(await readFile(new URL('fixtures/secondary-actions.json',import.meta.url)));
const run=r=>JSON.parse(execute(JSON.stringify({...r,abi:JSON.stringify(contracts.wallet),pmAbi:JSON.stringify(contracts.pm)})));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),PM='0:815754323a5b9d69d1be09a1d6dda6251ae8fe719f26b6fb197b854ff28999a8',NOW=1800000000;
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',key=await publicKey(phrase),routes={'listing-create':10,'listing-edit':11,'listing-cancel':12,purchase:13};
async function fixture(action='purchase'){
 const state={sent:0,balance:'1000',reserve:MARKET_RESERVE,price:'100',fee:'2',percent:2,current:'100',seller:B,recipient:PM,fail:false},vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));const session=new VaultSession(vault);await session.unlock(password);
 const deps={vault,session,now:()=>NOW*1000+123,reader:{snapshot:async()=>({balances:{vmshell:state.reserve,nackl:state.balance,shell:state.balance,usdc:state.balance}})},chain:{call:async r=>r.op==='inspect'?{active:true,codeHash:'d'.repeat(64)}:run(r)},abi:contracts.wallet,pmAbi:contracts.pm,account:async()=> 'synthetic',snapshot:()=>({get:async name=>{assert.equal(name,'getAddressByWalletName');return {value0:A};},secondary:async(wallet,r)=>{assert.equal(wallet,A);if(state.fail)throw new Error('READ_FAILED');return {action:r.action,betId:r.betId,eventId:r.eventId,tokenId:3,salePercent:r.action==='cancel'?0:state.percent,feeRecipient:r.action==='purchase'||r.action==='create'&&state.fee!=='0'?state.recipient:'',...(r.action==='purchase'?{seller:state.seller,priceNano:state.price}:{currentPriceNano:r.action==='create'?'0':state.current,feeNano:r.action==='create'?state.fee:'0'})};}}),messages:async()=>[null],history:async()=>null,send:async prepared=>{state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records.at(-1).entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body])assert.ok(!JSON.stringify(saved).includes(secret));return {acceptedByNode:true};}};
 const service=new WalletMarketActions(deps),selection={betId:'101',priceNano:'100'};
 return {state,vault,session,deps,service,prepare:()=>service.prepare('73',{action,selection})};
}
test('all four secondary methods bind signature, destination, price and exact token payment',async()=>{
 for(const [action,route]of Object.entries(routes)){
  const f=await fixture(action),q=await f.prepare();let cleared=false;const result=await f.service.submit(q,password,{onAuthorized(){cleared=true;}});assert.equal(cleared,true);assert.equal(result.record.kind,'secondary_trade');validateOperation(result.record);
  assert.equal(result.record.entry.secondary.action,action==='purchase'?'purchase':action.slice(8));assert.equal(result.record.entry.message_id,fixtures[route+'-success'].entry.message_id);
  assert.equal(f.state.sent,1);assert.equal((await new WalletTransfers(f.deps).state()).blocked,true);await assert.rejects(f.prepare(),/MARKET_PENDING/);
 }
});
test('changed price, owner, commission, fee, stale listing, balance or reserve stops before signing and POST',async()=>{
 for(const [action,patch]of [['purchase',{price:'101'}],['purchase',{seller:PM}],['purchase',{percent:3}],['purchase',{recipient:B}],['listing-create',{fee:'3'}],['listing-edit',{current:'99'}],['listing-cancel',{current:'99'}],['purchase',{balance:'99'}],['listing-create',{balance:'1'}],['purchase',{reserve:'0'}],['purchase',{fail:true}]]){
  const f=await fixture(action),q=await f.prepare();Object.assign(f.state,patch);await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);assert.equal((await f.vault.operationState(A)).records.length,0);
 }
});
test('zero listing fee is allowed and invalid price, wrong password, cancellation, session lock and storage failure cannot send',async()=>{
 const zero=await fixture('listing-create');zero.state.fee='0';assert.equal((await zero.service.submit(await zero.prepare(),password)).record.entry.secondary.fee_nano,'0');
 const f=await fixture(),q=await f.prepare();await assert.rejects(f.service.submit(q,'wrong'));const c=new AbortController();c.abort();await assert.rejects(f.service.submit(q,password,{signal:c.signal}));f.vault.reserveOperation=async()=>{throw new Error('STORAGE');};await assert.rejects(f.service.submit(q,password));f.session.lock();await assert.rejects(f.service.submit(q,password));assert.equal(f.state.sent,0);
 const seller=await fixture('listing-create');for(const priceNano of ['0','01','0x64','-1','340282366920938463463374607431768211456'])await assert.rejects(seller.service.prepare('73',{action:'listing-create',selection:{betId:'101',priceNano}}));
});
test('lost POST recovers all four original signed requests after unlocking, with no resend',async()=>{
 for(const [action,route]of Object.entries(routes)){
  const f=await fixture(action),raw=fixtures[route+'-success'];f.deps.send=async()=>{f.state.sent++;throw new Error('LOST');};f.deps.history=async()=>({message:raw.message});f.deps.messages=async ids=>ids.map(id=>[...raw.calls,...raw.refunds].find(m=>m.id===id)||null);let service=new WalletMarketActions(f.deps),q=await service.prepare('73',{action,selection:{betId:'101',priceNano:'100'}}),r=await service.submit(q,password);f.session.lock();await f.session.unlock(password);service=new WalletMarketActions(f.deps);r=await service.recheck(r.record.entry.message_id);assert.equal(r.entry.outcome,action==='purchase'?'bought':'changed');assert.equal(f.state.sent,1);assert.equal((await f.vault.operationState(A)).blocked,false);
 }
});
test('native receipt handles price drop, full refund and auxiliary credits; terminal review cannot change',()=>{
 for(const [name,raw]of Object.entries(fixtures)){
  let result;try{result=run({...raw,op:'marketActionReceipt'});}catch(error){assert.ok(name.endsWith('-call-token')||(/^(10|13)-/.test(name)&&(/-(wrong-token|preliminary)$/.test(name)))||(/^(11|12)-bounced-refund$/.test(name)),name);continue;}
  validateOperation({version:1,kind:'secondary_trade',entry:result.entry});
  if(name==='13-drop')assert.equal(result.entry.outcome,'bought');
  if(['13-refund','10-refund','13-bounced-refund','10-bounced-refund'].includes(name))assert.equal(result.entry.outcome,'refunded');
  if(name.endsWith('missing-credit')||name.endsWith('no-credit')){if(name.startsWith('10-')||name.startsWith('13-'))assert.equal(result.entry.outcome,'pending');}
  if(result.entry.outcome!=='pending'){
   const previous={version:1,kind:'secondary_trade',entry:result.entry},changed=structuredClone(previous);changed.entry.secondary.price_nano='101';assert.throws(()=>validOperationUpdate(previous,changed));
  }
 }
});
test('missing seller or platform credit keeps purchase blocked until both are finalized',async()=>{
 const f=await fixture(),partial=fixtures['13-missing-credit'],complete=fixtures['13-success'];let ready=false;
 f.deps.messages=async ids=>{const raw=ready?complete:partial;return ids.map(id=>[raw.message,...raw.calls,...raw.refunds].find(m=>m.id===id)||null);};const service=new WalletMarketActions(f.deps),q=await service.prepare('73',{action:'purchase',selection:{betId:'101'}}),r=await service.submit(q,password);assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'pending');assert.equal((await f.vault.operationState(A)).blocked,false);ready=true;assert.equal((await service.recheck(r.record.entry.message_id)).entry.outcome,'bought');assert.equal(f.state.sent,1);
});
test('changing signed secondary method, position or price cannot reuse signature',async()=>{
 const entry=fixtures['13-success'].entry,request={address:A,publicKey:key,eventId:'73',nowMs:NOW*1000+123,secondary:entry.secondary},u=run({...request,op:'marketActionPrepare'}),signature=await signBytes(phrase,unhex(u.hashToSign,32),key);run({...request,signature,op:'marketActionAttach'});
 for(const patch of [{price_nano:'101'},{bet_id:'102'},{action:'edit',seller:A,fee_recipient:''}])assert.throws(()=>run({...request,secondary:{...entry.secondary,...patch},signature,op:'marketActionAttach'}));
});

test('reviewed seller and commission are immutable journal terms and must match actual receipt',()=>{
 const raw=fixtures['13-success'];for(const patch of [{seller:PM},{sale_percent:3}]){const changed=structuredClone(raw);Object.assign(changed.entry.secondary,patch);assert.equal(run({...changed,op:'marketActionReceipt'}).entry.outcome,'pending');assert.throws(()=>validOperationUpdate({version:1,kind:'secondary_trade',entry:raw.entry},{version:1,kind:'secondary_trade',entry:changed.entry}));}
});
