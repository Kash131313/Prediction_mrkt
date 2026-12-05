import { CONFIG, dappFor } from '../config.js';
import { canonicalAddress } from './bytes.js';

export function deadline(parent, ms) {
  const controller = new AbortController();
  const abort = () => controller.abort(parent.reason);
  if (parent?.aborted) abort(); else parent?.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(() => controller.abort(new DOMException('Timeout', 'TimeoutError')), ms);
  return { signal: controller.signal, close() { clearTimeout(timer); parent?.removeEventListener('abort', abort); } };
}
function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    signal.throwIfAborted();
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, ms);
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    signal.addEventListener('abort', abort, { once: true });
  });
}

// Official SDK3 endpoints and bounded retry, shared by browser and MCP.
// Never send a wallet secret or use an arbitrary user-supplied proxy URL.
export async function readGraphQL(query, { signal, fetchImpl = fetch, pause = wait, select = value => value, missingCode = 'CHAIN_QUERY_FAILED', endpoint, maxAttempts = 8 } = {}) {
  if (typeof query !== 'string' || query.length > 64 * 1024) throw new Error('CHAIN_QUERY_INVALID');
  if (endpoint !== undefined && !CONFIG.graphql.includes(endpoint)) throw new Error('CHAIN_QUERY_INVALID');
  if(!Number.isInteger(maxAttempts)||maxAttempts<1||maxAttempts>8)throw Error('CHAIN_QUERY_INVALID');
  const overall = deadline(signal, 35_000);
  let code = 'CHAIN_NETWORK', delay = 0;
  try {
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      overall.signal.throwIfAborted();
      if (delay) await pause(delay, overall.signal);
      const request = deadline(overall.signal, 9_000);
      try {
        const response = await fetchImpl(endpoint || CONFIG.graphql[0], { method: 'POST', mode: 'cors',
          credentials: 'omit', redirect: 'error', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query }), signal: request.signal });
        if (!response.ok) {
          code = 'CHAIN_NETWORK'; delay = 500;
          continue;
        }
        const raw = await response.text();
        if (raw.length > 32 * 1024 * 1024) throw new Error('CHAIN_RESPONSE_TOO_LARGE');
        const result = JSON.parse(raw);
        if (!result || typeof result !== 'object') { code = 'CHAIN_QUERY_FAILED'; delay = 500; continue; }
        if (Object.hasOwn(result, 'errors') && (!Array.isArray(result.errors) || result.errors.length)) {
          code = 'CHAIN_QUERY_FAILED';
          delay = 500;
          continue;
        }
        const value = select(result.data);
        if (value === undefined) { code = missingCode; delay = 500; continue; }
        return value;
      } catch (error) {
        overall.signal.throwIfAborted();
        if (error.message === 'CHAIN_RESPONSE_TOO_LARGE') throw error;
        code = 'CHAIN_NETWORK'; delay = 500;
      } finally { request.close(); }
    }
    throw new Error(code);
  } finally { overall.close(); }
}

export function fetchAccount(address, options = {}) {
  address = canonicalAddress(address, CONFIG.dapp);
  const dapp = /^[0-9a-f]{64}$/.test(options.dapp || '') ? options.dapp : dappFor(address);
  const query = `{ blockchain { account(account_id:"${address.slice(2)}", dapp_id:"${dapp}") { info { boc } } } }`;
  return readGraphQL(query, { ...options, missingCode: 'ACCOUNT_NOT_FOUND', select: data => {
    const value = data?.blockchain?.account?.info?.boc;
    return typeof value === 'string' && value.length ? value : undefined;
  } });
}
