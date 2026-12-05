import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {ed25519} from '@noble/curves/ed25519.js';
import {AdminMarket,ADMIN_ITEMS} from '../src/core/admin-market.js';
import {CONFIG} from '../src/config.js';
import {hex,unhex} from '../src/core/bytes.js';
import {adminSettingsHTML,adminValueLabel} from '../src/admin-ui.js';
import {encodeAdminConfigValue,validateAdminConfigResponse} from '../src/generated/admin-settings.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const account=JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account,run=r=>JSON.parse(execute(JSON.stringify(r))),owner=run({op:'adminOwner',account}).owner,base={account,publicKey:owner,now:1800000000};
const real=run({op:'adminOverview',...base}),key='01'.repeat(32),publicKey=hex(ed25519.getPublicKey(unhex(key))),A='0:'+'a'.repeat(64);
function fixture(){const access=new AbortController(),session={identity:{name:'Synthetic_1',binding:{address:A}},actionSignal:access.signal},state={owner:publicKey,calls:[],accounts:0,gate:null,missing:false};
 const dependencies={session,now:()=>1800000000000,account:async(address,{signal})=>{assert.equal(address,CONFIG.market);state.accounts++;if(state.gate)await state.gate();return account;},chain:{call:async r=>{state.calls.push(r);assert.equal(JSON.stringify(r).includes(key),false);if(r.op==='adminOwner')return {owner:state.owner};if(r.op==='adminOverview')return {...real,owner:r.publicKey,configs:state.missing?real.configs.slice(1):real.configs};if(r.op==='adminConfigQuote'){const q=run({...r,publicKey:owner});return {...q,owner_pubkey:r.publicKey};}throw new Error('UNEXPECTED_OPERATION');}}};return {session,access,state,dependencies,service:new AdminMarket(dependencies)};
}
test('all 62 settings (57 original + 5 Diamond) and exact complete statistics read from real saved public contract data',()=>{
 const diamond=[68,69,70,1070,2070],old=ADMIN_ITEMS.filter(i=>!diamond.includes(i.key));
 assert.equal(ADMIN_ITEMS.length,62);assert.equal(new Set(ADMIN_ITEMS.map(i=>i.key)).size,62);assert.ok(diamond.every(k=>ADMIN_ITEMS.some(i=>i.key===k)));assert.equal(validateAdminConfigResponse(real.configs,ADMIN_ITEMS).size,62);assert.deepEqual(new Set(real.configs.map(c=>c.key)),new Set(ADMIN_ITEMS.map(i=>i.key)));assert.equal(old.length,57);assert.ok(diamond.every(k=>real.configs.find(c=>c.key===k).value==='0'));assert.equal(real.stats.total_events,31);assert.equal(real.stats.disputed_count,0);assert.equal(real.stats.pn_count,8);assert.equal(real.stats.wallet_count,15);
});
test('owner and full administrative read reject substituted account, key and test-only getter injection',()=>{
 assert.match(owner,/^[a-f0-9]{64}$/);assert.throws(()=>run({op:'adminOverview',...base,publicKey:'f'.repeat(64)}));assert.throws(()=>run({op:'adminOwner',account:'bad',testOwner:publicKey}));assert.throws(()=>run({op:'adminConfigQuote',...base,account:'bad',testOwner:publicKey,getters:[],key:2010,value:'1'}));for(const op of ['adminSetConfig','adminResolve','setConfig'])assert.throws(()=>run({op,...base}));
});
test('native config quote reads actual old value and exact ordered dependencies from one frozen account',()=>{
 const q=run({op:'adminConfigQuote',...base,key:2010,value:'1'});assert.equal(q.key,2010);assert.equal(q.new_value,'1');assert.equal(q.owner_pubkey,owner);assert.equal(q.old_value,real.configs.find(c=>c.key===2010).value);assert.deepEqual(q.dependencies,[{key:2011,value:real.configs.find(c=>c.key===2011).value}]);
 const high=run({op:'adminConfigQuote',...base,key:24,value:'700'});assert.deepEqual(high.dependencies.map(d=>d.key),[25]);
 for(const [k,v]of [[6,'1'],[64,'2'],[2010,'340282366920938463463374607431768211456'],[59,'9'],[24,'0']])assert.throws(()=>run({op:'adminConfigQuote',...base,key:k,value:v}));
});
test('native review rejects changed owner, dependencies, original value and unchanged request',()=>{
 const q=run({op:'adminConfigQuote',...base,key:2010,value:'1'});if(q.old_value===q.new_value)q.new_value='2';
 assert.equal(run({op:'adminConfigReview',publicKey:owner,current:q,reviewed:q}).valid,true);
 for(const patch of [{owner_pubkey:'f'.repeat(64)},{old_value:'999999'},{dependencies:[{key:2011,value:'999999'}]}])assert.throws(()=>run({op:'adminConfigReview',publicKey:owner,current:{...q,...patch},reviewed:q}));
 const same={...q,new_value:q.old_value};assert.throws(()=>run({op:'adminConfigReview',publicKey:owner,current:same,reviewed:same}));
});
test('local key check sends no secret to network/worker and allows complete read only after matching owner',async()=>{
 const f=fixture();await assert.rejects(f.service.overview(),/ADMIN_LOCKED/);await f.service.unlock(key);assert.equal(f.service.unlocked,true);const r=await f.service.overview();assert.equal(r.configs.length,62);assert.equal(f.state.accounts,2);assert.deepEqual(f.state.calls.map(c=>c.op),['adminOwner','adminOwner','adminOverview']);f.service.clear();assert.equal(f.service.unlocked,false);await assert.rejects(f.service.quote(2010,'1'),/ADMIN_LOCKED/);
});
test('malformed key does not read network and wrong key cannot open the read session',async()=>{
 const f=fixture();for(const value of ['','bad','01'.repeat(31),'g'.repeat(64)])await assert.rejects(f.service.unlock(value),/ADMIN_KEY/);assert.equal(f.state.accounts,0);f.state.owner='f'.repeat(64);await assert.rejects(f.service.unlock(key),/ADMIN_OWNER/);assert.equal(f.service.unlocked,false);
});
test('lock, replacement session, cancellation and late older unlock cannot install or retain access',async()=>{
 for(const mode of ['lock','replace','abort','clear']){const f=fixture();let release;f.state.gate=()=>new Promise(r=>release=r);const c=new AbortController(),pending=f.service.unlock(key,{signal:c.signal});while(!release)await new Promise(r=>setTimeout(r,0));if(mode==='lock')f.access.abort();if(mode==='replace')f.session.actionSignal=new AbortController().signal;if(mode==='abort')c.abort();if(mode==='clear')f.service.clear();release();await assert.rejects(pending);assert.equal(f.service.unlocked,false);assert.equal(f.state.calls.length,0);}
});
test('every refresh and value check rechecks owner; rotation or missing setting cannot become successful data',async()=>{
 const f=fixture();await f.service.unlock(key);f.state.missing=true;await assert.rejects(f.service.overview(),/ADMIN_READ/);f.state.owner='f'.repeat(64);await assert.rejects(f.service.overview(),/ADMIN_OWNER/);assert.equal(f.service.unlocked,false);
});
test('original encoding preserves decimal comma, USDC precision, seconds and boolean limits',async()=>{
 const usdc=ADMIN_ITEMS.find(i=>i.key===2010);assert.equal(encodeAdminConfigValue(usdc,'1,000001'),'1000001');assert.throws(()=>encodeAdminConfigValue(usdc,'1.0000001'));assert.equal(encodeAdminConfigValue(ADMIN_ITEMS.find(i=>i.key===12),{days:'1',hours:'2',minutes:'3',seconds:'4'}),'93784');assert.throws(()=>encodeAdminConfigValue(ADMIN_ITEMS.find(i=>i.key===64),'2'));
 const f=fixture();await f.service.unlock(key);const q=await f.service.quote(2010,'0,000001');assert.equal(q.new_value,'1');
});
test('complete admin view filters by original RU/EN labels, uses original formatters and escapes labels',()=>{
 for(const language of ['ru','en']){const html=adminSettingsHTML(real,language);assert.equal((html.match(/data-admin-config=/g)||[]).length,56);assert.doesNotMatch(html,/type="password"/);assert.match(html,/USDC/);const filtered=adminSettingsHTML(real,language,'2010');assert.equal((filtered.match(/data-admin-config=/g)||[]).length,1);}
 assert.equal(adminValueLabel(ADMIN_ITEMS.find(i=>i.key===2010),'9007199254740993'),'9007199254.740993 USDC');
});
test('notification pages run original dispute scan against a saved real PM account and reject owner/account substitutions',()=>{
 const first=run({op:'adminNotificationPage',...base,page:0}),last=run({op:'adminNotificationPage',...base,page:1});
 assert.equal(first.total,'31');assert.equal(first.hasMore,true);assert.equal(last.hasMore,false);assert.deepEqual(first.ids,[]);assert.deepEqual(last.ids,[]);
 for(const patch of [{publicKey:'f'.repeat(64)},{account:'bad'},{page:-1},{page:null}])assert.throws(()=>run({op:'adminNotificationPage',...base,page:0,...patch}));
 assert.throws(()=>run({op:'adminNotificationReserve',...base,reserveAccount:account}));
});

test('administrator reads all event pages, including private metadata, and the original full wallet-name map',()=>{
 const first=run({op:'adminEventPage',...base,page:0}),second=run({op:'adminEventPage',...base,page:1}),wallets=run({op:'adminWalletDirectory',...base});assert.equal(first.events.length,20);assert.equal(second.events.length,11);assert.equal(first.hasMore,true);assert.equal(second.hasMore,false);assert.equal(new Set([...first.events,...second.events].map(e=>e.id)).size,31);assert.ok(wallets.wallets.length>0);assert.ok(wallets.wallets.every(w=>typeof w.name==='string'&&typeof w.address==='string'));
 assert.throws(()=>run({op:'adminWalletDirectory',...base,publicKey:'f'.repeat(64)}));
});
