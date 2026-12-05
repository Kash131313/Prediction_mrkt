import test from 'node:test';import assert from 'node:assert/strict';import {createRequire} from 'node:module';import {CONFIG} from '../src/config.js';
const require=createRequire(import.meta.url),{createFinancialArchive}=require('../../media-server/financial-archive'),{createArchiveWorker,bound}=require('../../media-server/financial-archive-worker');
const dapp=CONFIG.dapp,hex=(n,c='a')=>n.toString(16).padStart(64,c==='a'?'0':c);
const walletOf=i=>dapp+'::'+(i+1).toString(16).padStart(64,'0');

// Synthetic node: transactions per account; finalizedTimestamp is a mutable "now - 300".
function network(){
 const state={until:1000,oldest:10,txs:new Map(),inFlight:0,maxInFlight:0,queried:[]};
 state.add=(account,now,status='Finalized')=>{const list=state.txs.get(account)||[];const id=(account.slice(66,74)+now.toString(16)+list.length).padEnd(64,'e');list.push({cursor:bound(now)+String(list.length).padStart(4,'0'),node:{id,boc:'boc-'+id,account_addr:account,status_name:status,_now:now}});state.txs.set(account,list);return id;};
 state.fetcher=async(_url,opts)=>{const {query}=JSON.parse(opts.body);state.inFlight++;state.maxInFlight=Math.max(state.maxInFlight,state.inFlight);await new Promise(r=>setTimeout(r,2));state.inFlight--;
  let data;
  if(query.includes('finalizedTimestamp'))data={finalizedTimestamp:state.until,oldest:{edges:[{node:{now:state.oldest}}]}};
  else{const m=/account_id:"([a-f0-9]{64})",dapp_id:"([a-f0-9]{64})"\).*first:(\d+),after:"([0-9a-f]+)"/.exec(query);assert.ok(m,'unexpected query');assert.equal(query.includes('before:'),false);
   const account=m[2]+'::'+m[1];state.queried.push(account);const edges=(state.txs.get(account)||[]).filter(e=>e.cursor>m[4]).slice(0,Number(m[3])).map(e=>({cursor:e.cursor,node:{...e.node}}));
   data={account:{transactions:{edges,pageInfo:{hasNextPage:false}}}};}
  return new Response(JSON.stringify({data:{blockchain:data}}));};
 return state;
}
function setup({wallets=1,batch=24,concurrency=4}={}){
 const net=network(),errors=[],decodes=[];
 const archive=createFinancialArchive({file:':memory:',origin:'https://app.4all.website',dapp,derive:async()=>{throw Error('unused');},now:()=>1800000000000});
 archive.seedWallets(Array.from({length:wallets},(_,i)=>walletOf(i)));
 const decode=async(account,nodes)=>{decodes.push(nodes.map(n=>n.id));for(const n of nodes)assert.equal(n.status_name,'Finalized');
  return {proofs:nodes.map(n=>({id:n.id,account,created:n._now,boc:n.boc})),facts:nodes.map(n=>({id:n.id,category:'transfer',kind:'IncomingPayment',created:n._now,transaction_id:n.id,participants:[{wallet:account,role:'recipient'}],payload:{amount:'1'}})),wallets:[]};};
 const worker=createArchiveWorker({archive,dapp,contracts:[],decode,fetcher:net.fetcher,onError:e=>errors.push(e),batch,concurrency,now:()=>Date.now()});
 return {net,errors,decodes,archive,worker};
}

test('fresh Finalized transactions appear at once; the cursor still stops at finalizedTimestamp',async()=>{
 const {net,errors,archive,worker}=setup(),w=walletOf(0);
 const old=net.add(w,900),fresh=net.add(w,1200),pending=net.add(w,1201,'Proposed');
 await worker.cycle();
 assert.deepEqual(errors,[]);
 assert.equal(archive.hasProof(old),true);
 assert.equal(archive.hasProof(fresh),true,'fresh tail is visible without waiting 5 minutes');
 assert.equal(archive.hasProof(pending),false,'not yet Finalized is never stored');
 assert.ok(archive.checkpoint(w).cursor<bound(1000),'cursor never passes the finalized bound');
 // Five minutes later the main part re-reads the same transactions: no conflict, no duplicates.
 net.txs.get(w)[2].node.status_name='Finalized';net.until=1500;
 await worker.cycle();await worker.cycle();
 assert.deepEqual(errors,[]);
 assert.equal(archive.hasProof(pending),true);
 assert.equal(archive.stats().facts,3);
 assert.equal(archive.checkpoint(w).cursor,bound(1500));
 archive.close();
});

test('an idle account advances its cursor without starting the decoder',async()=>{
 const {errors,decodes,archive,worker}=setup(),w=walletOf(0);
 await worker.cycle();await worker.cycle();
 assert.deepEqual(errors,[]);assert.deepEqual(decodes,[]);
 assert.equal(archive.checkpoint(w).cursor,bound(1000));
 archive.close();
});

test('an already stored tail transaction is not decoded again',async()=>{
 const {net,decodes,archive,worker}=setup(),w=walletOf(0);
 net.add(w,1200);await worker.cycle();await worker.cycle();
 assert.equal(decodes.length,1);
 archive.close();
});

test('a push-signalled wallet jumps the queue and accounts are read in parallel',async()=>{
 const {net,errors,archive,worker}=setup({wallets:100,batch:24,concurrency:4}),late=walletOf(99);
 const id=net.add(late,1200);
 assert.equal(worker.prioritize('0:'+late.slice(66)),true);
 await worker.cycle();
 assert.deepEqual(errors,[]);
 assert.equal(net.queried[0],late,'prioritized wallet is read first');
 assert.equal(net.queried.length,24,'24 accounts per pass instead of 6');
 assert.ok(net.maxInFlight>1&&net.maxInFlight<=4,'parallel, but bounded');
 assert.equal(archive.hasProof(id),true);
 assert.equal(worker.status().urgent,1,'kept for re-checks during the urgent window');
 assert.equal(worker.prioritize('not-a-wallet'),false);
 archive.close();
});
