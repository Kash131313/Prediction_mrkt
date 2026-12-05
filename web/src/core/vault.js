import { openWallet, validateEnvelope } from './wallet-crypto.js';
import { validateRegistration } from './wallet-registration.js';
import { validateOperation, validOperationUpdate, operationBlocked, businessConflict, hash } from './transfer-model.js';
import { validateCreationBatch, batchMember } from './creation-batch.js';
import { operationStarted } from './operation-guard.js';

// IndexedDB contains the authenticated encrypted wallet and public operation
// journals; no cleartext secret or authenticated session is stored.
export class BrowserVault {
  #indexedDB; #name;
  constructor({ indexedDB = globalThis.indexedDB, name = '4all-web-wallet-v1' } = {}) {
    if (!indexedDB) throw new Error('WALLET_STORAGE_UNAVAILABLE');
    this.#indexedDB = indexedDB; this.#name = name;
  }
  async #database() {
    return new Promise((resolve, reject) => {
      let blocked = false;
      const request = this.#indexedDB.open(this.#name, 1);
      request.onupgradeneeded = () => request.result.createObjectStore('wallet');
      request.onerror = () => reject(new Error('WALLET_STORAGE_UNAVAILABLE'));
      request.onblocked = () => { blocked = true; reject(new Error('WALLET_STORAGE_BLOCKED')); };
      request.onsuccess = () => { const db = request.result; db.onversionchange = () => db.close(); if (blocked) db.close(); else resolve(db); };
    });
  }
  async #transaction(mode, action, signal) {
    signal?.throwIfAborted();
    const db = await this.#database();
    try {
      return await new Promise((resolve, reject) => {
        const tx = db.transaction('wallet', mode);
        const abort = () => { try { tx.abort(); } catch {} };
        const cleanup = () => signal?.removeEventListener('abort', abort);
        let value;
        tx.oncomplete = () => { cleanup(); resolve(value); };
        tx.onerror = tx.onabort = () => { cleanup(); reject(signal?.aborted ? signal.reason : new Error('WALLET_STORAGE_COMMIT_FAILED')); };
        signal?.addEventListener('abort', abort, { once: true });
        if (signal?.aborted) { abort(); return; }
        action(tx.objectStore('wallet'), result => { value = result; });
      });
    } finally { db.close(); }
  }
  async read() {
    const record = await this.#transaction('readonly', (store, done) => {
      const read = store.get('active'); read.onsuccess = () => done(read.result || null);
    });
    return record && validateEnvelope(record);
  }
  async create(record, { signal } = {}) {
    validateEnvelope(record);
    await this.#transaction('readwrite', store => store.add(structuredClone(record), 'active'), signal);
  }
  async replace(expected,next,{signal}={}) {
    validateEnvelope(expected);validateEnvelope(next);
    if(expected.publicKey!==next.publicKey||expected.name!==next.name)throw Error('WALLET_IDENTITY_MISMATCH');
    await this.#transaction('readwrite',store=>{const current=store.get('active');current.onsuccess=()=>{if(JSON.stringify(current.result)!==JSON.stringify(expected)){store.transaction.abort();return;}store.put(structuredClone(next),'active');};},signal);
  }
  async forget(expected) {
    await this.#transaction('readwrite', store => {
      if (!expected) { store.delete('active'); return; }
      const request = store.get('active');
      request.onsuccess = () => {
        if (JSON.stringify(request.result) !== JSON.stringify(expected)) { store.transaction.abort(); return; }
        store.delete('active');
      };
    });
  }
  async readRegistration(identity) {
    const record = await this.#transaction('readonly', (store, done) => {
      const request = store.get(`registration:${identity.publicKey}:${identity.name}`);
      request.onsuccess = () => done(request.result || null);
    });
    return record && validateRegistration(record);
  }
  async writeRegistration(record, { create = false, expectedWallet, expectedRegistration, signal } = {}) {
    record = validateRegistration(record);
    if (!expectedWallet || expectedWallet.name !== record.walletName || expectedWallet.publicKey !== record.publicKey) throw new Error('SESSION_CHANGED');
    await this.#transaction('readwrite', store => {
      const wallet = store.get('active');
      wallet.onsuccess = () => {
        if (JSON.stringify(wallet.result) !== JSON.stringify(expectedWallet)) { store.transaction.abort(); return; }
        const key = `registration:${record.publicKey}:${record.walletName}`;
        if (create) store.add(record, key);
        else {
          const previous = store.get(key);
          previous.onsuccess = () => {
            if (!expectedRegistration || JSON.stringify(previous.result) !== JSON.stringify(expectedRegistration)) { store.transaction.abort(); return; }
            store.put(record, key);
          };
        }
      };
    }, signal);
  }
  async operationState(wallet) {
    if (!/^0:[0-9a-f]{64}$/.test(wallet)) throw new Error('OPERATION_RECORD_INVALID');
    const prefix = `operation:${wallet}:`;
    const state = await this.#transaction('readonly', (store, done) => {
      const state = { records: [], marker: null, batches: [], batchLock:null };
      const marker = store.get(`financial-lock:${wallet}`);
      marker.onsuccess = () => { state.marker = marker.result ?? null; };
      const batchLock=store.get(`creation-batch-lock:${wallet}`);batchLock.onsuccess=()=>{state.batchLock=batchLock.result??null;};
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const row = cursor.result;
        if (!row) { done(state); return; }
        if (typeof row.key === 'string' && row.key.startsWith(prefix)) state.records.push({ key: row.key, value: row.value });
        if(typeof row.key==='string'&&row.key.startsWith(`creation-batch:${wallet}:`))state.batches.push({key:row.key,value:row.value});
        row.continue();
      };
    });
    const records = state.records.map(row => {
      const record = validateOperation(row.value);
      if (record.entry.wallet !== wallet || row.key !== prefix + record.entry.message_id) throw new Error('OPERATION_RECORD_INVALID');
      return record;
    });
    // Old releases held the wallet marker until downstream settlement. Only
    // validated, unchanged sender-executed records may release that old marker.
    const dispatched=records.find(r=>r.entry.message_id===state.marker&&!operationBlocked(r));
    if(dispatched){
      await this.#transaction('readwrite',(store)=>{
        const marker=store.get(`financial-lock:${wallet}`);marker.onsuccess=()=>{
          if(marker.result!==dispatched.entry.message_id)return;
          const saved=store.get(`operation:${wallet}:${marker.result}`);saved.onsuccess=()=>{
            try{const row=validateOperation(saved.result);if(row.entry.wallet!==wallet||JSON.stringify(row)!==JSON.stringify(dispatched)){store.transaction.abort();return;}if(!operationBlocked(row))store.delete(`financial-lock:${wallet}`);}catch{store.transaction.abort();}
          };
        };
      });
      return this.operationState(wallet);
    }
    const unknown = records.filter(operationBlocked);
    if (unknown.length > 1 || (unknown.length ? state.marker !== unknown[0].entry.message_id : state.marker !== null)
        || state.marker !== null && !hash(state.marker)) throw new Error('OPERATION_RECORD_INVALID');
    const batches=state.batches.map(row=>{
      const plan=validateCreationBatch(row.value);
      if(plan.wallet!==wallet||row.key!==`creation-batch:${wallet}:${plan.id}`)throw new Error('CREATION_BATCH_RECORD');
      for(const item of plan.items){const record=records.find(r=>r.entry.message_id===item.messageId);if(record&&!batchMember(plan,record))throw new Error('CREATION_BATCH_RECORD');}
      if(plan.status==='completed'&&plan.items.some(item=>!records.some(r=>r.entry.message_id===item.messageId&&!operationBlocked(r))))throw new Error('CREATION_BATCH_RECORD');
      return plan;
    });
    const active=batches.filter(b=>b.status==='active');
    const memberIds=batches.flatMap(b=>b.items.map(item=>item.messageId));
    if(new Set(memberIds).size!==memberIds.length)throw new Error('CREATION_BATCH_RECORD');
    if(active.length>1||(active.length?state.batchLock!==active[0].id:state.batchLock!==null)
        ||active.length&&unknown.some(r=>!batchMember(active[0],r)))throw new Error('CREATION_BATCH_RECORD');
    return { records: records.sort((a, b) => b.entry.created_at - a.entry.created_at), blocked: unknown.length !== 0||active.length!==0,
      ...(batches.length?{creationBatches:batches.sort((a,b)=>b.createdAt-a.createdAt),batch:active[0]||null}:{}) };
  }
  async reserveOperation(record, expectedWallet, { signal, batchId } = {}) {
    record = validateOperation(record);
    if (record.entry.execution !== null || record.entry.outcome !== 'pending' || record.entry.signer !== expectedWallet?.publicKey) throw new Error('OPERATION_RECORD_INVALID');
    await this.#transaction('readwrite', store => {
      const current = store.get('active');
      current.onsuccess = () => {
        if (JSON.stringify(current.result) !== JSON.stringify(expectedWallet)) { store.transaction.abort(); return; }
        const lockKey = `financial-lock:${record.entry.wallet}`, marker = store.get(lockKey);
        marker.onsuccess = () => {
          if (marker.result !== undefined) { store.transaction.abort(); return; }
          const batchLock=store.get(`creation-batch-lock:${record.entry.wallet}`);
          batchLock.onsuccess=()=>{
            const save=()=>{const cursor=store.openCursor();cursor.onsuccess=()=>{const row=cursor.result;if(!row){store.add(record,`operation:${record.entry.wallet}:${record.entry.message_id}`);store.add(record.entry.message_id,lockKey);return;}if(typeof row.key==='string'&&row.key.startsWith(`operation:${record.entry.wallet}:`)){try{if(businessConflict(validateOperation(row.value),record)){store.transaction.abort();return;}}catch{store.transaction.abort();return;}}row.continue();};};
            if(!batchId){if(batchLock.result!==undefined){store.transaction.abort();return;}save();return;}
            if(batchLock.result!==batchId){store.transaction.abort();return;}
            const request=store.get(`creation-batch:${record.entry.wallet}:${batchId}`);
            request.onsuccess=()=>{
              try{
                const plan=validateCreationBatch(request.result);
                if(plan.status!=='active'||!batchMember(plan,record)){store.transaction.abort();return;}
                const before=plan.items.slice(0,plan.items.findIndex(item=>item.messageId===record.entry.message_id));
                let left=before.length;if(!left){save();return;}
                for(const item of before){const previous=store.get(`operation:${record.entry.wallet}:${item.messageId}`);previous.onsuccess=()=>{
                  try{const saved=validateOperation(previous.result);if(!batchMember(plan,saved)||operationBlocked(saved)){store.transaction.abort();return;}if(--left===0)save();}catch{store.transaction.abort();}
                };}
              }catch{store.transaction.abort();}
            };
          };
        };
      };
    }, signal);
  }
  async startCreationBatch(plan,expectedWallet,{signal}={}) {
    plan=validateCreationBatch(plan);
    if(plan.status!=='active'||plan.signer!==expectedWallet?.publicKey)throw new Error('CREATION_BATCH_RECORD');
    await this.#transaction('readwrite',store=>{
      const current=store.get('active');current.onsuccess=()=>{
        if(JSON.stringify(current.result)!==JSON.stringify(expectedWallet)){store.transaction.abort();return;}
        const checks=[`financial-lock:${plan.wallet}`,`creation-batch-lock:${plan.wallet}`,...plan.items.map(i=>`operation:${plan.wallet}:${i.messageId}`)];
        let left=checks.length+1;
        const ready=()=>{if(--left===0){store.add(plan,`creation-batch:${plan.wallet}:${plan.id}`);store.add(plan.id,`creation-batch-lock:${plan.wallet}`);}};
        for(const key of checks){const read=store.get(key);read.onsuccess=()=>{if(read.result!==undefined){store.transaction.abort();return;}ready();};}
        const cursor=store.openCursor();cursor.onsuccess=()=>{
          const row=cursor.result;if(!row){ready();return;}
          if(typeof row.key==='string'&&row.key.startsWith(`creation-batch:${plan.wallet}:`)){
            try{const previous=validateCreationBatch(row.value);if(previous.id===plan.id||previous.items.some(item=>plan.items.some(next=>next.messageId===item.messageId))){store.transaction.abort();return;}}catch{store.transaction.abort();return;}
          }
          row.continue();
        };
      };
    },signal);
  }
  async finishCreationBatch(wallet,id,expectedWallet,{reason='cancelled'}={}) {
    if(!/^0:[0-9a-f]{64}$/.test(wallet)||!hash(id)||!['cancelled','unconfirmed','changed','expired','unavailable','done'].includes(reason))throw new Error('CREATION_BATCH_RECORD');
    return this.#transaction('readwrite',(store,done)=>{
      const current=store.get('active');current.onsuccess=()=>{
        if(JSON.stringify(current.result)!==JSON.stringify(expectedWallet)){store.transaction.abort();return;}
        const key=`creation-batch:${wallet}:${id}`,read=store.get(key);
        read.onsuccess=()=>{try{
          const plan=validateCreationBatch(read.result);
          if(plan.wallet!==wallet||plan.signer!==expectedWallet?.publicKey){store.transaction.abort();return;}
          if(plan.status!=='active'){done(plan);return;}
          const lock=store.get(`creation-batch-lock:${wallet}`);lock.onsuccess=()=>{
            if(lock.result!==id){store.transaction.abort();return;}
            let left=plan.items.length,complete=true;
            for(const item of plan.items){const r=store.get(`operation:${wallet}:${item.messageId}`);r.onsuccess=()=>{try{
              if(r.result){const record=validateOperation(r.result);if(!batchMember(plan,record)){store.transaction.abort();return;}if(operationBlocked(record))complete=false;}else complete=false;
              if(--left===0){const next=validateCreationBatch({...plan,status:complete?'completed':'stopped',reason:complete?'done':reason==='done'?'unavailable':reason});store.put(next,key);store.delete(`creation-batch-lock:${wallet}`);done(next);}
            }catch{store.transaction.abort();}};}
          };
        }catch{store.transaction.abort();}};
      };
    });
  }
  async updateOperation(previous, next, { signal } = {}) {
    previous = validateOperation(previous); next = validateOperation(next); validOperationUpdate(previous, next);
    await this.#transaction('readwrite', store => {
      const key = `operation:${previous.entry.wallet}:${previous.entry.message_id}`, current = store.get(key);
      current.onsuccess = () => {
        if (JSON.stringify(current.result) !== JSON.stringify(previous)) { store.transaction.abort(); return; }
        store.put(next, key);
        if (!operationBlocked(next)) {
          const lockKey = `financial-lock:${next.entry.wallet}`, marker = store.get(lockKey);
          marker.onsuccess = () => { if (marker.result === next.entry.message_id) store.delete(lockKey); };
        }
      };
    }, signal);
  }
}

