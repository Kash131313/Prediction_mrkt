import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {readSecondaryHistory} from '../src/core/secondary-history.js';
import {personalMarketService} from '../src/core/personal-market.js';
import {historyTradesHTML} from '../src/secondary-history-ui.js';
import {CONFIG} from '../src/config.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const raw=JSON.parse(await readFile(new URL('fixtures/secondary-history.json',import.meta.url))),A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),SDK=CONFIG.dapp+'::'+A.slice(2);
const run=r=>JSON.parse(execute(JSON.stringify(r))),chain={call:async r=>run(r)},networkCalls=[];
function record({id='1',seller=A,buyer=B,price='9007199254740993',created=1000,metadata=true}={}){
 return {id:id.repeat(64),transaction_id:'f'.repeat(64),category:'secondary',kind:'ListingBought',created,payload:{eventId:'7',betId:'19',seller,buyer,price},metadata:metadata?{bet_token:3,event_title:'Synthetic <script>trade</script>',outcome_label:'Yes',amount_nano:'2500000'}:{}};
}
const data=(records,before=null)=>({version:1,wallet:SDK,records,before});
const offline=async()=>{throw new Error('MUST_NOT_READ_CHAIN');};
const response=data=>({ok:true,status:200,text:async()=>JSON.stringify({data})});
test('native archive history keeps repeated sales, exact prices and historical sides without reading current owner',async()=>{
 const rows=[record(),record({id:'2',seller:B,buyer:A,price:'1',created:999})];let calls=0;
 const result=await readSecondaryHistory({wallet:A,chain,archive:{history:async()=>{calls++;return data(rows);}},fetchImpl:offline});assert.equal(calls,1);assert.equal(result.trades.length,2);assert.equal(result.trades[0].side,'sell');assert.equal(result.trades[1].side,'buy');assert.equal(result.trades[0].price_nano,'9007199254740993');assert.equal(result.until,1001);
});
test('all archive pages load automatically, with fixed upper time and no partial success on continuation error',async()=>{
 let calls=[];const archive={history:async({before})=>{calls.push(before??null);return before===undefined?data([record()],'opaque'):data([record({id:'2',seller:B,buyer:A,created:900})]);}};
 const result=await readSecondaryHistory({wallet:A,chain,archive,fetchImpl:offline});assert.deepEqual(calls,[null,'opaque']);assert.equal(result.trades.length,2);
 archive.history=async({before})=>{if(before)throw new Error('ARCHIVE_NETWORK');return data([record()],'opaque');};await assert.rejects(readSecondaryHistory({wallet:A,chain,archive,fetchImpl:offline}),/ARCHIVE_NETWORK/);
});
test('repeated cursor, overlapping records or late new row cannot become a complete successful history',async()=>{
 for(const mode of ['cursor','duplicate','future']){let reads=0;const archive={history:async()=>{reads++;return reads===1?data([record()],'opaque'):data([record({id:mode==='duplicate'?'1':'2',created:mode==='future'?1001:900})],mode==='cursor'?'opaque':null);}};await assert.rejects(readSecondaryHistory({wallet:A,chain,archive,fetchImpl:offline}));}
});
test('malformed archive identity, category, kind, amount, self trade or missing fields fail closed',async()=>{
 for(const patch of [{category:'transfer'},{kind:'Other'},{payload:{}},{payload:{eventId:'0',betId:'19',seller:A,buyer:B,price:'1'}},{payload:{eventId:'7',betId:'19',seller:A,buyer:A,price:'1'}},{payload:{eventId:'7',betId:'19',seller:A,buyer:B,price:'0'}},{payload:{eventId:'7',betId:'19',seller:B,buyer:C,price:'1'}},{id:'bad'}]){await assert.rejects(readSecondaryHistory({wallet:A,chain,archive:{history:async()=>data([{...record(),...patch}])},fetchImpl:offline}));}
 const bad=data([record()]);bad.wallet=CONFIG.dapp+'::'+B.slice(2);await assert.rejects(readSecondaryHistory({wallet:A,chain,archive:{history:async()=>bad},fetchImpl:offline}));
});
test('missing metadata is enriched only when needed; failure retains historical record with unknown details',async()=>{
 const archive={history:async()=>data([record({metadata:false})])};let calls=0;
 let result=await readSecondaryHistory({wallet:A,chain,archive,fetchImpl:offline,enrich:async rows=>{calls++;return rows.map(t=>({...t,metadata_missing:false,bet_token:3,event_title:'Verified metadata',outcome_label:'Yes',amount_nano:'2500000'}));}});assert.equal(calls,1);assert.equal(result.trades[0].event_title,'Verified metadata');
 result=await readSecondaryHistory({wallet:A,chain,archive,fetchImpl:offline,enrich:async()=>{throw new Error('MISSING_POSITION');}});assert.equal(result.trades.length,1);assert.equal(result.trades[0].metadata_missing,true);assert.equal(result.trades[0].bet_token,0);
});
function network(){let reads=0;const calls=[];const first=structuredClone(raw.response.data);first.blockchain.account.transactions.edges[0].cursor='100';const empty=structuredClone(first);empty.blockchain.account.transactions.edges=[];
 return {calls,fetchImpl:async(endpoint,options)=>{const q=JSON.parse(options.body).query;calls.push({endpoint,q});if(q.includes('finalizedTimestamp'))return response({blockchain:{finalizedTimestamp:100}});reads++;return response(reads===1?first:empty);}};
}
test('official-node fallback reuses native transaction proof, pins endpoint and probes empty continuation',async()=>{
 const n=network(),result=await readSecondaryHistory({wallet:A,chain,fetchImpl:n.fetchImpl});assert.equal(result.source,'network');assert.equal(result.trades.length,1);assert.equal(result.trades[0].side,'sell');assert.equal(result.trades[0].price_nano,'100');assert.equal(n.calls.length,3);assert.ok(n.calls.every(c=>c.endpoint===CONFIG.graphql[0]));assert.ok(n.calls[2].q.includes('before:"100"'));
});
test('native raw history rejects unfinalized, wrong hash, account, damaged BOC and non-advancing cursor',()=>{
 for(const patch of [{status_name:'Preliminary'},{id:'a'.repeat(64)},{account_addr:B},{boc:'bad'}]){const v=structuredClone(raw);Object.assign(v.response.data.blockchain.account.transactions.edges[0].node,patch);assert.throws(()=>run({op:'secondaryHistory',...v}));}
 const v=structuredClone(raw);v.before='c1';assert.throws(()=>run({op:'secondaryHistory',...v}));
});
test('cancel during archive read or enrichment discards result',async()=>{
 for(const phase of ['read','enrich']){const controller=new AbortController();await assert.rejects(readSecondaryHistory({wallet:A,chain,signal:controller.signal,fetchImpl:offline,archive:{history:async()=>{if(phase==='read')controller.abort();return data([record({metadata:false})]);}},enrich:async rows=>{controller.abort();return rows;}}));}
});
test('personal history reads a healthy archive without wallet balance or blockchain dependency, and session lock revokes it',async()=>{
 const identity={name:'Synthetic_1',binding:{address:A}};
 for(const locked of [true,false]){const access=new AbortController();let release;const archive={history:async()=>{await new Promise(r=>release=r);return data([record()]);}};
 const service=personalMarketService({session:{identity,actionSignal:access.signal},chain,archive,reader:{snapshot:offline},fetchAccount:offline,fetchImpl:offline});const pending=service.trades();while(!release)await new Promise(r=>setTimeout(r,0));if(locked)access.abort();release();if(locked)await assert.rejects(pending);else assert.equal((await pending).trades.length,1);}
});
test('unchanged native cards escape text, use token icons and filter by purchase/sale or event',async()=>{
 const result=await readSecondaryHistory({wallet:A,chain,archive:{history:async()=>data([record(),record({id:'2',seller:B,buyer:A,created:999})])},fetchImpl:offline});
 const html=historyTradesHTML(result,'ru');assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('/tokens/usdc.svg'));assert.equal((historyTradesHTML(result,'en',{filter:'buy'}).match(/data-trade-id=/g)||[]).length,1);assert.ok(historyTradesHTML(result,'ru',{query:'#7'}).includes('data-trade-id='));assert.ok(!historyTradesHTML(result,'en',{query:'absent'}).includes('data-trade-id='));
});
test('optimized secondary history returns one archive page immediately and continues only with its pinned cursor',async()=>{
 const {readSecondaryHistoryPage}=await import('../src/core/secondary-history.js');const calls=[];
 const archive={history:async options=>{assert.equal(options.fastRead,true);calls.push(options.before);return options.before===null?data([record()],'opaque'):data([record({id:'2',created:900})]);}};
 const first=await readSecondaryHistoryPage({wallet:A,archive,chain});assert.deepEqual(calls,[null]);assert.equal(first.before,'archive:opaque');assert.equal(first.trades.length,1);
 const next=await readSecondaryHistoryPage({wallet:A,archive,chain,before:first.before,until:first.until});assert.deepEqual(calls,[null,'opaque']);assert.equal(next.until,first.until);assert.equal(next.before,null);
 const merged=merge(first,next);assert.equal(merged.length,2);
 function merge(a,b){assert.ok(a.trades[0].created_at>b.trades[0].created_at);return [...a.trades,...b.trades];}
});
test('optimized secondary history never falls back to the node or changes source on missing authorization, corruption or cancellation',async()=>{
 const {readSecondaryHistoryPage}=await import('../src/core/secondary-history.js');
 await assert.rejects(readSecondaryHistoryPage({wallet:A,chain}),/ARCHIVE_AUTH_REQUIRED/);
 await assert.rejects(readSecondaryHistoryPage({wallet:A,chain,archive:{history:async()=>{throw Error('ARCHIVE_NETWORK');}}}),/ARCHIVE_NETWORK/);
 await assert.rejects(readSecondaryHistoryPage({wallet:A,chain,archive:{history:async()=>data([record()])},before:'node-cursor',until:1001}),/SECONDARY_HISTORY_CURSOR/);
 await assert.rejects(readSecondaryHistoryPage({wallet:A,chain,archive:{history:async()=>data([record()],'same')},before:'archive:same',until:1001}),/SECONDARY_HISTORY_READ/);
 const c=new AbortController();await assert.rejects(readSecondaryHistoryPage({wallet:A,chain,signal:c.signal,archive:{history:async()=>{c.abort();return data([record()]);}}}));
});
