import {adminEntry} from './admin-operation-store.js';
import {validateExchangeEntry} from './exchange-model.js';
import { CONFIG, dappFor } from '../config.js';
import { readGraphQL, deadline } from './read-network.js';
import { readFinalized } from './transfer-network.js';
import { validateTransferEntry } from './transfer-model.js';
import { validateMarketAction } from './market-action-model.js';

export function finalizedCursor(timestamp) {
  if (!Number.isSafeInteger(timestamp) || timestamp < 0 || timestamp > 0xffffffff) throw new Error('HISTORY_RANGE');
  const value = timestamp.toString(16); return (value.length - 1).toString(16) + value;
}
// Every page, finality and retention floor must come from the same official
// node. A missing index alone, local time or pageInfo=false never prove failure.
export const readTransferHistory = (entry, options) => readHistory(entry, options, validateTransferEntry, 'transferHistory');
export const readMarketActionHistory = (entry, options) => readHistory(entry, options, validateMarketAction, 'marketActionHistory');
export const readExchangeHistory=(entry,options)=>readHistory(entry,options,validateExchangeEntry,'exchangeHistory');
export const readAdminActionHistory=(entry,options)=>readHistory(entry,options,adminEntry,'adminActionHistory');
async function readHistory(entry, { chain, signal, fetchImpl = fetch, pause, maxAttempts } = {}, validate, op) {
  entry = validate(entry);
  const start = Math.max(0, entry.created_at - 1801), until = entry.expires_at + 1;
  for (const endpoint of CONFIG.graphql) {
    signal?.throwIfAborted(); const request = deadline(signal, 12_000);
    const options = { endpoint, signal: request.signal, fetchImpl, ...(maxAttempts?{maxAttempts}:{}), ...(pause ? { pause } : {}) };
    try {
      const finalized = await readFinalized(options);
      if (finalized <= entry.expires_at + 1) continue;
      const pages = []; let after = finalizedCursor(start);
      for (let index = 0; index < 8; index++) {
        request.signal.throwIfAborted();
        if (!after || after.length > 512 || /\p{Cc}/u.test(after)) throw new Error('HISTORY_CURSOR');
        const query = `{blockchain{account(account_id:"${entry.wallet.slice(2)}",dapp_id:"${dappFor(entry.wallet)}"){transactions(first:500,after:${JSON.stringify(after)},before:"${finalizedCursor(until)}",allow_latest_inconsistent_data:false){edges{cursor node{id account_addr boc status_name}}pageInfo{hasNextPage}}}}}`;
        const data = await readGraphQL(query, options); pages.push({ data });
        const input = { op, entry, finalized, pages, dapp: CONFIG.dapp };
        let proof = await chain.call(input, { signal: request.signal });
        if (proof.state === 'needRetention') {
          const data = await readGraphQL('{blockchain{transactions(first:1,allow_latest_inconsistent_data:false){edges{node{id boc status_name}}}}}', options);
          proof = await chain.call({ ...input, retention: { data } }, { signal: request.signal });
        }
        if (proof.state === 'found') return { message: proof.message };
        if (proof.state === 'absent') return { entry: validate(proof.entry) };
        if (proof.state !== 'continue') throw new Error('HISTORY_INCOMPLETE');
        after = proof.after;
      }
    } catch { signal?.throwIfAborted(); }
    finally { request.close(); }
  }
  return null;
}
