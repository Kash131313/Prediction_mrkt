// Read-only public Test13 identity; no wallet files, secrets or signing.
import {readFile} from 'node:fs/promises';
import assert from 'node:assert/strict';
import init,{execute} from '../public/sdk/fourall_web_chain.js';
import {fetchAccount} from '../src/core/read-network.js';
import {creationOptions,creationQuote} from '../src/core/event-creation.js';
import {CONFIG} from '../src/config.js';
await init({module_or_path:await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm',import.meta.url))});
const contracts=JSON.parse(await readFile(new URL('../src/generated/contracts.json',import.meta.url))),saved=process.argv.includes('--saved-snapshot'),privateMode=process.argv.includes('--private');
const account=saved?JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account:await fetchAccount(CONFIG.market),now=Math.floor(Date.now()/1000);
const run=r=>JSON.parse(execute(JSON.stringify({account,address:CONFIG.market,abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now,...r})));
const snapshot={get:async(name,input={})=>run({op:'getter',name,input})},wallet='0:5b1f1569aaf12e9de5aa377fbb0c017cc1f53818c94366cd0763d304f61e4b77';
const rows=[];
for(const tokenId of [1,2,3])for(const wantsFee of (privateMode?[false]:[false,true])){
 const q=await creationOptions(snapshot,wallet,tokenId,wantsFee,now,undefined,{privateMode});
 const duration=Math.min(q.maxDuration,Math.max(q.minDuration+60,600));
 const draft={title:'Read only creation check',outcomes:['Yes','No'],category:privateMode?'private':'other',source:'https://example.org/result',conditions:'Read only check; no event is created.',bettingDeadline:now+Math.max(1,duration-1),deadline:now+duration,tokenId,wantsFee};
 if(privateMode)draft.privateBet={opponent:'0:'+'b'.repeat(64),creatorOutcome:2,stakeNano:q.minNano};
 assert.equal(creationQuote(q,draft,now).amountNano,((privateMode?BigInt(q.minNano):BigInt(q.depositNano))+BigInt(q.feeNano)).toString());
 rows.push({tokenId,wantsFee,depositNano:q.depositNano,feeNano:q.feeNano,...(privateMode?{publicationHalfNano:q.publicationHalfNano,minStakeNano:q.minNano}:{}),creatorPercent:q.creatorPercent,minDuration:q.minDuration,maxDuration:q.maxDuration});
}
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,privateMode,accountSource:saved?'saved_public_snapshot':'live_network',marketCode:run({op:'inspect'}).codeHash,rows,sentTransactions:0},null,2));
