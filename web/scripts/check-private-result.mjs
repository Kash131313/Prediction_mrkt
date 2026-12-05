// Read-only public account verification; no wallet file, secrets or commands.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {CONFIG} from '../src/config.js';
import {canonicalAddress} from '../src/core/bytes.js';
import {privateResultQuote} from '../src/core/private-result.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const c=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url))),saved=process.argv.includes('--saved-snapshot');
const account=saved?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market);
const now=Math.floor(Date.now()/1000),run=r=>JSON.parse(execute(JSON.stringify({account,address:CONFIG.market,abi:JSON.stringify(c.pm),decodeAbi:JSON.stringify(c.pmDecode),now,...r})));
const cache=new Map(),snapshot={claim:async(wallet,eventId)=>run({op:'nativeClaimQuote',wallet,eventId}),get:async(name,input={})=>{const key=JSON.stringify([name,input]);if(!cache.has(key))cache.set(key,run({op:'getter',name,input}));return structuredClone(cache.get(key));}};
const events=(await snapshot.get('events')).events;let checked=0,eligible=0,unavailable=0;
for(const [eventId,event]of Object.entries(events)){
 if(event.isPrivate!==true)continue;checked++;
 for(const participant of [event.creator,event.opponent])for(const confirm of [false,true]){
  const wallet=canonicalAddress(participant,CONFIG.dapp);
  try{const q=await privateResultQuote(snapshot,wallet,eventId,now,{winner:confirm?Number(event.pendingWinner):1},{confirm});assert.equal(q.confirm,confirm);eligible++;}
  catch(error){if(error.message!=='PRIVATE_RESULT_UNAVAILABLE')throw error;unavailable++;}
 }
}
assert.ok(checked>0,'No private events to check');
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,accountSource:saved?'saved_public_snapshot':'live_network',marketCode:run({op:'inspect'}).codeHash,privateEventsChecked:checked,eligibleActions:eligible,currentlyUnavailable:unavailable,sentTransactions:0},null,2));
