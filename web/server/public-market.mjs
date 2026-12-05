import { readFile } from 'node:fs/promises';
import init, { execute } from '../public/sdk/fourall_web_chain.js';
import { readPublicCatalog } from '../src/core/market.js';
import { CONFIG } from '../src/config.js';
import { fetchAccount } from '../src/core/read-network.js';

// Same compiled browser engine and catalog validation; no second market implementation.
export function publicMarketReader({ fetchImpl = fetch, ttl = 15_000 } = {}) {
  let ready, pending, cached, at = 0;
  async function load() {
    ready ||= (async () => {
      const root = new URL('../', import.meta.url);
      await init({ module_or_path: await readFile(new URL('public/sdk/fourall_web_chain_bg.wasm', root)) });
      return JSON.parse(await readFile(new URL('src/generated/contracts.json', root), 'utf8'));
    })();
    const contracts = await ready;
    const account = await fetchAccount(CONFIG.market, { fetchImpl });
    const now = Math.floor(Date.now() / 1000);
    const events = await readPublicCatalog({ get: async (name, input = {}) => JSON.parse(execute(JSON.stringify({
      op: 'getter', account, address: CONFIG.market, abi: JSON.stringify(contracts.pm), decodeAbi: JSON.stringify(contracts.pmDecode), name, input, now }))) });
    const result = { events, checkedAt: new Date().toISOString() };
    cached = result; at = Date.now(); return result;
  }
  return async () => {
    if (cached && Date.now() - at < ttl) return structuredClone(cached);
    pending ||= load().finally(() => { pending = null; });
    return structuredClone(await pending);
  };
}
