// Public account reads only; no wallet file, keys, signing or submission.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {CONFIG} from '../src/config.js';
import {canonicalAddress} from '../src/core/bytes.js';
import {publicationQuote} from '../src/core/private-publication.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const c=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url)));
const saved=process.argv.includes('--saved-snapshot');
const account=saved?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market);
const now=Math.floor(Date.now()/1000),run=r=>JSON.parse(execute(JSON.stringify({account,address:CONFIG.market,abi:JSON.stringify(c.pm),decodeAbi:JSON.stringify(c.pmDecode),now,...r})));
const snapshot={get:async(name,input={})=>run({op:'getter',name,input})};
const events=(await snapshot.get('events')).events;
let checked=0,available=0,unavailable=0;
for(const [eventId,event]of Object.entries(events)) {
 if(event.isPrivate!==true)continue;
 const meta=await snapshot.get('getPrivateBetMeta',{eventId});
 for(const field of ['creatorPublicationApproved','opponentPublicationApproved','requiredPublicDeposit'])assert.equal(meta[field],event[field]);
 checked++;
 // Probe eligibility using an existing on-chain participant; never print the
 // private event text or use a real secret. Unavailable cases must fail closed.
 const wallet=canonicalAddress(event.creator,CONFIG.dapp);
 try {const quote=await publicationQuote(snapshot,wallet,eventId,now);assert.equal(quote.amountNano,(BigInt(event.requiredPublicDeposit)/2n).toString());available++;}
 catch(error){if(!['PUBLICATION_UNAVAILABLE','PUBLICATION_ZERO_DEPOSIT'].includes(error.message))throw error;unavailable++;}
}
assert.ok(checked>0,'No private event is available to verify getter shapes');
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,accountSource:saved?'saved_public_snapshot':'live_network',marketCode:run({op:'inspect'}).codeHash,privateGetterShapesChecked:checked,currentlyAvailable:available,currentlyUnavailable:unavailable,sentTransactions:0},null,2));
