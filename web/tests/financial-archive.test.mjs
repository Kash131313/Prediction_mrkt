import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ed25519} from '@noble/curves/ed25519.js';
import {IDBFactory} from 'fake-indexeddb';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {BrowserVault,VaultSession} from '../src/core/vault.js';
import {sealWallet} from '../src/core/wallet-crypto.js';
import {FinancialArchive} from '../src/core/financial-archive.js';
import {hex,digest,utf8,unhex} from '../src/core/bytes.js';
import {CONFIG} from '../src/config.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const A='0:'+'a'.repeat(64),SDK=CONFIG.dapp+'::'+A.slice(2),NOW=1800000000000,ORIGIN='https://4all.website:8443',DOMAIN='#4ALL financial archive access\n';
const phrase='abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about',password='WebTest123';
const run=r=>JSON.parse(execute(JSON.stringify(r))),response=(body,status=200)=>({status,ok:status>=200&&status<300,text:async()=>JSON.stringify(body)});
async function fixture(){
 const vault=new BrowserVault({indexedDB:new IDBFactory()});await vault.create(await sealWallet({phrase,name:'Synthetic_1',binding:{address:A,codeHash:'c'.repeat(64),kind:'existing'}},password));const session=new VaultSession(vault);await session.unlock(password);
 const state={calls:[],proof:null,secretHash:null,clock:NOW,local:NOW,challengePatch:null,confirmPatch:null,historyStatus:200,before:null,reads:0,gate:null};
 const chain={call:async r=>run(r)};
 const fetchImpl=async(url,options)=>{
  const route=url.split('/').at(-1),body=JSON.parse(options.body);state.calls.push({route,body});assert.equal(options.redirect,'error');assert.equal(options.credentials,'omit');assert.equal(options.cache,'no-store');assert.equal(url,ORIGIN+'/api/archive/v1/'+route);assert.ok(!JSON.stringify(body).includes(phrase));assert.ok(!JSON.stringify(body).includes(password));
  if(route==='challenge'){
   state.secretHash=body.secretHash;const p={version:1,origin:ORIGIN,dapp:CONFIG.dapp,walletAddress:body.walletAddress,publicKey:body.publicKey,walletName:body.walletName,secretHash:body.secretHash,challengeId:'d'.repeat(64),expiresAt:state.clock+120000};if(state.challengePatch)Object.assign(p,state.challengePatch);
   state.proof=DOMAIN+JSON.stringify(p);if(state.gate)await state.gate('challenge');return response({challengeId:'d'.repeat(64),serverTime:state.clock,message:state.proof});
  }
  if(route==='confirm'){
   assert.ok(ed25519.verify(unhex(body.signature,64),utf8(state.proof),unhex(session.identity.publicKey,32)));assert.deepEqual(Object.keys(body).sort(),['challengeId','signature']);if(state.gate)await state.gate('confirm');return response({wallet:SDK,expiresAt:state.clock+90*86400000,...state.confirmPatch});
  }
  if(route==='exchange-put'){assert.equal(hex(await digest(utf8(options.headers.Authorization.slice(7)))),state.secretHash);state.puts=(state.puts||0)+1;if(state.gate)await state.gate('exchange-put');return response({ok:true},state.putStatus||200);}
  assert.equal(route,'history');assert.deepEqual(body,{category:state.category||'secondary',before:body.before,limit:20});assert.equal(hex(await digest(utf8(options.headers.Authorization.slice(7)))),state.secretHash);state.reads++;
  if(state.gate)await state.gate('history');return response({version:1,wallet:SDK,records:[],before:state.before},state.historyStatus);
 };
 const archive=new FinancialArchive({session,chain,fetchImpl,now:()=>state.local});return {vault,session,chain,state,archive};
}
test('archive enrollment signs original domain proof once and only sends a hash then signature',async()=>{
 const f=await fixture();await Promise.all([f.archive.connect(password),f.archive.connect(password)]);await f.archive.history();assert.deepEqual(f.state.calls.map(c=>c.route),['challenge','confirm','history']);assert.equal(f.state.calls[0].body.walletAddress,SDK);await f.archive.connect(password);assert.equal(f.state.calls.length,3);assert.ok(!JSON.stringify(await f.vault.read()).includes(f.state.secretHash));
});
test('native complete scope guard rejects changed origin, identity, purpose, hash, nonce, extra fields and expiry',async()=>{
 for(const patch of [{origin:'https://evil.invalid'},{dapp:'f'.repeat(64)},{walletAddress:CONFIG.dapp+'::'+'b'.repeat(64)},{publicKey:'f'.repeat(64)},{walletName:'Other_1'},{secretHash:'e'.repeat(64)},{challengeId:'e'.repeat(64)},{expiresAt:NOW},{expiresAt:NOW+180001},{unknown:true},{version:2}]){const f=await fixture();f.state.challengePatch=patch;await assert.rejects(f.archive.connect(password));assert.equal(f.state.calls.length,1);}
});
test('authenticated server clock tolerates local drift; confirmation cannot expand expiry or change wallet',async()=>{
 for(const local of [1,NOW-600000,NOW+600000]){const f=await fixture();f.state.local=local;await f.archive.connect(password);await f.archive.history();assert.equal(f.state.reads,1);}
 for(const patch of [{wallet:CONFIG.dapp+'::'+'b'.repeat(64)},{expiresAt:NOW},{expiresAt:NOW+91*86400000+1}]){const f=await fixture();f.state.confirmPatch=patch;await assert.rejects(f.archive.connect(password));await assert.rejects(f.archive.history(),/ARCHIVE_AUTH_REQUIRED/);}
});
test('lock during enrollment cannot install a late capability or continue to confirmation',async()=>{
 const f=await fixture();let release;f.state.gate=async route=>{if(route==='challenge')await new Promise(r=>release=r);};const pending=f.archive.connect(password);while(!release)await new Promise(r=>setTimeout(r,0));f.session.lock();release();await assert.rejects(pending);assert.equal(f.state.calls.length,1);await f.session.unlock(password);f.state.gate=null;await f.archive.connect(password);assert.equal(f.state.calls.at(-1).route,'confirm');
});
test('lock or caller abort discards a late history response and never exposes a bearer in data',async()=>{
 for(const locked of [true,false]){const f=await fixture();await f.archive.connect(password);let release;f.state.gate=async route=>{if(route==='history')await new Promise(r=>release=r);};const controller=new AbortController(),pending=f.archive.history({signal:controller.signal});while(!release)await new Promise(r=>setTimeout(r,0));if(locked)f.session.lock();else controller.abort();release();await assert.rejects(pending);}
});
test('401 revokes only the failed capability; later requests require fresh enrollment',async()=>{
 const f=await fixture();await f.archive.connect(password);f.state.historyStatus=401;await assert.rejects(f.archive.history(),/ARCHIVE_AUTH_REQUIRED/);await assert.rejects(f.archive.history(),/ARCHIVE_AUTH_REQUIRED/);assert.equal(f.state.reads,1);f.state.historyStatus=200;await f.archive.connect(password);await f.archive.history();assert.equal(f.state.reads,2);
});
test('malformed or repeated cursors fail closed, temporary history failure retries only read routes',async()=>{
 const f=await fixture();await f.archive.connect(password);for(const before of ['',12,'\n','a'.repeat(505)])await assert.rejects(f.archive.history({before}),/ARCHIVE_QUERY/);assert.equal(f.state.reads,0);
 f.state.before='same';await assert.rejects(f.archive.history({before:'same'}),/ARCHIVE_PROOF/);
 f.state.historyStatus=503;const before=f.state.reads;await assert.rejects(f.archive.history(),/ARCHIVE_NETWORK/);assert.equal(f.state.reads-before,3);
});
test('wrong password cannot request enrollment and clear drops in-memory access',async()=>{
 const f=await fixture();await assert.rejects(f.archive.connect('wrong'));assert.equal(f.state.calls.length,0);await f.archive.connect(password);f.archive.clear();await assert.rejects(f.archive.history(),/ARCHIVE_AUTH_REQUIRED/);
});

