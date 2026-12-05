// Preferences, notification metadata and encrypted agent envelopes; never phrases, passwords or keys.
export class BrowserFeatureStore{
 #db;#factory;
 constructor({indexedDB=globalThis.indexedDB}={}){this.#factory=indexedDB;}
 async #open(){if(this.#db)return this.#db;this.#db=await new Promise((resolve,reject)=>{const r=this.#factory.open('4all-web-feature-state-v1',1);r.onupgradeneeded=()=>r.result.createObjectStore('state');r.onsuccess=()=>resolve(r.result);r.onerror=()=>reject(Error('WEB_FEATURE_STORAGE'));r.onblocked=()=>reject(Error('WEB_FEATURE_STORAGE'));});return this.#db;}
 async update(wallet,bucket,change,{signal}={}){
  if(!/^0:[a-f0-9]{64}$/.test(wallet)||!['preferences','notifications','notification-device','admin-notifications','agents','wallet-history'].includes(bucket))throw Error('WEB_FEATURE_SCOPE');signal?.throwIfAborted();const db=await this.#open();signal?.throwIfAborted();
  return new Promise((resolve,reject)=>{const tx=db.transaction('state','readwrite'),store=tx.objectStore('state'),key=`${wallet}:${bucket}`;let value,failure;const abort=()=>tx.abort();signal?.addEventListener('abort',abort,{once:true});
   tx.oncomplete=()=>{signal?.removeEventListener('abort',abort);resolve(structuredClone(value));};tx.onabort=tx.onerror=()=>{signal?.removeEventListener('abort',abort);reject(failure||Error(signal?.aborted?'SESSION_CHANGED':'WEB_FEATURE_STORAGE'));};
   const r=store.get(key);r.onsuccess=()=>{try{signal?.throwIfAborted();value=change(r.result===undefined?null:structuredClone(r.result));if(value===undefined)throw Error('WEB_FEATURE_STORAGE');store.put(value,key);}catch(e){failure=e;tx.abort();}};
  });
 }
 close(){this.#db?.close();this.#db=null;}
}
