// Read-only public account inspection. No wallet files, signatures or sending.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {CONFIG} from '../src/config.js';
import {canonicalAddress} from '../src/core/bytes.js';
import {secondaryQuote} from '../src/core/secondary-market.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const c=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url))),saved=process.argv.includes('--saved-snapshot');
const account=saved?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market),now=Math.floor(Date.now()/1000);
const run=r=>JSON.parse(execute(JSON.stringify({account,address:CONFIG.market,abi:JSON.stringify(c.pm),decodeAbi:JSON.stringify(c.pmDecode),now,...r})));
const snapshot={secondary:async(wallet,request)=>run({op:'nativeSecondaryQuote',wallet,...request})};
const total=Number(run({op:'getter',name:'getActiveListingCount',input:{}}).value0);
assert.ok(Number.isSafeInteger(total)&&total>=0&&total<=10000);
const ids=new Set();let sellerQuotes=0,purchaseQuotes=0,expired=0;
for(let offset=0;offset<total;offset+=100){
 const limit=Math.min(100,total-offset),page=run({op:'getter',name:'getActiveListingIdsPage',input:{offset:String(offset),limit:String(limit)}}).value0;
 assert.equal(page.length,limit);
 for(const betId of page){
  assert.ok(!ids.has(betId));ids.add(betId);
  const listing=run({op:'getter',name:'getListing',input:{betId}}),eventId=listing.eventId,wallet=canonicalAddress(listing.seller,CONFIG.dapp);
  const cancel=await secondaryQuote(snapshot,wallet,{action:'cancel',eventId,betId});assert.equal(cancel.currentPriceNano,listing.price);sellerQuotes++;
  const meta=run({op:'getter',name:'getEventMeta',input:{eventId}});
  if(meta.status!=='1'||Number(meta.deadline)<=now){expired++;continue;}
  const edit=await secondaryQuote(snapshot,wallet,{action:'edit',eventId,betId});assert.equal(edit.currentPriceNano,listing.price);sellerQuotes++;
  // Artificial public address is only a read context, never a wallet or signer.
  const unavailable=new Set([wallet,canonicalAddress(meta.creator,CONFIG.dapp),canonicalAddress(meta.opponent,CONFIG.dapp)]);
  const buyer=['a','b','c','d'].map(ch=>'0:'+ch.repeat(64)).find(a=>!unavailable.has(a));
  assert.ok(buyer);const buy=await secondaryQuote(snapshot,buyer,{action:'purchase',eventId,betId});assert.equal(buy.priceNano,listing.price);purchaseQuotes++;
 }
}
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,accountSource:saved?'saved_public_snapshot':'live_network',marketCode:run({op:'inspect'}).codeHash,activeListings:total,sellerQuotes,purchaseQuotes,expiredListings:expired,sentTransactions:0},null,2));
