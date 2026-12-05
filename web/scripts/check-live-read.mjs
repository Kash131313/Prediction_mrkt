// Read-only mainnet compatibility check. No wallet files, signing or /messages calls.
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { CONFIG } from '../src/config.js';
import { fetchAccount } from '../src/core/read-network.js';

await init({ module_or_path: await readFile(new URL('../public/sdk/fourall_web_chain_bg.wasm', import.meta.url)) });
const assets = new URL('../../contracts/', import.meta.url);
const abi = await readFile(new URL('PredictionMarketV5.abi.json', assets), 'utf8');
const decodeAbi = await readFile(new URL('PredictionMarketV5_decode.abi.json', assets), 'utf8');
const account = await fetchAccount(CONFIG.market);
const run = (op, extra = {}) => JSON.parse(execute(JSON.stringify({ op, account, address: CONFIG.market, abi, decodeAbi,
  now: Math.floor(Date.now() / 1000), ...extra })));
const info = run('account');
const total = run('getter', { name: 'getTotalEvents', input: {} });
const last = run('getter', { name: 'getEventMeta', input: { eventId: total.value0 } });
await mkdir(new URL('../artifacts/', import.meta.url), { recursive: true });
await writeFile(new URL('../artifacts/public-market-snapshot.json', import.meta.url), JSON.stringify({ account, info, total, last }, null, 2));
console.log(JSON.stringify({ readOnly: true, address: info.address, codeHash: info.codeHash, totalEvents: total.value0,
  lastEventStatus: last.status, wasm: 'tvm-sdk v3.0.2.an', sentTransactions: 0 }, null, 2));
