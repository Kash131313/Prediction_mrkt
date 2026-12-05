import {withReferenceClaim} from '../testing/settlement-reference.js';
// Read-only public PM account. No wallet files, signing, sending or credentials.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {CONFIG} from '../src/config.js';
import {canonicalAddress} from '../src/core/bytes.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const c=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url))),saved=process.argv.includes('--saved-snapshot');
const account=saved?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market),now=Math.floor(Date.now()/1000);
const run=r=>JSON.parse(execute(JSON.stringify({account,address:CONFIG.market,abi:JSON.stringify(c.pm),decodeAbi:JSON.stringify(c.pmDecode),now,...r})));
const snapshot=withReferenceClaim({get:async(name,input={})=>run({op:'getter',name,input})}),events=(await snapshot.get('events')).events;
let checked=0,payable=0,positions=0;
for(const [eventId,event]of Object.entries(events)){
 if(!['5','6'].includes(event.status))continue;
 const wallets=new Set([canonicalAddress(event.creator,CONFIG.dapp)]);
 const count=Number((await snapshot.get('getEventBetCount',{eventId})).value0);
 if(count){const betId=(await snapshot.get('getEventBetIdAt',{eventId,index:'0'})).value0;wallets.add(canonicalAddress((await snapshot.get('getPosition',{betId})).owner,CONFIG.dapp));}
 for(const wallet of wallets){
  const native=run({op:'nativeClaimQuote',wallet,eventId}),reference=(await readMarketSettlement(snapshot,wallet,eventId,now)).claim;
  assert.deepEqual({tokenId:native.tokenId,totalAmountNano:native.totalAmountNano,positions:native.positions},reference);
  checked++;positions+=native.positions.length;if(native.totalAmountNano!=='0')payable++;
 }
}
assert.ok(checked>0);
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,accountSource:saved?'saved_public_snapshot':'live_network',marketCode:run({op:'inspect'}).codeHash,quotesChecked:checked,payableQuotes:payable,payablePositions:positions,sentTransactions:0},null,2));
