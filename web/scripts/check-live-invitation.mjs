// Public, already published event only. No wallet files, secrets or signing.
import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { fetchAccount } from '../src/core/read-network.js';
import { acceptanceQuote } from '../src/core/invitation-acceptance.js';
import { small, boolean } from '../src/core/market.js';
import { CONFIG } from '../src/config.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const saved = process.argv.includes('--saved-snapshot');
const account = saved ? JSON.parse(await readFile(new URL('../artifacts/public-market-snapshot.json',import.meta.url))).account
  : await fetchAccount(CONFIG.market), now = Math.floor(Date.now()/1000), eventId = '6';
const run = request => JSON.parse(execute(JSON.stringify({ account, address: CONFIG.market, abi: JSON.stringify(contracts.pm),
  decodeAbi: JSON.stringify(contracts.pmDecode), now, ...request })));
const snapshot = { get: async (name, input = {}) => run({ op:'getter',name,input }) };
const info = run({ op:'inspect' }), meta = await snapshot.get('getEventMeta',{eventId});
assert.equal(boolean(meta.isPrivate),true); assert.equal(boolean(meta.isPublished),true);
const side = await snapshot.get('getPrivateBetMeta',{eventId});
assert.equal(small(side.creatorOutcome,2)+small(side.opponentOutcome,2),3);
const configs = await snapshot.get('eventConfigs'); assert.ok(Object.hasOwn(configs.eventConfigs,eventId));
const platformPercent = small(configs.eventConfigs[eventId].platformPercent,100);
await assert.rejects(acceptanceQuote(snapshot,meta.opponent,eventId,now),/INVITATION_UNAVAILABLE/);
console.log(JSON.stringify({checkedAt:new Date().toISOString(),readOnly:true,accountSource:saved?'saved_public_snapshot':'live_network',eventId,marketCode:info.codeHash,
  platformPercent,creatorOutcome:side.creatorOutcome,opponentOutcome:side.opponentOutcome,
  closedInvitationBlocked:true,sentTransactions:0},null,2));