export class VaultSession {
  #vault; #open; #revision = 0; #identity = null; #channel; #closed = false; #onLock;
  #access = new AbortController();
  constructor(vault, { decrypt = openWallet, channel = null, onLock = () => {} } = {}) {
    this.#vault = vault; this.#open = decrypt; this.#channel = channel; this.#onLock = onLock;
    if (channel) channel.onmessage = ({ data }) => { if (data?.type === 'lock' || data?.type === 'wallet-changed') this.lock(false); };
  }
  get identity() { return this.#identity && structuredClone(this.#identity); }
  get actionSignal() { return this.#access.signal; }
  lock(notify = true) {
    this.#access.abort(); this.#access = new AbortController();
    this.#revision++; this.#identity = null;
    this.#onLock();
    if (notify && !this.#closed) this.#channel?.postMessage({ type: 'lock' });
  }
  async unlock(password) {
    if (this.#closed) throw new Error('SESSION_CLOSED');
    this.#access.abort(); this.#access = new AbortController();
    const revision = ++this.#revision;
    this.#identity = null;
    const record = await this.#vault.read();
    if (!record) throw new Error('WALLET_NOT_FOUND');
    if (revision !== this.#revision) throw new Error('SESSION_CHANGED');
    let payload;
    try {
      payload = await this.#open(record, password);
      if (revision !== this.#revision || this.#closed) throw new Error('SESSION_CHANGED');
      // Verify storage again: a second tab may have replaced/forgotten the wallet.
      const current = await this.#vault.read();
      if (revision !== this.#revision || this.#closed || JSON.stringify(current) !== JSON.stringify(record)) throw new Error('SESSION_CHANGED');
      this.#identity = { name: payload.name, publicKey: payload.publicKey,
        ...(payload.binding ? { binding: payload.binding } : {}) };
      return this.identity;
    } finally { if (payload) payload.phrase = ''; password = ''; }
  }
  // Internal action executor only. Never expose this callback or its payload as
  // an MCP tool. Each action reopens the encrypted secret after its own button.
  async withSecret(password, action, { signal } = {}) {
    const revision = this.#revision, identity = this.identity, sessionSignal = this.#access.signal;
    if (!identity || this.#closed) throw new Error('SESSION_CHANGED');
    const controller = new AbortController();
    const abort = () => controller.abort();
    sessionSignal.addEventListener('abort', abort, { once: true }); signal?.addEventListener('abort', abort, { once: true });
    const checkpoint = () => {
      if (this.#closed || revision !== this.#revision || sessionSignal.aborted || signal?.aborted) controller.abort();
      controller.signal.throwIfAborted();
    };
    let payload; const finished = operationStarted();
    try {
      checkpoint(); const record = await this.#vault.read(); checkpoint();
      if (!record || record.publicKey !== identity.publicKey || record.name !== identity.name) throw new Error('SESSION_CHANGED');
      payload = await this.#open(record, password); checkpoint();
      if (JSON.stringify(payload.binding) !== JSON.stringify(identity.binding) || JSON.stringify(await this.#vault.read()) !== JSON.stringify(record)) throw new Error('SESSION_CHANGED');
      checkpoint();
      const result = await action(payload, { signal: controller.signal, checkpoint, record }); checkpoint();
      if (JSON.stringify(await this.#vault.read()) !== JSON.stringify(record)) throw new Error('SESSION_CHANGED');
      checkpoint(); return result;
    } finally {
      finished();
      if (payload) payload.phrase = ''; password = '';
      sessionSignal.removeEventListener('abort', abort); signal?.removeEventListener('abort', abort);
    }
  }
  close() { this.lock(); this.#closed = true; this.#channel?.close(); }
}
