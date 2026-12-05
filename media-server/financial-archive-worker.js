'use strict';
// A separate cursor per account; a database commit owns facts AND progress.
const {spawn}=require('node:child_process');
const {canonicalAccount}=require('./financial-archive');
function archiveDecoder(binary){return (account,transactions,accountBoc,publicOnly=false)=>new Promise((resolve,reject)=>{
 const child=spawn(binary,[],{env:{PATH:process.env.PATH},stdio:['pipe','pipe','pipe']});let size=0,output='',done=false;
 const finish=(e,v)=>{if(done)return;done=true;clearTimeout(timer);e?reject(e):resolve(v);};
 const timer=setTimeout(()=>{child.kill('SIGKILL');finish(Error('ARCHIVE_DECODE_TIMEOUT'));},20000);
 child.stdout.on('data',b=>{size+=b.length;if(size>40*1024*1024){child.kill('SIGKILL');finish(Error('ARCHIVE_DECODE_LIMIT'));}else output+=b;});child.stderr.on('data',()=>{});child.stdin.on('error',()=>{});
 child.on('error',()=>finish(Error('ARCHIVE_DECODE_FAILED')));child.on('close',code=>{try{const value=JSON.parse(output);if(code||value.error||!Array.isArray(value.proofs)||!Array.isArray(value.facts))throw Error('ARCHIVE_DECODE_FAILED');finish(null,value);}catch(e){finish(e);}});
 const input=JSON.stringify({account,transactions,accountBoc,publicOnly});if(Buffer.byteLength(input)>32*1024*1024){child.kill('SIGKILL');finish(Error('ARCHIVE_DECODE_LIMIT'));}else child.stdin.end(input);
});}
const bound=timestamp=>{const s=timestamp.toString(16);return(s.length-1).toString(16)+s;};
async function graph(endpoint,query,fetcher=fetch){
 const r=await fetcher(endpoint+'/graphql',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query}),signal:AbortSignal.timeout(12000),redirect:'error'});
 if(!r.ok)throw Error('ARCHIVE_NETWORK');const chunks=[];let size=0;
 if(!r.body)throw Error('ARCHIVE_NETWORK');
 for await(const chunk of r.body){size+=chunk.length;if(size>32*1024*1024)throw Error('ARCHIVE_PAGE_LIMIT');chunks.push(chunk);}
 const bytes=Buffer.concat(chunks);
 const value=JSON.parse(bytes);if(value.errors?.length||!value.data?.blockchain)throw Error('ARCHIVE_NETWORK');return value.data.blockchain;
}
// Pass design (see docs/УСТРОЙСТВО.md):
// - "main" part: below the node's finalizedTimestamp (always ~300 s behind
//   now). Only this part moves the per-account cursor, so ordering stays safe.
// - "fresh tail": newer transactions whose own status is already Finalized
//   (1-2 s after inclusion). They are stored at once but never move the
//   cursor; the main part later re-reads them and the archive deduplicates.
// - Push-signalled wallets go first and are re-checked for a short window.
// - Accounts are read in parallel; an idle account never spawns the decoder.
function createArchiveWorker({archive,dapp,contracts,decode,fetcher=fetch,now=Date.now,onError=()=>{},endpoints=['https://mainnet.ackinacki.org'],batch=24,concurrency=4,urgentMs=60000,intervalMs=5000}){
 let stopped=false,running=false,again=false,offset=0,lastError=null,lastSuccess=null,timer=null,registryReadAt=null,lastDuration=null;
 const failedAccounts=new Map(),urgent=new Map();
 const txId=id=>typeof id==='string'?id.replace(/^transaction\//,''):'';
 async function syncAccount(raw,network,endpoint){
  const account=canonicalAccount(raw,dapp),old=archive.checkpoint(account);
  const floor=bound(Math.max(0,network.oldest-1));const gap=old&&old.cursor<floor?{from:old.through_time,to:network.oldest}:null;
  const after=old?(gap?floor:old.cursor):floor;const before=bound(network.until);
  const caughtUp=after>=before,publicOnly=account.slice(0,64)!==dapp;
  let pageSize=100;
  for(;;){try{
   // One query: the main range and the fresh tail come back together.
   const q=`{ blockchain { account(account_id:${JSON.stringify(account.slice(66))},dapp_id:${JSON.stringify(account.slice(0,64))}) { transactions(first:${pageSize},after:${JSON.stringify(after)},allow_latest_inconsistent_data:false) { edges { cursor node { id boc account_addr status_name } } pageInfo { hasNextPage } } } } }`;
   const data=await graph(endpoint,q,fetcher),conn=data.account?.transactions;
   if(!Array.isArray(conn?.edges)||conn.edges.length>pageSize||typeof conn.pageInfo?.hasNextPage!=='boolean')throw Error('ARCHIVE_PAGE');
   let cursor=after,inTail=false;const nodes=[],tail=[],seen=new Set();
   for(const edge of conn.edges){
    if(typeof edge.cursor!=='string'||!edge.node||seen.has(edge.node.id))throw Error('ARCHIVE_PAGE');seen.add(edge.node.id);
    if(edge.cursor>=before){inTail=true;tail.push(edge.node);continue;}
    // Main range must be strictly ordered and never follow tail rows.
    if(inTail||edge.cursor<=cursor)throw Error('ARCHIVE_PAGE');cursor=edge.cursor;nodes.push(edge.node);
   }
   let committed=old;
   if(!caughtUp||gap){
    let accountBoc;
    if(account===dapp+'::'+dapp&&(nodes.length||registryReadAt===null||now()-registryReadAt>=60000)){try{const snapshot=await graph(endpoint,`{ blockchain { account(account_id:"${dapp}",dapp_id:"${dapp}"){info{boc}}}}`,fetcher);accountBoc=snapshot.account?.info?.boc;}catch{}}
    // Idle account: nothing to decode, only advance the cursor.
    const decoded=nodes.length||accountBoc?await decode(account,nodes,accountBoc,publicOnly):{proofs:[],facts:[],wallets:[]};
    if(decoded.proofs.length!==nodes.length)throw Error('ARCHIVE_PROOF');
    if(decoded.proofs.some(p=>p.created>=network.until||p.created<network.oldest-1))throw Error('ARCHIVE_SCOPE');
    // Do not trust a false pageInfo on a nonempty page. Explicit empty probe
    // (or a first row already past the bound) advances to the finalized bound.
    const through=nodes.length?Math.max(old?.through_time||0,...decoded.proofs.map(p=>p.created)):network.until;
    const next=nodes.length?cursor:before;
    archive.commitBatch({account,expectedCursor:old?.cursor||null,cursor:next,through,availableSince:old?.available_since??network.oldest,proofs:decoded.proofs,facts:decoded.facts,wallets:decoded.wallets||[],adminPublicKey:decoded.admin_public_key||null,gap});
    if(accountBoc)registryReadAt=now();
    committed={cursor:next,through_time:through,available_since:old?.available_since??network.oldest};
   }
   // The tail is best effort: a problem here never blocks the main cursor.
   // The market registry is skipped: its facts are enriched from the account
   // snapshot, so an early copy could differ from the final one.
   if(committed&&tail.length&&account!==dapp+'::'+dapp){try{
    const fresh=tail.filter(n=>n.status_name==='Finalized'&&!archive.hasProof(txId(n.id)));
    if(fresh.length){
     const decoded=await decode(account,fresh,undefined,publicOnly);
     if(decoded.proofs.length!==fresh.length)throw Error('ARCHIVE_PROOF');
     archive.commitBatch({account,expectedCursor:committed.cursor,cursor:committed.cursor,through:committed.through_time,availableSince:committed.available_since,proofs:decoded.proofs,facts:decoded.facts,wallets:decoded.wallets||[]});
    }
   }catch(e){onError('ARCHIVE_TAIL_'+(/^ARCHIVE_([A-Z_]+)$/.exec(e.message)?.[1]||'UNAVAILABLE'));}}
   return;
  }catch(e){
   if(pageSize>1&&/^ARCHIVE_(PAGE_LIMIT|DECODE_LIMIT|DECODE_TIMEOUT)$/.test(e.message)){pageSize=Math.max(1,Math.floor(pageSize/2));continue;}
   throw e;
  }}
 }
 async function cycle(){
  if(stopped)return;if(running){again=true;return;}running=true;again=false;const started=now();
  try{
   let network,endpoint;
   for(const e of endpoints){try{const data=await graph(e,'{ blockchain { finalizedTimestamp oldest:transactions(first:1,allow_latest_inconsistent_data:false) { edges { node { now } } } } }',fetcher);const timestamp=data.oldest?.edges?.[0]?.node?.now;if(!Number.isSafeInteger(timestamp)||!Number.isSafeInteger(data.finalizedTimestamp)||timestamp>data.finalizedTimestamp)throw Error('ARCHIVE_NETWORK');network={oldest:timestamp,until:data.finalizedTimestamp};endpoint=e;break;}catch{}}
   if(!network)throw Error('ARCHIVE_NETWORK');
   const targets=[...new Set([...contracts,...archive.wallets(),...(archive.publicAccounts?.()||[])].map(a=>{try{return canonicalAccount(a,dapp);}catch{return null;}}).filter(Boolean))].sort();if(!targets.length)return;
   for(const account of failedAccounts.keys())if(!targets.includes(account))failedAccounts.delete(account);
   for(const [account,until] of urgent)if(until<=now())urgent.delete(account);
   // Push-signalled wallets first, then a round-robin share of everyone else.
   const selected=[...urgent.keys()].filter(a=>targets.includes(a)).slice(0,batch);
   const share=Math.min(Math.max(0,batch-selected.length),targets.length);
   for(let i=0;i<share&&selected.length<batch;i++){const a=targets[(offset+i)%targets.length];if(!selected.includes(a))selected.push(a);}
   offset=(offset+share)%targets.length;
   let index=0;
   const lane=async()=>{while(!stopped&&index<selected.length){const raw=selected[index++];
    try{await syncAccount(raw,network,endpoint);failedAccounts.delete(raw);}
    catch(e){const code=/^ARCHIVE_[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_UNAVAILABLE';failedAccounts.set(raw,code);onError(code);}}};
   await Promise.all(Array.from({length:Math.min(concurrency,selected.length)},lane));
   lastError=failedAccounts.values().next().value||null;
   if(!lastError)lastSuccess=now();
  }catch(e){lastError=/^ARCHIVE_[A-Z_]+$/.test(e.message)?e.message:'ARCHIVE_UNAVAILABLE';onError(lastError);}
  finally{lastDuration=now()-started;running=false;if(again&&!stopped)setImmediate(()=>void cycle());}
 }
 // Called when a push for this wallet is recorded: check it right away and
 // keep re-checking briefly, in case the node indexes the transaction later.
 function prioritize(wallet){
  let account;try{account=canonicalAccount(wallet,dapp);}catch{return false;}
  if(!urgent.has(account)&&urgent.size>=1000)return false;
  urgent.set(account,now()+urgentMs);if(timer&&!stopped)void cycle();return true;
 }
 return {cycle,prioritize,start(){if(!timer){timer=setInterval(()=>void cycle(),intervalMs);timer.unref();void cycle();}},stop(){stopped=true;clearInterval(timer);timer=null;},status(){return{running,lastSuccess,lastError,lastDuration,urgent:urgent.size,failedAccounts:failedAccounts.size};}};
}
module.exports={createArchiveWorker,archiveDecoder,bound};
