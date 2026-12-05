// Public data only. The address below is artificial, never a signing identity.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { fetchAccount } from '../src/core/read-network.js';
import { publicBetOptions, publicBetQuote } from '../src/core/public-bet.js';
import { readPublicCatalog } from '../src/core/market.js';
import { CONFIG } from '../src/config.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const saved = process.argv.includes('--saved-snapshot');
const account = saved ? JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account
  : await fetchAccount(CONFIG.market), now = Math.floor(Date.now()/1000);
const run = request => JSON.parse(execute(JSON.stringify({ account, address:CONFIG.market, abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now,...request })));
const snapshot = { get:async(name,input={})=>run({op:'getter',name,input}) };
const events = await readPublicCatalog(snapshot), event = events.find(e=>e.status===1&&e.bettingDeadline>now);
assert.ok(event,'No open public event in this snapshot');
const options = await publicBetOptions(snapshot,'0:'+'a'.repeat(64),event.id,now);
for(const outcome of options.outcomes) assert.equal(publicBetQuote(options,{tokenId:options.tokenId,outcomeIndex:outcome.index,amountNano:options.minNano}).amountNano,options.minNano);
await assert.rejects(publicBetOptions(snapshot,event.creator,event.id,now),/BET_UNAVAILABLE/);
console.log(JSON.stringify({checkedAt:new Date().toISOString(),accountSource:saved?'saved_public_snapshot':'live_network',readOnly:true,
  marketCode:run({op:'inspect'}).codeHash,eventId:event.id,tokenId:options.tokenId,minNano:options.minNano,maxNano:options.maxNano,
  platformPercent:options.platformPercent,creatorPercent:options.creatorPercent,bothOutcomesChecked:true,creatorBlocked:true,sentTransactions:0},null,2));
