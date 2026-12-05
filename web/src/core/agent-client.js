import {withSigningKey} from './wallet-crypto.js';
import {utf8,text,unhex} from './bytes.js';
import {AGENT_OPERATIONS} from './agent-operations.js';import {hex,random} from './bytes.js';import {BrowserFeatureStore} from './browser-feature-store.js';
const clean=value=>{if(Array.isArray(value))return value.map(clean);if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).filter(([k])=>!/^(password|phrase|seed|privateKey|secret|adminKey|signature)$/i.test(k)).map(([k,v])=>[k,clean(v)]));return value;};
function pageRead(value,args){const offset=args.offset??0,limit=args.limit??20;if(!Number.isSafeInteger(offset)||offset<0||!Number.isSafeInteger(limit)||limit<1||limit>100)throw Error('AGENT_PAGE');if(!value||typeof value!=='object')return value;const out={...value},pages={};for(const[key,rows]of Object.entries(value))if(Array.isArray(rows)){out[key]=rows.slice(offset,offset+limit);pages[key]={total:rows.length,nextOffset:offset+limit<rows.length?offset+limit:null};}if(Object.keys(pages).length)out.pages=pages;return out;}
export class AgentClient{
 #key;#ready;#serial=Promise.resolve();#session;#archive;#store;#adapter;#authorize;#secrets=new Map();#timer;#busy=false;#client;#generation=0;#work=new Map();
 constructor({session,archive,adapter,authorize,store=new BrowserFeatureStore()}){this.#session=session;this.#archive=archive;this.#adapter=adapter;this.#authorize=authorize;this.#store=store;}
 clear(){this.#ready=null;this.#key=null;this.#serial=Promise.resolve();for(const controller of this.#work.values())controller.abort();this.#work.clear();clearInterval(this.#timer);this.#timer=null;this.#generation++;for(const credentials of this.#secrets.values()){credentials.password='';credentials.adminKey='';}this.#secrets.clear();this.#client=null;}
 #scope(){const signal=this.#session.actionSignal,identity=this.#session.identity,generation=this.#generation;if(!identity?.binding||signal.aborted)throw Error('APP_LOCKED');return {signal,wallet:identity.binding.address,check:()=>{signal.throwIfAborted();if(generation!==this.#generation||signal!==this.#session.actionSignal||JSON.stringify(identity)!==JSON.stringify(this.#session.identity))throw Error('APP_LOCKED');}};}
 async #state(change,s){
  const task=this.#serial.catch(()=>{}).then(async()=>{for(let attempt=0;attempt<8;attempt++){
   s.check();if(!this.#key)throw Error('AGENT_SIGNER_OFFLINE');const key=this.#key,old=await this.#store.update(s.wallet,'agents',r=>r,{signal:s.signal});s.check();let state;
   if(old){try{if(old.version!==2||typeof old.ciphertext!=='string'||old.ciphertext.length>64*1024*1024)throw Error();const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:unhex(old.iv,12),additionalData:utf8(s.wallet)},key,unhex(old.ciphertext));try{state=JSON.parse(text(new Uint8Array(plain)));}finally{new Uint8Array(plain).fill(0);}}catch{throw Error('AGENT_STORAGE');}}
   else state={version:1,clientId:hex(random(32)),requests:{},reviews:{}};
   s.check();if(state.version!==1||!/^[a-f0-9]{64}$/.test(state.clientId)||!state.requests||!state.reviews)throw Error('AGENT_STORAGE');change?.(state);const plain=utf8(JSON.stringify(state)),iv=random(12);if(plain.length>32*1024*1024)throw Error('AGENT_STORAGE_FULL');let cipher;try{cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:utf8(s.wallet)},key,plain);}finally{plain.fill(0);}s.check();
   try{await this.#store.update(s.wallet,'agents',actual=>{s.check();if(JSON.stringify(actual)!==JSON.stringify(old))throw Error('AGENT_STATE_CONFLICT');return {version:2,iv:hex(iv),ciphertext:hex(new Uint8Array(cipher))};},{signal:s.signal});s.check();return state;}catch(e){s.check();if(e.message!=='AGENT_STATE_CONFLICT')throw e;}
  }throw Error('AGENT_STATE_CONFLICT');});this.#serial=task;return task;
 }
 async #derive(password,s){await this.#session.withSecret(password,async(payload,auth)=>{auth.checkpoint();await withSigningKey(payload.phrase,async secret=>{const material=await crypto.subtle.importKey('raw',secret,'HKDF',false,['deriveKey']),key=await crypto.subtle.deriveKey({name:'HKDF',hash:'SHA-256',salt:utf8(s.wallet),info:utf8('#4ALL web agent state v1')},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);auth.checkpoint();s.check();this.#key=key;});},{signal:s.signal});s.check();}
 start(password){this.clear();const s=this.#scope();return this.#ready=(async()=>{try{await this.#derive(password,s);}finally{password='';}const state=await this.#state(null,s);s.check();this.#client=state.clientId;this.#timer=setInterval(()=>void this.poll().catch(()=>{}),5000);})();}
 async create(policy,credentials={}){await this.#ready;const s=this.#scope(),state=await this.#state(null,s);if(policy.mode==='automatic'){await this.#session.withSecret(credentials.password,async(_payload,auth)=>auth.checkpoint(),{signal:s.signal});s.check();}
  const out=await this.#archive.agent('create',{...policy,clientId:state.clientId},{signal:s.signal});s.check();if(typeof out.token!=='string'||!/^[a-f0-9]{64}$/.test(out.token)||!out.grant?.id)throw Error('AGENT_RESPONSE');if(policy.mode==='automatic')this.#secrets.set(out.grant.id,{password:credentials.password||'',adminKey:credentials.adminKey||'',scopes:[...policy.scopes]});return out;
 }
 async list(){const s=this.#scope();return this.#archive.agent('list',{}, {signal:s.signal});}
 async log(before=null){const s=this.#scope();const out=await this.#archive.agent('log',Number.isSafeInteger(before)?{before}:{},{signal:s.signal});s.check();if(out?.version!==1||!Array.isArray(out.entries))throw Error('AGENT_RESPONSE');return out;}
 async delete(id){const s=this.#scope();await this.#archive.agent('delete',{id},{signal:s.signal});s.check();}
 async revoke(id){this.#work.get(id)?.abort();const s=this.#scope();await this.#archive.agent('revoke',{id},{signal:s.signal});s.check();const c=this.#secrets.get(id);if(c){c.password='';c.adminKey='';}this.#secrets.delete(id);}
 async poll(){await this.#ready;if(this.#busy)return;const s=this.#scope();this.#busy=true;try{const state=await this.#state(null,s);this.#client=state.clientId;
  for(const record of Object.values(state.requests).filter(r=>r.state==='completed'&&!r.ack)){
   await this.#archive.agent('complete',{clientId:this.#client,grantId:record.grantId,id:record.id,result:record.result},{signal:s.signal});await this.#state(st=>{st.requests[record.grantId+':'+record.id].ack=true;},s);
  }
  const {request:r}=await this.#archive.agent('next',{clientId:this.#client},{signal:s.signal});s.check();if(!r)return;const definition=AGENT_OPERATIONS[r.operation];if(!definition||!r.scopes?.includes(definition.scope)||!['confirm','automatic'].includes(r.mode))throw Error('AGENT_SCOPE');const key=r.grantId+':'+r.id;
  await this.#state(st=>{if(st.requests[key])throw Error('AGENT_ALREADY_STARTED');if(Object.keys(st.requests).length>=10000)throw Error('AGENT_STORAGE_FULL');st.requests[key]={id:r.id,grantId:r.grantId,state:'running'};},s);
  let credentials={password:'',adminKey:''},result,dispatched=false;
  try{
   if(definition.write||['messenger','admin'].includes(definition.scope)){if(r.mode==='automatic'){credentials=this.#secrets.get(r.grantId);if(!credentials)throw Error('AGENT_SIGNER_OFFLINE');if(!credentials.scopes.includes(definition.scope))throw Error('AGENT_SCOPE');}else credentials=await this.#authorize(r,s.signal);s.check();}
   await this.#archive.agent('check',{clientId:this.#client,grantId:r.grantId},{signal:s.signal});s.check();
   const permission=new AbortController();this.#work.set(r.grantId,permission);let checking=false;
   const monitor=setInterval(()=>{if(checking)return;checking=true;void this.#archive.agent('check',{clientId:this.#client,grantId:r.grantId},{signal:s.signal}).catch(()=>permission.abort()).finally(()=>checking=false);},2000);
   const executionSignal=AbortSignal.any([s.signal,permission.signal]),executionCheck=()=>{s.check();executionSignal.throwIfAborted();};
   const review=async(value,family)=>{await this.#state(st=>{st.reviews[key]={value,family,grantId:r.grantId,used:null};},s);return {reviewId:r.id,review:clean(value)};};
   const consume=async(id,family)=>{let review;await this.#state(st=>{const stored=st.reviews[r.grantId+':'+id];if(!stored||stored.family!==family||stored.grantId!==r.grantId||stored.used)throw Error('AGENT_REVIEW');stored.used=r.id;review=stored.value;},s);return review;};
   try{dispatched=true;const value=await this.#adapter(r.operation,r.args,{credentials,signal:executionSignal,check:executionCheck,review,consume});result={ok:true,value:clean(definition.write||r.operation.includes('prepare')?value:pageRead(value,r.args))};s.check();}finally{clearInterval(monitor);if(this.#work.get(r.grantId)===permission)this.#work.delete(r.grantId);}
  }catch(e){s.check();result={ok:false,error:definition.write&&dispatched?'AGENT_EXECUTION_UNCERTAIN':/^[A-Z][A-Z0-9_]{1,90}$/.test(e.message)?e.message:'AGENT_EXECUTION_FAILED'};}finally{if(r.mode!=='automatic'){credentials.password='';credentials.adminKey='';}}
  if(JSON.stringify(result).length>240000)result={ok:false,error:'AGENT_RESULT_TOO_LARGE'};
  await this.#state(st=>{st.requests[key]={id:r.id,grantId:r.grantId,state:'completed',result,ack:false};},s);
  await this.#archive.agent('complete',{clientId:this.#client,grantId:r.grantId,id:r.id,result},{signal:s.signal});s.check();await this.#state(st=>{st.requests[key].ack=true;},s);
 }finally{this.#busy=false;}}
}
