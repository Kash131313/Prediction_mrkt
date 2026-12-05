// Public account read only. No wallet files, signing, commands or submissions.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {CONFIG} from '../src/config.js';
import {canonicalAddress} from '../src/core/bytes.js';
import {readMarketSettlement} from '../src/core/market-settlement.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const saved=process.argv.includes('--saved-snapshot'),account=saved?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market);
const now=Math.floor(Date.now()/1000),run=input=>JSON.parse(execute(JSON.stringify({account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now,...input})));
const snapshot={claim:async(wallet,eventId)=>run({op:'nativeClaimQuote',wallet,eventId}),get:async(name,input={})=>run({op:'getter',name,input})};
const events=(await snapshot.get('events')).events;let count=0,payable=0;const statuses={};
for(const [eventId,e]of Object.entries(events)){
 const wallet=canonicalAddress(e.creator,CONFIG.dapp),view=await readMarketSettlement(snapshot,wallet,eventId,now);
 assert.equal(view.eventId,eventId);assert.equal(view.claim.tokenId,view.tokenId);
 assert.equal(view.claim.positions.reduce((n,p)=>n+BigInt(p.amountNano),0n).toString(),view.claim.totalAmountNano);
 count++;statuses[view.status]=(statuses[view.status]||0)+1;if(view.claim.totalAmountNano!=='0')payable++;
}
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,accountSource:saved?'saved_public_snapshot':'live_network',marketCode:run({op:'inspect'}).codeHash,eventsChecked:count,statuses,creatorsWithPayablePositions:payable,sentTransactions:0},null,2));
