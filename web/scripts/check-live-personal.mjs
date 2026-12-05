// Public Test13 identity only. No wallet files, secrets, signing or submission.
import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { fetchAccount } from '../src/core/read-network.js';
import { readPersonalMarket } from '../src/core/personal-market.js';
import { CONFIG } from '../src/config.js';
await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const contracts = JSON.parse(await readFile(new URL('../src/generated/contracts.json', import.meta.url)));
const f = JSON.parse(await readFile(new URL('../tests/fixtures/wallet-notification-identity.json', import.meta.url))).find(f => f.name === 'Test13');
const account = await fetchAccount(CONFIG.market), now = Math.floor(Date.now() / 1000);
const run = request => JSON.parse(execute(JSON.stringify({ account, address: CONFIG.market,
  abi: JSON.stringify(contracts.pm), decodeAbi: JSON.stringify(contracts.pmDecode), now, ...request })));
const info = run({ op: 'inspect' });
const result = await readPersonalMarket({ codeHash: info.codeHash, get: async (name, input = {}) => run({ op: 'getter', name, input }) }, f.address);
console.log(JSON.stringify({ checkedAt: new Date().toISOString(), readOnly: true, name: f.name,
  wallet: result.wallet, marketCode: info.codeHash, rating: `${result.profile.rating}/1000`,
  created: result.created.length, invitations: result.invited.length, events: result.events.length,
  positions: result.positions.length, owned: result.positions.filter(p => p.owned).length,
  sold: result.positions.filter(p => !p.owned).length, sentTransactions: 0 }, null, 2));