test('exchange history reuses the existing owner capability, respects its category and never accepts arbitrary archive routes',async()=>{
 const f=await fixture();await f.archive.connect(password);f.state.category='exchange';await f.archive.history({category:'exchange',before:'opaque'});assert.equal(f.state.calls.at(-1).body.category,'exchange');
 for(const category of ['all','transfer','notification','../exchange-put'])await assert.rejects(f.archive.history({category}),/ARCHIVE_QUERY/);assert.equal(f.state.reads,1);
 f.state.before='x'.repeat(800);assert.equal((await f.archive.history({category:'exchange'})).before.length,800);f.state.category='secondary';await assert.rejects(f.archive.history(),/ARCHIVE_PROOF/);
});
test('exchange upload sends only whitelisted public note fields and never repeats a failed write automatically',async()=>{
 const f=await fixture();await f.archive.connect(password);const fixtures=JSON.parse(await readFile(new URL('fixtures/exchange.json',import.meta.url))),e=structuredClone(fixtures['USDC-NACKL-false'].entry);e.signer=f.session.identity.publicKey;
 await f.archive.exchangePut({entries:[e]});const last=f.state.calls.at(-1);assert.equal(last.route,'exchange-put');assert.deepEqual(Object.keys(last.body.entries[0]).sort(),['created_at','message_id','outcome','quote','receipt_id','received_nano']);assert.deepEqual(Object.keys(last.body.entries[0].quote).sort(),['amount_in_nano','amount_out_nano','from_token','to_token','wallet']);
 f.state.putStatus=503;await assert.rejects(f.archive.exchangePut({entries:[e]}),/ARCHIVE_NETWORK/);assert.equal(f.state.puts,2);
 const bad=structuredClone(e);bad.signer='f'.repeat(64);await assert.rejects(f.archive.exchangePut({entries:[bad]}),/ARCHIVE_WALLET/);assert.equal(f.state.puts,2);
 await assert.rejects(f.archive.exchangePut({entries:Array(101).fill(e)}),/ARCHIVE_QUERY/);
});
test('late exchange reads and uploads are discarded after clear or session lock',async()=>{
 for(const mode of ['clear','lock'])for(const route of ['history','exchange-put']){
  const f=await fixture();await f.archive.connect(password);f.state.category='exchange';let release;f.state.gate=async r=>{if(r===route)await new Promise(resolve=>release=resolve);};
  const fixtures=JSON.parse(await readFile(new URL('fixtures/exchange.json',import.meta.url))),e=structuredClone(fixtures['USDC-NACKL-false'].entry);e.signer=f.session.identity.publicKey;
  const pending=route==='history'?f.archive.history({category:'exchange'}):f.archive.exchangePut({entries:[e]});while(!release)await new Promise(r=>setTimeout(r,0));if(mode==='clear')f.archive.clear();else f.session.lock();release();await assert.rejects(pending);
 }
});

test('market history uses the same wallet proof and does not nest the legacy archive retries',async()=>{const f=await fixture();await f.archive.connect(password);f.state.category='market';await f.archive.history({category:'market'});assert.equal(f.state.calls.at(-1).body.category,'market');f.state.historyStatus=503;const before=f.state.reads;await assert.rejects(f.archive.history({category:'market'}),/ARCHIVE_NETWORK/);assert.equal(f.state.reads-before,1);});
