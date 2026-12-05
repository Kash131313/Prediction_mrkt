import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {CONFIG} from '../src/config.js';
import {readArchivedExchanges,mergeExchangeHistory,localExchangeRows} from '../src/core/exchange-history.js';
import {WalletExchange} from '../src/core/wallet-exchange.js';
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),NOW=1800000000000,SDK=CONFIG.dapp+'::'+A.slice(2),fixtures=JSON.parse(await readFile(new URL('fixtures/exchange.json',import.meta.url)));
const entry=()=>structuredClone(fixtures['USDC-NACKL-false'].entry);
function fact({id='f',created=1800000010,operationId,receipts=[]}={}){return {id:id.repeat(64),created,category:'exchange',kind:'ExchangePerformed',source:'chain',transaction_id:'d'.repeat(64),payload:{user:SDK,recipient:A,fromToken:'3',toToken:'1',amountIn:'1000000',amountOut:'1000000000'},metadata:{...(operationId?{operation_id:operationId}:{}),output_message_ids:receipts}};}
function note(e=entry()){return {id:e.message_id,created:e.created_at,category:'exchange',kind:'DeviceExchange',source:'device',transaction_id:null,payload:e,metadata:{}};}
const page=(records,before=null)=>({version:1,wallet:SDK,records,before,coverage:{complete:false}});
const read=(archive,entries=[],signal)=>readArchivedExchanges({wallet:A,archive,entries,signal,now:()=>NOW});
test('native archive mapper loads all pages automatically, preserves exact amounts and never claims full chain history',async()=>{
 const calls=[],archive={history:async q=>{calls.push(q);return q.before===null?page([fact()],'opaque'):page([fact({id:'e',created:1799999999})]);}};
 const result=await read(archive);assert.equal(result.rows.length,2);assert.equal(result.historyComplete,false);assert.deepEqual(calls.map(c=>[c.category,c.before]),[['exchange',null],['exchange','opaque']]);assert.match(result.rows[0].lines[0],/1 USDC → 1 NACKL/);
 const r=fact();r.payload.amountIn='9007199254740993';const big=await read({history:async()=>page([r])});assert.match(big.rows[0].lines[0],/9007199254.740993 USDC/);
});
test('contract fact deduplicates both device and local note by operation ID or receipt ID',async()=>{
 for(const by of ['operation','receipt']){const e=entry();e.receipt_id='c'.repeat(64);e.received_nano=e.quote.amount_out_nano;e.outcome='delivered';e.execution=true;
 const r=fact({operationId:by==='operation'?e.message_id:null,receipts:by==='receipt'?[e.receipt_id]:[]});const result=await read({history:async()=>page([r,note(e)])},[e]);assert.equal(result.rows.length,1);assert.equal(result.rows[0].device,undefined);assert.equal(result.rows[0].id,r.id);assert.equal(result.rows[0].local,by==='operation');}
});
test('local proven completion outranks an older pending device note; archive never changes the financial journal',async()=>{
 const old=entry(),done=entry();done.outcome='refunded';done.execution=true;done.receipt_id='c'.repeat(64);done.received_nano=done.quote.amount_in_nano;
 const corrupt=structuredClone(note(old));corrupt.payload.quote.amount_in_nano='2';await assert.rejects(read({history:async()=>page([corrupt])},[done]));
 const before=JSON.stringify(done);const result=await read({history:async()=>page([note(old)])},[done]);assert.equal(result.rows.length,1);assert.match(result.rows[0].lines[1],/Возвращено/);assert.equal(result.rows[0].local,true);assert.equal(JSON.stringify(done),before);
 const pending=entry(),f=fact({operationId:pending.message_id});const r=await read({history:async()=>page([f])},[pending]);assert.equal(r.rows.length,1);assert.equal(pending.outcome,'pending');
});
test('failed continuation, repeated cursor, repeated row or advancing time never return partial success',async()=>{
 for(const mode of ['error','cursor','duplicate','newer','empty']){let n=0;const archive={history:async()=>{if(n++===0)return page([fact()],'opaque');if(mode==='error')throw new Error('ARCHIVE_NETWORK');return page(mode==='empty'?[]:[fact({id:mode==='duplicate'?'f':'e',created:mode==='newer'?1800000020:1799999999})],mode==='cursor'||mode==='empty'?'opaque':null);}};await assert.rejects(read(archive));}
});
test('wrong wallet/DApp, unrelated participant, malformed amounts, currency, note and alias fail closed',async()=>{
 for(const patch of [r=>r.payload.user=B,r=>r.payload.recipient=CONFIG.dapp.replace(/^./,'f')+'::'+A.slice(2),r=>r.payload.amountIn=9007199254740993,r=>r.payload.amountOut='0',r=>r.payload.toToken='3',r=>r.metadata.output_message_ids=['bad'],r=>r.metadata.operation_id='bad',r=>r.created=NaN,r=>r.source='device']){const r=fact();patch(r);if(r.payload.user===B)r.payload.recipient=B;await assert.rejects(read({history:async()=>page([r])}));}
 for(const patch of [r=>r.payload.quote.wallet=B,r=>r.payload.message_id='e'.repeat(64),r=>r.payload.created_at++,r=>r.payload.receipt_id='bad',r=>r.payload.outcome='other']){const r=note();patch(r);await assert.rejects(read({history:async()=>page([r])}));}
 await assert.rejects(read({history:async()=>({...page([]),wallet:CONFIG.dapp+'::'+B.slice(2)})}));
 const r=fact({operationId:entry().message_id});r.payload.amountIn='2';await assert.rejects(read({history:async()=>page([r])},[entry()]));
});
test('more than 100 archive rows still use native page parser without an artificial history truncation',async()=>{
 let n=0;const archive={history:async()=>{const i=n++;const records=Array.from({length:20},(_,j)=>fact({id:'a',created:1800000000-(i*20+j)}));records.forEach((r,j)=>r.id=(10000-i*20-j).toString(16).padStart(64,'0'));return page(records,i<5?'cursor'+i:null);}};
 const r=await read(archive);assert.equal(r.rows.length,120);assert.equal(n,6);
});
test('cancellation discards a late archive page',async()=>{
 const controller=new AbortController();await assert.rejects(read({history:async()=>{controller.abort();return page([]);}},[],controller.signal));
});
test('savedHistory synchronizes public local notes once, retries failed upload and never modifies journal state',async()=>{
 const e=entry(),identity={name:'Synthetic_1',publicKey:e.signer,binding:{address:A}},access=new AbortController();let puts=0,reads=0;
 const archive={exchangePut:async({entries})=>{puts++;assert.equal(entries.length,1);if(puts===1)throw new Error('ARCHIVE_NETWORK');},history:async()=>{reads++;return page([note(e)]);}};
 const service=new WalletExchange({archive,session:{identity,actionSignal:access.signal},vault:{operationState:async()=>({blocked:true,records:[{version:1,kind:'exchange',entry:e}]})},abi:{},now:()=>NOW});
 for(let i=0;i<3;i++){const r=await service.savedHistory();assert.equal(r.rows.length,1);assert.equal(r.blocked,true);assert.equal(r.records[0].entry.outcome,'pending');}assert.equal(puts,2);assert.equal(reads,3);
});
test('savedHistory keeps local recovery controls on read failure and cancels after lock',async()=>{
 const e=entry(),identity={publicKey:e.signer,binding:{address:A}},access=new AbortController(),archive={exchangePut:async()=>{},history:async()=>{throw new Error('ARCHIVE_NETWORK');}};
 const service=new WalletExchange({archive,session:{identity,actionSignal:access.signal},vault:{operationState:async()=>({records:[{version:1,kind:'exchange',entry:e}]})},abi:{}});
 await assert.rejects(service.savedHistory(),error=>error.message==='ARCHIVE_NETWORK'&&error.localRows.length===1&&error.localRows[0].local===true&&error.localRecords[0].entry.outcome==='pending');
 let release;archive.history=async()=>{await new Promise(r=>release=r);return page([]);};const pending=service.savedHistory();while(!release)await new Promise(r=>setTimeout(r,0));access.abort();release();await assert.rejects(pending);
});
test('concurrent background sync/read serialize uploads; reopening retries persisted notes without another payment',async()=>{
 const e=entry(),identity={publicKey:e.signer,binding:{address:A}},access=new AbortController();let puts=0;
 const dependencies={archive:{exchangePut:async()=>{puts++;},history:async()=>page([note(e)])},session:{identity,actionSignal:access.signal},vault:{operationState:async()=>({records:[{version:1,kind:'exchange',entry:e}]})},abi:{},now:()=>NOW};
 const service=new WalletExchange(dependencies);await Promise.all([service.syncHistoryNotes(),service.syncHistoryNotes(),service.savedHistory()]);assert.equal(puts,1);
 const reopened=new WalletExchange(dependencies);await reopened.syncHistoryNotes();assert.equal(puts,2);
});
