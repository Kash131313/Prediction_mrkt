import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet} from '../src/core/wallet-crypto.js';
import {WalletExchange,EXCHANGE_VAULT} from '../src/core/wallet-exchange.js';
import {validateExchangeEntry,validateExchangeQuote,validExchangeUpdate} from '../src/core/exchange-model.js';
import {validateOperation} from '../src/core/transfer-model.js';
import {submitExchange} from '../src/core/transfer-network.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const fixtures=JSON.parse(await readFile(new URL('fixtures/exchange.json',import.meta.url))),run=r=>JSON.parse(execute(JSON.stringify(r)));
const abi=JSON.parse(await readFile(new URL('../../contracts/PrivateNoteV3.abi.json',import.meta.url)));
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123',A='0:'+'a'.repeat(64),intent={from:'USDC',to:'NACKL',amount:'1'};
async function setup(){
 const vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));
 const session=new VaultSession(vault);await session.unlock(password);
 const state={now:1800000000000,sent:0,snapshots:0,ban:false,q:structuredClone(fixtures['USDC-NACKL-false'].entry.quote)};
 const chain={call:async r=>{
  if(r.op==='nativeExchangePreview')return {...structuredClone(state.q),wallet:A,from_token:r.from,to_token:r.to,amount_in_nano:r.amount,enabled:true,paused:false,reason:null,quote:structuredClone(state.q)};
  return run(r);
 }};
 const reader={snapshot:async()=>{state.snapshots++;return {account:'synthetic',balances:{nackl:'999999999999',shell:'999999999999',usdc:'999999999999',vmshell:'999999999999'}};}};
 const deps={vault,session,reader,chain,abi,now:()=>state.now,account:async()=> 'synthetic',snapshot:()=>({get:async()=>({permanentBan:state.ban,tempBanUntil:'0'})}),messages:async()=>[null],history:async()=>null,
 send:async prepared=>{state.sent++;const saved=await vault.operationState(A);assert.equal(saved.blocked,true);assert.equal(saved.records[0].entry.message_id,prepared.entry.message_id);for(const secret of [phrase,password,prepared.body])assert.equal(JSON.stringify(saved).includes(secret),false);return {acceptedByNode:true};}};
 return {vault,session,state,deps,service:new WalletExchange(deps)};
}
test('all six native receipt paths prove exact delivery/refund and request every missing hop',()=>{
 for(const [key,f]of Object.entries(fixtures)){
  validateOperation({version:1,kind:'exchange',entry:f.entry});let cache=[];
  for(let i=0;i<3;i++){const r=run({op:'exchangeReceipt',entry:f.entry,messages:cache});assert.equal(r.entry.outcome,'pending');assert.deepEqual(r.need,[f.messages[i].id]);cache.push(f.messages[i]);}
  const r=run({op:'exchangeReceipt',...f});assert.equal(r.entry.outcome,key.endsWith('true')?'refunded':'delivered');validExchangeUpdate(f.entry,r.entry);
  for(let hop=0;hop<3;hop++){const bad=structuredClone(f);bad.messages[hop].dst_transaction.status_name='Preliminary';assert.equal(run({op:'exchangeReceipt',...bad}).entry.outcome,'pending');}
 }
});
test('journal rejects changed wallet, metadata, times, terminal data and unknown fields',()=>{
 const f=fixtures['USDC-NACKL-false'];
 for(const patch of [{wallet:'0:'+'b'.repeat(64)},{execution:true},{created_at:1800000001},{receipt_id:'f'.repeat(64)},{outcome:'delivered'},{extra:1}])assert.throws(()=>validateExchangeEntry({...f.entry,...patch}));
 const done=run({op:'exchangeReceipt',...f}).entry,bad=structuredClone(done);bad.quote.amount_in_nano='2';assert.throws(()=>validExchangeUpdate(done,bad));
 for(const patch of [{rate_den:'0'},{amount_in_nano:'01'},{reserve_vmshell_nano:'0'},{expires_at:NaN},{wallet:'0:'+'0'.repeat(64)}])assert.throws(()=>validateExchangeQuote({...f.entry.quote,...patch}));
});
test('fresh quote closes authorization before network and persists before exactly one POST',async()=>{
 const a=await setup(),review=await a.service.prepare(intent);let authorized=0;const r=await a.service.submit(review,password,{onAuthorized(){authorized++;assert.equal(a.state.snapshots,1);}});
 assert.equal(authorized,1);assert.equal(a.state.snapshots,2);assert.equal(a.state.sent,1);assert.equal(r.record.entry.outcome,'pending');assert.equal((await a.service.state()).blocked,true);
 await assert.rejects(a.service.prepare(intent),/TRANSFER_PENDING/);await assert.rejects(a.service.submit(review,password),/TRANSFER_PENDING/);assert.equal(a.state.sent,1);
});
test('wrong password, expiration, changed rate/reserve, reduced liquidity and ban never sign/send',async()=>{
 for(const mode of ['password','expiry','rate','reserve','liquidity','ban']){
  const a=await setup(),r=await a.service.prepare(intent);
  if(mode==='expiry')a.state.now+=120000;if(mode==='rate'){a.state.q.rate_num='2000000000';a.state.q.amount_out_nano='2000000000';}if(mode==='reserve')a.state.q.reserve_vmshell_nano='101';if(mode==='liquidity')a.state.q.max_amount_in_nano='0';if(mode==='ban')a.state.ban=true;
  await assert.rejects(a.service.submit(r,mode==='password'?'wrong':password));assert.equal(a.state.sent,0);assert.equal((await a.vault.operationState(A)).records.length,0);
 }
});
test('disk failure prevents POST; lost reply stays durable through lock/reopen without resend',async()=>{
 const a=await setup(),r=await a.service.prepare(intent);a.vault.reserveOperation=async()=>{throw new Error('DISK_FULL');};await assert.rejects(a.service.submit(r,password),/DISK_FULL/);assert.equal(a.state.sent,0);
 const b=await setup(),review=await b.service.prepare(intent);const service=new WalletExchange({...b.deps,send:async()=>{b.state.sent++;throw new Error('LOST_REPLY');}});const result=await service.submit(review,password);assert.equal(result.acceptedByNode,false);b.session.lock();await b.session.unlock(password);
 const restarted=new WalletExchange(b.deps);assert.equal((await restarted.state()).blocked,true);assert.equal((await restarted.recheck(result.record.entry.message_id)).entry.outcome,'pending');assert.equal(b.state.sent,1);
});
test('cancel, lock and lock/unlock of same wallet revoke work before durable reservation',async()=>{
 for(const mode of ['cancel','lock','reopen']){const a=await setup(),r=await a.service.prepare(intent),controller=new AbortController();let release;a.deps.reader.snapshot=async()=>{await new Promise(resolve=>release=resolve);return {account:'synthetic',balances:{}};};const p=a.service.submit(r,password,{signal:controller.signal});while(!release)await new Promise(r=>setTimeout(r,0));if(mode==='cancel')controller.abort();else{a.session.lock();if(mode==='reopen')await a.session.unlock(password);}release();await assert.rejects(p);assert.equal(a.state.sent,0);assert.equal((await a.vault.operationState(A)).records.length,0);}
});
test('two tabs share financial reservation and cannot submit the same reviewed action twice',async()=>{
 const a=await setup(),b=new VaultSession(a.vault);await b.unlock(password);const second=new WalletExchange({...a.deps,session:b}),[ra,rb]=await Promise.all([a.service.prepare(intent),second.prepare(intent)]);
 const results=await Promise.allSettled([a.service.submit(ra,password),second.submit(rb,password)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(a.state.sent,1);
});
test('recovery uses native raw proof, only persists valid final states, never sends',async()=>{
 for(const key of ['USDC-NACKL-false','USDC-NACKL-true']){
 const f=fixtures[key],identity={name:'Synthetic_1',publicKey:f.entry.signer,binding:{address:A}},access=new AbortController();let saved={version:1,kind:'exchange',entry:structuredClone(f.entry)},sent=0;
 const service=new WalletExchange({session:{identity,actionSignal:access.signal},vault:{operationState:async()=>({blocked:saved.entry.outcome==='pending',records:[saved]}),updateOperation:async(old,next)=>{validExchangeUpdate(old.entry,next.entry);saved=next;}},chain:{call:async r=>run(r)},abi,send:async()=>sent++,messages:async ids=>ids.map(id=>f.messages.find(m=>m.id===id)||null),history:async()=>null});
 const r=await service.recheck(f.entry.message_id);assert.equal(r.entry.outcome,key.endsWith('true')?'refunded':'delivered');assert.equal(sent,0);assert.equal((await service.state()).blocked,false);
 }
});
test('signed exchange submission uses fixed mainnet destination once and does not retry HTTP failures',async()=>{
 const f=fixtures['USDC-NACKL-false'];let calls=0;await assert.rejects(submitExchange({entry:f.entry,body:f.messages[0].boc},{now:()=>1800000000000,fetchImpl:async(url,opt)=>{calls++;assert.equal(url,'https://mainnet.ackinacki.org/v2/messages');const row=JSON.parse(opt.body)[0];assert.equal(row.account_id,A.slice(2));assert.equal(opt.credentials,'omit');return {ok:false,text:async()=>''};}}));assert.equal(calls,1);
});
test('exchange helpers handle decimal comma and limits',async()=>{
 const {exchangeAmount,exchangeRate}=await import('../src/generated/exchange-native.js');assert.equal(exchangeAmount('1,25','USDC'),'1250000');assert.equal(exchangeAmount('','USDC'),'0');assert.throws(()=>exchangeAmount('1.0000001','USDC'));assert.match(exchangeRate(fixtures['USDC-NACKL-false'].entry.quote),/1 USDC = 1 NACKL/);
});
test('production WASM does not accept caller-provided getters or code hashes as a real account',()=>{
 assert.throws(()=>run({op:'nativeExchangeRates',now:1800000000,getters:[],testCodeHash:'f'.repeat(64)}));
 assert.throws(()=>run({op:'nativeExchangePreview',wallet:A,from:'USDC',to:'NACKL',amount:'1',now:1800000000,getters:[],testCodeHash:'f'.repeat(64),balances:{},walletAbi:JSON.stringify(abi)}));
});
