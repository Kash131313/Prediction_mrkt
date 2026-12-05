import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {secondaryQuote,secondaryTerms,readSecondaryMarket} from '../src/core/secondary-market.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const A='0:'+'a'.repeat(64),B='0:'+'b'.repeat(64),C='0:'+'c'.repeat(64),Z='0:'+'0'.repeat(64),NOW=1800000000;
function full(param,value){
 if(param.type.startsWith('map('))return Object.fromEntries(Object.entries(value||{}).map(([k,v])=>[k,full({type:'tuple',components:param.components},v)]));
 if(param.type==='tuple')return Object.fromEntries(param.components.map(p=>[p.name,full(p,value?.[p.name])]));
 if(value!==undefined)return value;if(param.type==='bool')return false;if(param.type==='address')return Z;if(param.type==='string')return '';return '0';
}
function fixture(action='purchase'){
 const listed=action!=='create';
 const data={getPosition:{eventId:'73',owner:B,poolKind:'2',claimed:false,listed,askPrice:listed?'9007199254740993':'0'},getListing:{eventId:'73',seller:B,active:true,price:'9007199254740993'},getEventMeta:{creator:C,opponent:Z,isPrivate:false,status:'1',deadline:String(NOW+1)},events:{events:{'73':{status:'1',deadline:String(NOW+1)}}},eventConfigs:{eventConfigs:{'73':{secondarySalePercent:'2',secondaryListingFee:'340282366920938463463374607431768211455'}}},getEventToken:{value0:'3'},revenueAddress:{revenueAddress:C}};
 const calls=[];
 async function native(wallet,request){
  const getters=[];
  for(let i=0;i<200;i++){
   const q=JSON.parse(execute(JSON.stringify({op:'nativeSecondaryQuote',wallet,now:NOW,...request,getters,decodeAbi:JSON.stringify(contracts.pmDecode)})));
   if(!q.need)return q;
   const {name,input}=q.need;calls.push([name,input]);if(!data[name])throw new Error('MISSING_'+name);
   const schema=contracts.pmDecode.functions.find(f=>f.name===name).outputs;
   getters.push({name,input,output:Object.fromEntries(schema.map(p=>[p.name,full(p,data[name][p.name])]))});
  }throw new Error('TEST_BOUND');
 }
 const snapshot={secondary:native};
 const quote=(wallet=action==='purchase'?A:B,betId='101')=>secondaryQuote(snapshot,wallet,{action,eventId:'73',betId});
 return {data,calls,native,snapshot,quote};
}
test('original seller quote preserves all currencies, u128 fee and u64 position IDs',async()=>{
 for(const action of ['create','edit','cancel'])for(const token of ['1','2','3']){
  const f=fixture(action);f.data.getEventToken.value0=token;const q=await f.quote(B,'18446744073709551615');
  assert.equal(q.betId,'18446744073709551615');assert.equal(q.tokenId,Number(token));assert.equal(q.currentPriceNano,action==='create'?'0':'9007199254740993');assert.equal(q.feeNano,action==='create'?'340282366920938463463374607431768211455':'0');
 }
});
test('seller rejects stale or foreign position, private pool, claimed position and expired event',async()=>{
 for(const [key,value]of [['owner',A],['eventId','74'],['poolKind','1'],['claimed',true],['listed',true]]){const f=fixture('create');f.data.getPosition[key]=value;await assert.rejects(f.quote());}
 for(const action of ['create','edit']){const f=fixture(action);f.data.events.events['73'].deadline=String(NOW);await assert.rejects(f.quote());}
 const f=fixture('cancel');f.data.events.events['73'].status='6';f.data.events.events['73'].deadline='0';assert.equal((await f.quote()).action,'cancel');
});
test('seller checks listing price, seller, commission and revenue; zero fee needs no recipient getter',async()=>{
 for(const [key,value]of [['seller',A],['price','5'],['active',false],['eventId','74']]){const f=fixture('edit');f.data.getListing[key]=value;await assert.rejects(f.quote());}
 const bad=fixture('create');bad.data.eventConfigs.eventConfigs['73'].secondarySalePercent='101';await assert.rejects(bad.quote());
 const zero=fixture('create');zero.data.eventConfigs.eventConfigs['73'].secondaryListingFee='0';delete zero.data.revenueAddress;assert.equal((await zero.quote()).feeRecipient,'');
});
test('purchase preserves exact maximum price, currency, seller and commission',async()=>{
 for(const token of ['1','2','3']){const f=fixture();f.data.getEventToken.value0=token;const q=await f.quote(A,'9007199254740993');assert.equal(q.priceNano,'9007199254740993');assert.equal(q.seller,B);assert.equal(q.salePercent,2);assert.equal(q.feeRecipient,C);assert.equal(q.betId,'9007199254740993');}
});
test('purchase refuses self purchase, creator, private opponent, expiry, changed price and unavailable data',async()=>{
 for(const wallet of [B,C])await assert.rejects(fixture().quote(wallet));
 const opponent=fixture();opponent.data.getEventMeta.isPrivate=true;opponent.data.getEventMeta.opponent=A;await assert.rejects(opponent.quote());
 for(const [getter,key,value]of [['getEventMeta','deadline',String(NOW)],['getEventMeta','status','3'],['getPosition','claimed',true],['getPosition','owner',C],['getPosition','askPrice','2'],['getListing','price','0'],['getListing','active',false],['getEventToken','value0','4'],['revenueAddress','revenueAddress',Z]]){const f=fixture();f.data[getter][key]=value;await assert.rejects(f.quote());}
 for(const getter of ['getListing','getPosition','getEventMeta','eventConfigs','revenueAddress','getEventToken']){const f=fixture();delete f.data[getter];await assert.rejects(f.quote());}
});
test('browser boundary rejects mismatched event, quote, cancellation, missing native calculator and ambiguous IDs',async()=>{
 const f=fixture();await assert.rejects(secondaryQuote({},A,{action:'purchase',eventId:'73',betId:'101'}),/NATIVE_SECONDARY_REQUIRED/);
 for(const betId of ['0','01','0x65','18446744073709551616',101])await assert.rejects(f.quote(A,betId));
 const c=new AbortController();c.abort();await assert.rejects(secondaryQuote(f.snapshot,A,{action:'purchase',eventId:'73',betId:'101'},{signal:c.signal}));assert.equal(f.calls.length,0);
 const q=await f.quote();for(const patch of [{eventId:'74'},{betId:'102'},{action:'create'},{tokenId:4},{priceNano:'0'},{seller:A},{salePercent:101}])await assert.rejects(secondaryQuote({secondary:async()=>({...q,...patch})},A,{action:'purchase',eventId:'73',betId:'101'}));
 const terms=secondaryTerms(q);assert.notEqual(secondaryTerms({...q,priceNano:'5'}),terms);assert.notEqual(secondaryTerms({...q,salePercent:3}),terms);
});
test('native boundary pins production PM account and requires exact time and nonzero wallet',()=>{
 const base={op:'nativeSecondaryQuote',wallet:A,betId:'101',eventId:'73',action:'purchase',now:NOW,account:'invalid account',address:Z,decodeAbi:JSON.stringify(contracts.pmDecode)};
 for(const patch of [{},{now:-1},{now:4294967296},{now:NOW+0.1},{wallet:Z},{betId:'01'},{eventId:'0',action:'create'},{action:'unknown'}])assert.throws(()=>execute(JSON.stringify({...base,...patch})));
});
test('cancel during native response discards the reviewed quote',async()=>{
 const c=new AbortController(),f=fixture(),q=await f.quote();
 await assert.rejects(secondaryQuote({secondary:async()=>{c.abort();return q;}},A,{action:'purchase',eventId:'73',betId:'101'},{signal:c.signal}));
});
function bookFixture(count=1){
 const f=fixture(),ids=Array.from({length:count},(_,i)=>String(101+i));
 Object.assign(f.data.getPosition,{outcome:'1',amount:'2500000'});Object.assign(f.data.getEventMeta,{outcomeCount:'2'});
 f.data.getEventText={title:'Synthetic <script>offer</script>'};f.data.getOutcomeName={value0:'Yes'};
 f.data.getActiveListingCount={value0:String(count)};f.data.getActiveListingIdsPage={value0:ids};
 const page=({offset='0',limit=20,revision=null}={})=>f.native(A,{op:'nativeSecondaryPage',offset,limit,revision});
 return {...f,ids,page};
}
test('native book validates index and preserves original listing metadata and price',async()=>{
 const f=bookFixture(),p=await f.page();assert.equal(p.total,1);assert.equal(p.listings[0].price_nano,'9007199254740993');assert.equal(p.listings[0].amount_nano,'2500000');assert.equal(p.listings[0].bet_id,101);assert.equal(p.next_offset,null);
 const book=await readSecondaryMarket({secondaryPage:f.page},A);assert.equal(book.listings.length,1);assert.equal(book.revision,p.index_revision);
 const empty=await readSecondaryMarket({secondaryPage:bookFixture(0).page},A);assert.deepEqual(empty.listings,[]);
});
test('native book rejects duplicate, incomplete, oversize indexes and inconsistent listings',async()=>{
 const dup=bookFixture(2);dup.data.getActiveListingIdsPage.value0=['101','101'];await assert.rejects(dup.page());
 const incomplete=bookFixture(2);incomplete.data.getActiveListingIdsPage.value0=['101'];await assert.rejects(incomplete.page());
 const oversize=bookFixture(0);oversize.data.getActiveListingCount.value0='10001';await assert.rejects(oversize.page());
 for(const [getter,key,value]of [['getPosition','askPrice','1'],['getPosition','owner',C],['getPosition','claimed',true],['getListing','active',false],['getEventMeta','outcomeCount','3'],['getEventToken','value0','4']]){const f=bookFixture();f.data[getter][key]=value;await assert.rejects(f.page());}
});
test('native page binds revision and browser auto loads every page without partial success',async()=>{
 const f=bookFixture(21),first=await f.page(),second=await f.page({offset:'20',revision:first.index_revision});assert.equal(first.listings.length,20);assert.equal(second.listings.length,1);
 await assert.rejects(f.page({offset:'20',revision:'f'.repeat(64)}));await assert.rejects(f.page({offset:'20'}));await assert.rejects(f.page({offset:'01'}));await assert.rejects(f.page({limit:0}));
 let calls=0;const book=await readSecondaryMarket({secondaryPage:async request=>{calls++;return f.page(request);}},A);assert.equal(book.listings.length,21);assert.equal(calls,2);
 await assert.rejects(readSecondaryMarket({secondaryPage:async request=>{if(request.offset!=='0')throw new Error('READ_FAILED');return f.page(request);}},A),/READ_FAILED/);
 await assert.rejects(readSecondaryMarket({secondaryPage:async request=>{const p=await f.page(request);if(request.offset!=='0')p.index_revision='f'.repeat(64);return p;}},A),/SECONDARY_INDEX_CHANGED/);
});
test('offer UI escapes source text and uses local token icons without authorizing payment',async()=>{
 const {secondaryOffersHTML}=await import('../src/secondary-market-ui.js'),f=bookFixture(),book=await readSecondaryMarket({secondaryPage:f.page},A);
 const html=secondaryOffersHTML(book,'ru');assert.ok(!html.includes('<script>'));assert.ok(html.includes('&lt;script&gt;'));assert.ok(html.includes('/tokens/usdc.svg'));assert.ok(!html.includes('type="password"'));assert.ok(html.includes('Проверить условия покупки'));
 assert.ok(!secondaryOffersHTML({...book,wallet:B}).includes('data-offer='));assert.ok(!secondaryOffersHTML(book,'en',{enabled:false}).includes('data-offer='));
});
