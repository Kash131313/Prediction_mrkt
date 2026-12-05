import contracts from '../generated/contracts.json' with {type:'json'};
import { CONFIG } from '../config.js';
export { fetchAccount } from './read-network.js';

export class ChainWorker {
  #worker; #pending = new Map(); #next = 0;
  call(request, { signal, timeout = 20_000 } = {}) {
    if (signal?.aborted) return Promise.reject(new DOMException('Aborted', 'AbortError'));
    this.#worker ||= this.#create();
    return new Promise((resolve, reject) => {
      const id = ++this.#next;
      const abort = () => settle(new DOMException('Aborted', 'AbortError'));
      const timer = setTimeout(() => this.close(new Error('CHAIN_TIMEOUT')), timeout);
      const settle = (error, value) => {
        clearTimeout(timer); signal?.removeEventListener('abort', abort); this.#pending.delete(id);
        error ? reject(error) : resolve(value);
      };
      this.#pending.set(id, settle); signal?.addEventListener('abort', abort, { once: true });
      this.#worker.postMessage({ id, request });
    });
  }
  #create() {
    const worker = new Worker(new URL('./chain-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data }) => this.#pending.get(data.id)?.(data.error ? new Error(data.error) : null, data.result);
    worker.onerror = () => this.close(new Error('CHAIN_WORKER_FAILED'));
    return worker;
  }
  close(error = new Error('CHAIN_CLOSED')) {
    this.#worker?.terminate(); this.#worker = null;
    for (const settle of [...this.#pending.values()]) settle(error);
  }
  derive(publicKey, name, legacy = false) {
    return this.call({ op: 'derive', publicKey, name, abi: JSON.stringify(contracts.wallet),
      tvc: legacy ? contracts.walletLegacy : contracts.walletCurrent });
  }
}

export function marketSnapshot(chain, account, signal) {
  const now = Math.floor(Date.now() / 1000);
  return { account, async historyPosition(betId,{signal:childSignal=signal}={}) {
    return chain.call({op:'secondaryHistoryPosition',account,address:CONFIG.market,betId,
      abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now},{signal:childSignal,timeout:30000});
  }, async secondaryPage({offset='0',limit=20,revision=null}={}, {signal:childSignal=signal}={}) {
    return chain.call({op:'nativeSecondaryPage',account,address:CONFIG.market,offset,limit,revision,
      abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now},{signal:childSignal,timeout:90_000});
  }, async secondary(wallet,{action,eventId,betId},{signal:childSignal=signal}={}) {
    return chain.call({op:'nativeSecondaryQuote',account,address:CONFIG.market,wallet,action,eventId,betId,
      abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now},{signal:childSignal,timeout:90_000});
  }, async claim(wallet,eventId,{signal:childSignal=signal}={}) {
    return chain.call({op:'nativeClaimQuote',account,address:CONFIG.market,wallet,eventId,
      abi:JSON.stringify(contracts.pm),decodeAbi:JSON.stringify(contracts.pmDecode),now},{signal:childSignal,timeout:90_000});
  }, async get(name, input = {}) {
    return chain.call({ op: 'getter', account, address: CONFIG.market,
      abi: JSON.stringify(contracts.pm), decodeAbi: JSON.stringify(contracts.pmDecode), name, input, now }, { signal });
  } };
}
