import { recipientList, transferIntent, humanAmount, units, validateTransferEntry, validateOperation, validUpdate } from './transfer-model.js';
import { signBytes } from './wallet-crypto.js';
import { unhex } from './bytes.js';
import { fetchAccount, deadline } from './read-network.js';
import { readMessages, readFinalized, submitTransfer } from './transfer-network.js';
import { readTransferHistory } from './transfer-history.js';

function actionScope(session, parent) {
  const current = session.actionSignal, controller = new AbortController();
  const abort = () => controller.abort();
  current.addEventListener('abort', abort, { once: true }); parent?.addEventListener('abort', abort, { once: true });
  if (current.aborted || parent?.aborted) abort();
  return { signal: controller.signal, close() { current.removeEventListener('abort', abort); parent?.removeEventListener('abort', abort); } };
}

export class WalletTransfers {
  #pause;#recover;#archive;#historyCache=new Map();#vault; #session; #reader; #chain; #abi; #send; #messages; #finalized; #history; #fetchAccount; #now; #busy = false;
  constructor({ vault, session, reader, chain, abi, archive=null, send = submitTransfer, messages = readMessages, finalized = readFinalized,
    history = readTransferHistory, account = fetchAccount, now = Date.now, recover = null, pause = (ms,signal)=>new Promise((resolve,reject)=>{const abort=()=>{clearTimeout(timer);reject(signal.reason);};const timer=setTimeout(()=>{signal.removeEventListener('abort',abort);resolve();},ms);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort();}) }) {
    this.#pause=pause;this.#recover=recover;this.#archive=archive;this.#vault = vault; this.#session = session; this.#reader = reader; this.#chain = chain;
    this.#abi = JSON.stringify(abi); this.#send = send; this.#messages = messages; this.#finalized = finalized; this.#history = history; this.#fetchAccount = account; this.#now = now;
  }
  #identity() {
    const identity = this.#session.identity;
    if (!identity?.binding) throw new Error('SESSION_CHANGED'); return identity;
  }
  #checkpoint(identity, signal) {
    signal?.throwIfAborted();
    if (JSON.stringify(this.#session.identity) !== JSON.stringify(identity)) throw new Error('SESSION_CHANGED');
  }
  async savedHistory({signal}={}){
    const scope=actionScope(this.#session,signal),identity=this.#identity(),wallet=identity.binding.address;
    try{if(!this.#archive)throw Error('ARCHIVE_AUTH_REQUIRED');let before=null;const cursors=new Set(),rows=new Map();
      for(let page=0;;page++){if(page>=1000)throw Error('WALLET_HISTORY_LIMIT');const response=await this.#archive.accountHistory(wallet,before,{signal:scope.signal});this.#checkpoint(identity,scope.signal);const decoded=await this.#chain.call({op:'walletHistoryArchive',wallet,proofs:response.records},{signal:scope.signal,timeout:30000});this.#checkpoint(identity,scope.signal);if(!Array.isArray(decoded)||decoded.length>10000)throw Error('WALLET_HISTORY_READ');for(const row of decoded){const old=rows.get(row.id);if(old&&JSON.stringify(old)!==JSON.stringify(row))throw Error('WALLET_HISTORY_CONFLICT');rows.set(row.id,row);}before=response.before;if(before===null)break;if(typeof before!=='string'||cursors.has(before))throw Error('WALLET_HISTORY_CURSOR');cursors.add(before);}
      const records=[...rows.values()].sort((a,b)=>b.timestamp-a.timestamp||b.id.localeCompare(a.id));this.#historyCache.set(wallet,records);return {records,stale:false};
    }catch(e){this.#checkpoint(identity,scope.signal);if(this.#historyCache.has(wallet))return {records:this.#historyCache.get(wallet),stale:true};throw e;}finally{scope.close();}
  }
  async state() {
    const scope = actionScope(this.#session);
    try {
      const identity = this.#identity(), state = await this.#vault.operationState(identity.binding.address);
      this.#checkpoint(identity, scope.signal);
      if (state.records.some(record => record.entry.signer !== identity.publicKey)) throw new Error('OPERATION_RECORD_INVALID');
      return { ...state, records: state.records.filter(record => record.kind === 'transfer') };
    } finally { scope.close(); }
  }
  async recoverPending({signal}={}) {
    const scope=actionScope(this.#session,signal),identity=this.#identity();
    try{const state=await this.#vault.operationState(identity.binding.address);this.#checkpoint(identity,scope.signal);
      if(state.records.some(row=>row.entry.signer!==identity.publicKey))throw Error('OPERATION_RECORD_INVALID');
      if(state.blocked&&this.#recover)await this.#recover({signal:scope.signal});
      this.#checkpoint(identity,scope.signal);
    }finally{scope.close();}
  }
  async prepare({ recipients, token, amount, batchMode }, { signal } = {}) {
    const scope = actionScope(this.#session, signal); signal = scope.signal;
    try {
      const identity = this.#identity();
      const refs = recipientList(recipients, batchMode);
      const names = await this.#reader.resolveNames(refs.filter(ref => ref.name).map(ref => ref.name), signal);
      const resolved = refs.map(ref => ref.name ? { value: ref.value, address: names.get(ref.name), dapp: null } : ref);
      const intent = transferIntent(identity.binding.address, resolved.map(ref => ref.address), token, humanAmount(amount, token), batchMode);
      const review = await this.#review(identity, intent, signal);
      return structuredClone({ ...review, recipientRefs: resolved });
    } finally { scope.close(); }
  }
  async #review(identity, intent, signal) {
    this.#checkpoint(identity, signal);
    const state = await this.#vault.operationState(identity.binding.address);
    this.#checkpoint(identity, signal);
    if (state.records.some(record => record.entry.signer !== identity.publicKey)) throw new Error('OPERATION_RECORD_INVALID');
    if (state.blocked) {
      await this.recoverPending({signal});this.#checkpoint(identity,signal);
      const fresh=await this.#vault.operationState(identity.binding.address);this.#checkpoint(identity,signal);
      if(fresh.records.some(row=>row.entry.signer!==identity.publicKey))throw Error('OPERATION_RECORD_INVALID');
      if(fresh.blocked)throw new Error('TRANSFER_PENDING');
    }
    const snapshot = await this.#reader.snapshot(identity, signal); this.#checkpoint(identity, signal);
    const tokenKey = intent.token.toLowerCase(), balance = units(snapshot.balances[tokenKey]);
    if (balance < units(intent.totalNano)) throw new Error('TRANSFER_BALANCE');
    const quote = await this.#chain.call({ op: 'getter', account: snapshot.account, address: intent.wallet, abi: this.#abi, decodeAbi: this.#abi,
      name: intent.batchMode ? 'estimateBatchTransferGas' : 'estimateWithdrawGas', input: intent.batchMode ? { recipientCount: String(intent.recipients.length) } : {},
      now: Math.floor(this.#now() / 1000) }, { signal });
    this.#checkpoint(identity, signal);
    const reserve = units(quote.value0);
    if (reserve === 0n || units(snapshot.balances.vmshell) <= reserve) throw new Error('TRANSFER_RESERVE');
    return { ...intent, signer: identity.publicKey, availableNano: balance.toString(), vmshellNano: snapshot.balances.vmshell,
      reserveNano: reserve.toString(), snapshotHash: snapshot.snapshotHash, expiresAt: Math.floor(this.#now() / 1000) + 120 };
  }
  async submit(review, password, { signal, onAuthorized = () => {}, onReserved = () => {} } = {}) {
    if (this.#busy) throw new Error('TRANSFER_PENDING');
    const flight = Symbol('transfer-preparation'); this.#busy = flight;
    const access = actionScope(this.#session, signal); signal = access.signal;
    try {
      const identity = this.#identity(), intent = transferIntent(review.wallet, review.recipients, review.token, review.amountEachNano, review.batchMode);
      if (intent.wallet !== identity.binding.address || review.signer !== identity.publicKey || !Number.isSafeInteger(review.expiresAt)) throw new Error('SESSION_CHANGED');
      const checkExpiry = () => {
        const remaining = review.expiresAt - Math.floor(this.#now() / 1000);
        if (remaining <= 0 || remaining > 120) throw new Error('TRANSFER_EXPIRED');
      };
      checkExpiry();
      const authorized = await this.#session.withSecret(password, async (payload, scope) => {
        scope.checkpoint(); checkExpiry();
        onAuthorized(); scope.checkpoint();
        const current = await this.#review(identity, intent, scope.signal); scope.checkpoint(); checkExpiry();
        if (units(current.reserveNano) > units(review.reserveNano)) throw new Error('TRANSFER_CHANGED');
        const request = { address: intent.wallet, publicKey: identity.publicKey, recipients: intent.recipients,
          token: intent.token, amountEachNano: intent.amountEachNano, batchMode: intent.batchMode, nowMs: this.#now(), abi: this.#abi };
        const unsigned = await this.#chain.call({ ...request, op: 'transferPrepare' }, { signal: scope.signal }); scope.checkpoint(); checkExpiry();
        const signature = await signBytes(payload.phrase, unhex(unsigned.hashToSign, 32), identity.publicKey); scope.checkpoint();
        const message = await this.#chain.call({ ...request, op: 'transferAttach', signature }, { signal: scope.signal }); scope.checkpoint(); checkExpiry();
        validateTransferEntry(message.entry);
        return { prepared: message, encrypted: scope.record };
      }, { signal });
      const { prepared, encrypted } = authorized;
      password = ''; this.#checkpoint(identity, signal); checkExpiry();
      if (!encrypted || encrypted.publicKey !== identity.publicKey || encrypted.name !== identity.name) throw new Error('SESSION_CHANGED');
      const record = validateOperation({ version: 1, kind: 'transfer', entry: prepared.entry });
      await this.#vault.reserveOperation(record, encrypted, { signal });
      // The durable wallet marker now owns serialization. A slow HTTP reply
      // must not block a new action after sender execution is already proven.
      if (this.#busy === flight) this.#busy = false;
      this.#reader.invalidate?.(identity);
      onReserved(structuredClone(record));
      // From this point every error means "check saved request". The durable
      // intent remains even if a tab closes before its one network POST.
      let acceptedByNode = false;
      try { this.#checkpoint(identity, signal); acceptedByNode = Boolean((await this.#send(prepared, { signal, now: this.#now })).acceptedByNode); }
      catch { /* A cancelled/failed HTTP request cannot prove non-execution. */ }
      return { record, acceptedByNode };
    } finally { password = ''; if (this.#busy === flight) this.#busy = false; access.close(); }
  }
  async checkAutomatic(messageId,{signal,onUpdate=()=>{}}={}) {
    const access=actionScope(this.#session,signal),limit=deadline(access.signal,10000),identity=this.#identity();
    let record;
    try{
      const state=await this.state();this.#checkpoint(identity,limit.signal);
      record=state.records.find(r=>r.entry.message_id===messageId);if(!record)throw Error('OPERATION_NOT_FOUND');
      for(let attempt=0;attempt<7&&record.entry.execution===null;attempt++){
        try{record=await this.recheck(messageId,{signal:limit.signal,mode:'lookup'});this.#checkpoint(identity,limit.signal);onUpdate(record);}
        catch{this.#checkpoint(identity,access.signal);if(limit.signal.aborted)break;}
        if(record.entry.execution!==null||attempt===6)break;
        try{await this.#pause(500,limit.signal);}catch{this.#checkpoint(identity,access.signal);break;}
      }
      this.#checkpoint(identity,access.signal);return record;
    }finally{limit.close();access.close();}
  }
  async recheck(messageId, { signal, mode='history' } = {}) {
    if(!['lookup','history'].includes(mode))throw Error('TRANSFER_PROOF_INVALID');
    const access = actionScope(this.#session, signal); signal = access.signal;
    try {
      const identity = this.#identity(), state = await this.state();
      let previous = state.records.find(record => record.entry.message_id === messageId);
      if (!previous) throw new Error('OPERATION_NOT_FOUND');
      if (previous.entry.execution !== null || previous.entry.outcome !== 'pending') return previous;
      const request = deadline(signal, mode==='lookup'?2000:10000);
      const save = async entry => {
        this.#checkpoint(identity, request.signal); validUpdate(previous.entry, entry);
        const next = validateOperation({ version: 1, kind: 'transfer', entry });
        if (JSON.stringify(previous) !== JSON.stringify(next)) {
          await this.#vault.updateOperation(previous, next, { signal: request.signal }); previous = next;
        }
        return previous;
      };
      try {
        const sourceProof = async message => {
          try {
            return await this.#chain.call({ op: 'transferReceipt', abi: this.#abi, entry: previous.entry, message, recipients: [] }, { signal: request.signal });
          } catch { this.#checkpoint(identity, request.signal); return null; }
        };
        let message,source;
        if(mode==='lookup'){
          try{[message]=await this.#messages([messageId],{signal:request.signal,maxAttempts:1});}
          catch{this.#checkpoint(identity,signal);return previous;}
          this.#checkpoint(identity,request.signal);source=message&&await sourceProof(message);
          if(!source)return previous;
        }else{
          // Сначала быстрый поиск самого сообщения (как у действий маркета): выполненный
          // перевод подтверждается за секунды, без ожидания 5-минутной отметки сети (13.11.2026).
          try{[message]=await this.#messages([messageId],{signal:request.signal,maxAttempts:1});}catch{this.#checkpoint(identity,request.signal);message=undefined;}
          this.#checkpoint(identity,request.signal);source=message&&await sourceProof(message);
          if(source){const saved=await save(source);this.#reader.invalidate?.(identity);return saved;}
          message=undefined;
          const recovered=await this.#history(previous.entry,{chain:this.#chain,abi:this.#abi,signal:request.signal,maxAttempts:1});
          this.#checkpoint(identity,request.signal);
          if(recovered?.entry){const saved=await save(recovered.entry);this.#reader.invalidate?.(identity);return saved;}
          if(recovered?.message){message=recovered.message;source=await sourceProof(message);}
        }
        if (source) {
          // Sender transaction and exact outgoing messages are sufficient.
          // Recipient credit is deliberately not queried or claimed by this wallet.
          const saved=await save(source);this.#reader.invalidate?.(identity);return saved;
        }
        if (previous.entry.execution === null) {
          const finalized = await this.#finalized({ signal: request.signal,maxAttempts:1 });
          if (finalized < previous.entry.expires_at + 30) return previous;
          const account = await this.#fetchAccount(identity.binding.address, { signal: request.signal,maxAttempts:1 });
          const codeHashes = await this.#reader.codeHashes(identity, request.signal);
          try {
            const expired = await this.#chain.call({ op: 'transferExpired', abi: this.#abi, entry: previous.entry,
              account, address: identity.binding.address, finalized, codeHashes }, { signal: request.signal });
            return await save(expired);
          } catch { this.#checkpoint(identity, request.signal); }
        }
        return previous;
      } finally { request.close(); }
    } finally { access.close(); }
  }
}
