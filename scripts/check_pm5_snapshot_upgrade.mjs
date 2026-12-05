// Offline full-account PM5 upgrade, rollback and payout resource audit.
// No network endpoint, project signing key, or send command is used.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {checkOwnerReserveProtection} from './pm5-owner-reserve-checks.mjs';
import {checkMarketBanPolicy} from './pm5-ban-policy-checks.mjs';
import {withoutActivationMethods} from './pm5-activation-abi.mjs';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const [snapshot,candidate,reportPath,snapshotAbi]=process.argv.slice(2).map(value=>path.resolve(value));
assert.ok(snapshot&&candidate&&reportPath,'Usage: node scripts/check_pm5_snapshot_upgrade.mjs SNAPSHOT.boc CANDIDATE.tvc REPORT.json [SNAPSHOT.abi.json]');
const work=fs.mkdtempSync(path.join(os.tmpdir(),'astra-pm5-snapshot-'));
const cli=process.env.ASTRA_TVM_CLI||path.join(os.homedir(),'.local/bin/tvm-cli-3');
const probe=process.env.ASTRA_PM5_SNAPSHOT||path.join(process.env.CARGO_TARGET_DIR||path.join(root,'media-server/chain-push-watcher/target'),'debug/pm5_snapshot');
const abi=snapshotAbi||path.join(root,'contracts/PredictionMarketV5.abi.json');
const candidateAbi=candidate.replace(/\.tvc$/,'.abi.json');
const run=(command,args)=>execFileSync(command,args,{encoding:'utf8',timeout:60000,maxBuffer:16*1024*1024,cwd:work});
const write=(name,value)=>{const file=path.join(work,name);fs.writeFileSync(file,JSON.stringify(value));return file;};
const inspect=(account,name)=>{
  const out=path.join(work,name),hash=run(probe,['inspect',account,abi,out]).trim().split('=')[1];
  assert.match(hash,/^[0-9a-f]{64}$/);return {data:JSON.parse(fs.readFileSync(out)),hash};
};
let executionCount=0;
const execute=(account,method,input,external,label)=>{
  executionCount++;
  const params=write(label+'-input.json',input),message=path.join(work,label+'-message.boc'),trace=path.join(work,label+'-trace.log');
  run(probe,['message',account,abi,method,params,message,external?'external':'internal']);
  const result=JSON.parse(run(cli,['--url','http://127.0.0.1:9','--json','debug','message',message,
    '--boc','--addr',account,'--update','--decode_abi',candidateAbi,'-o',trace]));
  write(label+'-result.json',result);
  return {result,ok:result.description?.exit_code===0&&/success=true, err_code=0/.test(fs.readFileSync(trace,'utf8'))};
};
const business=data=>Object.fromEntries(Object.entries(data).filter(([k])=>!['_timestamp','codeVersion'].includes(k)));
const original=inspect(snapshot,'before-data.json'),base=original.data,baseListings=Number(base.activeListingCount);
const syntheticKey=path.join(work,'synthetic-key.json');run(probe,['key',syntheticKey]);
const owner=JSON.parse(fs.readFileSync(syntheticKey)).public;
const signedBase={...base,_pubkey:'0x'+owner};
const old=path.join(work,'old.boc'),upgraded=path.join(work,'new.boc');
run(probe,['fixture',snapshot,abi,write('synthetic-owner.json',signedBase),old]);fs.copyFileSync(old,upgraded);
const newParams=path.join(work,'new-code.json');
const targetHash=run(probe,['code',candidate,newParams]).trim().split('=')[1];
assert.notEqual(original.hash,targetHash,'Candidate must contain different code');
const upgrade=execute(upgraded,'upgradeCode',JSON.parse(fs.readFileSync(newParams)),true,'upgrade');
assert.ok(upgrade.ok,'Upgrade compute and action phases must succeed');
const after=inspect(upgraded,'after-upgrade.json');assert.equal(after.hash,targetHash);
assert.deepEqual(business(after.data),business(signedBase));assert.equal(BigInt(after.data.codeVersion),BigInt(base.codeVersion)+1n);
const oldTvc=path.join(work,'old.tvc');run(cli,['--json','decode','account','boc',snapshot,'--dumptvc',oldTvc]);
const oldParams=path.join(work,'old-code.json');
assert.equal(run(probe,['code',oldTvc,oldParams]).trim().split('=')[1],original.hash);
const rollback=path.join(work,'rollback.boc');fs.copyFileSync(upgraded,rollback);
const rolled=execute(rollback,'upgradeCode',JSON.parse(fs.readFileSync(oldParams)),true,'rollback');
assert.ok(rolled.ok,'Rollback compute and action phases must succeed');
const rolledData=inspect(rollback,'after-rollback.json');assert.equal(rolledData.hash,original.hash);
assert.deepEqual(business(rolledData.data),business(signedBase));assert.equal(BigInt(rolledData.data.codeVersion),BigInt(base.codeVersion)+2n);
// Old ABI sections must remain byte-for-byte equivalent after JSON decoding.
const deployedAbi=JSON.parse(fs.readFileSync(abi)),newAbi=JSON.parse(fs.readFileSync(candidateAbi));
const compatibleAbi=deployedAbi.events.some(e=>e.name==='MarketPaymentsV1')
  ?newAbi:{...newAbi,events:newAbi.events.filter(e=>e.name!=='MarketPaymentsV1')};
// The local history reader extends only the read API. Keep every deployed
// function and all storage/signal definitions exact before allowing this addition.
const historyRead=newAbi.functions.find(f=>f.name==='getUserPositionsPage');
const deployedHistoryRead=deployedAbi.functions.find(f=>f.name==='getUserPositionsPage');
if(deployedHistoryRead) assert.deepEqual(historyRead,deployedHistoryRead);
if(historyRead) assert.deepEqual(historyRead,{
  name:'getUserPositionsPage',inputs:[{name:'user',type:'address'},{name:'offset',type:'uint64'},{name:'limit',type:'uint8'}],
  outputs:[{components:[{name:'betId',type:'uint64'},{name:'eventId',type:'uint64'},{name:'owner',type:'address'},
    {name:'outcome',type:'uint8'},{name:'amount',type:'uint128'}],name:'value0',type:'tuple[]'}],
});
const banRead=newAbi.functions.find(f=>f.name==='getMarketBanPolicyVersion');
assert.deepEqual(banRead,{name:'getMarketBanPolicyVersion',inputs:[],outputs:[{name:'policyVersion',type:'uint8'}]});
assert.deepEqual(withoutActivationMethods({...compatibleAbi,functions:compatibleAbi.functions.filter(f=>!['getUserPositionsPage','getMarketBanPolicyVersion'].includes(f.name))}),
  withoutActivationMethods({...deployedAbi,functions:deployedAbi.functions.filter(f=>!['getUserPositionsPage','getMarketBanPolicyVersion'].includes(f.name))}));
const banPolicyGuards=checkMarketBanPolicy({work,run,probe,abi,old,upgraded,base:signedBase,inspect,execute});
const ownerReserveGuards=checkOwnerReserveProtection({work,run,probe,abi,old,upgraded,base:signedBase,inspect,execute});
const guards=[];
for(const [key,value,expected] of [[59,'0',false],[59,'9',false],[59,'10',false],[59,'240',false],[59,'8',true],[61,'240',true]]) {
  const account=path.join(work,`config-${key}-${value}.boc`);fs.copyFileSync(upgraded,account);
  const trial=execute(account,'setConfig',{key:String(key),value},true,`config-${key}-${value}`);
  assert.equal(trial.ok,expected);
  const stored=inspect(account,`config-${key}-${value}-after.json`).data;
  if(expected) assert.equal(BigInt(stored.config[key]),BigInt(value));
  else {assert.equal(trial.result.description.exit_code,4026);assert.deepEqual(business(stored),business(after.data));}
  guards.push({key,value,ok:trial.ok,exit_code:trial.result.description.exit_code});
}
const cases=[];
for(const token of [1,2,3]) for(const mode of ['auto','refund','listed_finalization','published_finalization']) cases.push({n:10,token,mode});
for(const n of [1,20,30,40,240]) cases.push({n,token:3,mode:'auto'});
for(const config of ['0',((1n<<256n)-1n).toString()]) cases.push({n:20,token:3,mode:'auto',config,newOnly:true});
for(const mode of ['listed_finalization','published_finalization']) {
  cases.push({n:240,token:3,mode,newOnly:true});
  cases.push({n:1000,token:3,mode,newOnly:true,firstOnly:true});
}
const rows=[];
function fixture({n,token,mode,config}) {
  const d=structuredClone(base),id='9001',publicOwner='0:'+'4'.repeat(64);
  const eTemplate=Object.values(d.events).find(e=>!e.isPrivate),pTemplate=Object.values(d.betPositions)[0];
  const cfg=structuredClone(d.eventConfigs[eTemplate.id]);
  const listed=mode.endsWith('finalization'),published=mode==='published_finalization';
  const publicPool=(published?n-2:n)*100,privatePool=published?200:0;
  const e={...eTemplate,id,status:listed?'3':mode==='refund'?'6':'5',winner:'1',pendingWinner:'1',
    coolingEnd:'1',deadline:'1',payWinnersEnabled:!listed,isPrivate:published,isPublished:published,
    feesSettled:!listed,creatorFeePercent:published?'1':'3',refundMode:mode==='refund'?'2':'0',refundPublicPool:false,
    publicPool:String(publicPool),privatePool:String(privatePool),totalPool:String(publicPool+privatePool),totalPaid:'0',
    betCount:String(n),participantCount:published?'3':'1',creatorDeposit:'101',creatorPublicationDeposit:published?'3':'0',
    opponentPublicationDeposit:published?'7':'0',platformRevenuePaid:'0',creatorRevenuePaid:'0',depositsReturned:'0',
    depositsConfiscated:'0',opponent:published?'0:'+'2'.repeat(64):eTemplate.opponent};
  d.events[id]=e;d.eventConfigs[id]={...cfg,platformPercent:'2'};d.eventToken[id]=String(token);
  d.eventBetIds[id]=[];d.eventUserBetIds[id]={};d.ownedPositionCount[id]={};
  d.publicOutcomePools[id]={'1':String(publicPool)};d.privateOutcomePools[id]=published?{'1':'100','2':'100'}:{};
  d.autoSettlementStates[id]={completed:false,nextBetIndex:'0',paidPositions:'0',totalAutoPaid:'0',updatedAt:'0'};
  d.__fixture_native_balance='100000000000';
  d.config['59']=config||String(n);d.__fixture_other_balances={'1':'1000000000','2':'1000000000','3':'1000000000'};
  // В живом снимке могут быть настоящие активные лоты (20.11.2026 — три): лоты события 9001
  // встают в индекс после них, настоящие не трогаются.
  if(listed) d.activeListingCount=String(baseListings+n);
  for(let i=0;i<n;i++) {
    const betId=String(9001+i),privatePosition=published&&i<2;
    const actor=privatePosition?(i===0?e.creator:e.opponent):publicOwner;
    d.betPositions[betId]={...pTemplate,betId,eventId:id,owner:actor,amount:'100',claimed:false,listed,askPrice:listed?'100':'0',
      outcome:privatePosition&&i===1?'2':'1',poolKind:privatePosition?'1':'2'};
    d.eventBetIds[id].push(betId);(d.eventUserBetIds[id][actor]??=[]).push(betId);
    d.ownedPositionCount[id][actor]=String(d.eventUserBetIds[id][actor].length);
    if(listed) {
      d.listingExists[betId]=true;d.listings[betId]={betId,eventId:id,seller:actor,price:'100',active:true,createdAt:'1'};
      d.activeListingIndex[betId]=String(baseListings+i);d.activeListingByIndex[String(baseListings+i)]=betId;
    }
  }
  return d;
}
function payments(messages) {
  return messages.filter(m=>m.Type==='internal message'&&Object.keys(m.Header.value.other).length)
    .map(m=>JSON.stringify([m.Header.destination,m.Header.value.other])).sort();
}
function verify(data,stored,result,c,count,version) {
  assert.equal(stored.autoSettlementStates['9001'].completed,count===c.n);
  assert.equal(stored.autoSettlementStates['9001'].nextBetIndex,String(count));
  const amount=c.mode==='published_finalization'?196+(count-2)*97:count*(c.mode==='refund'?100:95);
  assert.equal(stored.events['9001'].totalPaid,String(amount));
  for(const [index,betId] of data.eventBetIds['9001'].entries()) assert.equal(stored.betPositions[betId].claimed,index<count);
  if(c.mode.endsWith('finalization')) assert.equal(stored.activeListingCount,String(baseListings+c.n-count));
  // Every original business collection must be unchanged, including unrelated open events and listings.
  for(const field of ['events','eventConfigs','eventToken','betPositions','eventBetIds','eventUserBetIds','ownedPositionCount',
    'publicOutcomePools','privateOutcomePools','autoSettlementStates','listings','listingExists','activeListingIndex','activeListingByIndex']) {
    for(const [key,value] of Object.entries(base[field])) assert.deepEqual(stored[field][key],value,`Original ${field}[${key}] changed`);
  }
  if(version==='new') {
    const records=result.messages.flatMap(m=>m.BodyCall?.MarketPaymentsV1?.payments||[]);
    const declared=records.map(p=>JSON.stringify([p.recipient,{[c.token]:p.amount}])).sort();
    assert.deepEqual(declared,payments(result.messages));
  }
}
for(const c of cases) {
  const results=[];
  for(const [version,source] of (c.newOnly?[['new',upgraded]]:[['old',old],['new',upgraded]])) {
    const label=`${c.mode}-${c.n}-${c.token}-${c.config||'normal'}-${version}`,data=fixture(c),account=path.join(work,label+'.boc');
    run(probe,['fixture',source,abi,write(label+'-data.json',data),account]);
    const trial=execute(account,c.mode.endsWith('finalization')?'finalizeEvent':'continueAutoSettlement',{eventId:'9001'},false,label);
    let stored=inspect(account,label+'-after.json').data;
    // Earlier baselines settled the whole queue; deployed v7 already uses
    // batches. Check its actual cursor against every claimed position/payout
    // rather than assuming the old revision finishes in one call.
    let count=version==='new'?Math.min(c.n,8):Number(stored.autoSettlementStates['9001'].nextBetIndex);
    let calls=1,maxGas=trial.result.description.gas_usage;
    const allPayments=payments(trial.result.messages||[]);
    if(trial.ok) {
      assert.ok(Number.isSafeInteger(count)&&count>0&&count<=c.n,'Successful settlement must advance a bounded cursor');
      verify(data,stored,trial.result,c,count,version);
      while(count<c.n&&!c.firstOnly) {
        const next=execute(account,'continueAutoSettlement',{eventId:'9001'},false,label+`-step-${calls+1}`);
        assert.ok(next.ok,'Every continuation must succeed');calls++;
        stored=inspect(account,label+`-after-${calls}.json`).data;
        const advanced=version==='new'?Math.min(count+8,c.n):Number(stored.autoSettlementStates['9001'].nextBetIndex);
        assert.ok(Number.isSafeInteger(advanced)&&advanced>count&&advanced<=c.n,'Continuation must advance without skipping the queue');
        count=advanced;verify(data,stored,next.result,c,count,version);
        maxGas=Math.max(maxGas,next.result.description.gas_usage);allPayments.push(...payments(next.result.messages));
      }
      if(!c.firstOnly) {
        const repeat=execute(account,'continueAutoSettlement',{eventId:'9001'},false,label+'-repeat');
        assert.ok(repeat.ok);assert.deepEqual(payments(repeat.result.messages),[],'Completed queue must never pay twice');
        assert.deepEqual(inspect(account,label+'-repeated.json').data,stored,'Repeated continuation must not change storage');
      }
    } else {
      assert.equal(stored.events['9001'].totalPaid,'0');
      for(const betId of data.eventBetIds['9001']) assert.equal(stored.betPositions[betId].claimed,false);
    }
    assert.ok(version!=='new'||trial.ok,'Candidate batch must execute for every tested queue');
    results.push({version,ok:trial.ok,exit_code:trial.result.description?.exit_code,gas:trial.result.description?.gas_usage,
      max_step_gas:maxGas,continuation_calls:calls,estimated_fee_nano:trial.result.description?.total_fees,
      message_count:trial.result.messages?.length||0,total_transfer_count:allPayments.length,payments:allPayments.sort()});
  }
  if(results.length===2&&results.every(r=>r.ok)) assert.deepEqual(results[0].payments,results[1].payments,'Whole-queue money must match old code');
  assert.ok(c.n>10||results.every(r=>r.ok),'Default batch must execute successfully in both versions');
  rows.push({...c,results:results.map(({payments,...r})=>r)});
  console.log(`PASS: ${c.mode}/${c.n}/${c.token}${c.config?' legacy config':''}: ${results.map(r=>`${r.version} ${r.gas} gas, ${r.continuation_calls} steps, success ${r.ok}`).join('; ')}`);
}
// A manual claim may synchronize the event and pay another automatic batch first.
const manual=[];
for(const token of [1,2,3]) for(const state of ['cooling','resolved','cancelled','creator_timeout']) for(const method of ['claimPosition','claimWinnings']) {
  const n=method==='claimPosition'?9:16,c={n,token,mode:'listed_finalization'};
  const data=fixture(c),other='0:'+'6'.repeat(64),actor='0:'+'4'.repeat(64);
  data.config['59']='8';
  const payout=state==='cancelled'?100:state==='creator_timeout'?100+Math.floor(101/n):95;
  if(state==='resolved') {data.events['9001'].status='5';data.events['9001'].payWinnersEnabled=true;data.events['9001'].feesSettled=true;}
  if(state==='cancelled') {data.events['9001'].status='6';data.events['9001'].refundMode='2';}
  if(state==='creator_timeout') {data.events['9001'].status='1';data.events['9001'].resolveBy='1';}
  data.eventUserBetIds['9001']={[other]:[],[actor]:[]};
  data.ownedPositionCount['9001']={[other]:'8',[actor]:String(n-8)};
  for(const [i,id] of data.eventBetIds['9001'].entries()) {
    const owner=i<8?other:actor;
    data.betPositions[id].owner=owner;data.listings[id].seller=owner;
    data.eventUserBetIds['9001'][owner].push(id);
  }
  const label=`manual-${method}-${state}-${token}`,account=path.join(work,label+'.boc');
  run(probe,['fixture',upgraded,abi,write(label+'-data.json',data),account]);
  const trial=execute(account,method,method==='claimPosition'?{betId:'9009'}:{eventId:'9001'},false,label);
  const stored=inspect(account,label+'-after.json').data;
  manual.push({method,state,token,ok:trial.ok,...trial.result.description});
  assert.ok(trial.ok,`${method} with synchronization must succeed`);
  assert.equal(stored.events['9001'].totalPaid,String(8*payout));
  assert.equal(stored.activeListingCount,String(baseListings+n-8));
  for(const [index,id] of data.eventBetIds['9001'].entries()) {
    assert.equal(stored.betPositions[id].claimed,method==='claimPosition'?index<7||index===8:index>=8);
  }
  const records=trial.result.messages.flatMap(m=>m.BodyCall?.MarketPaymentsV1?.payments||[]);
  assert.deepEqual(records.map(p=>JSON.stringify([p.recipient,{[token]:p.amount}])).sort(),payments(trial.result.messages));
  const all=payments(trial.result.messages);
  let completed=false;
  for(let step=1;!completed&&step<=3;step++) {
    const next=execute(account,'continueAutoSettlement',{eventId:'9001'},false,label+'-finish-'+step);
    assert.ok(next.ok);all.push(...payments(next.result.messages));
    completed=inspect(account,label+'-finished-'+step+'.json').data.autoSettlementStates['9001'].completed;
  }
  assert.ok(completed);
  const final=inspect(account,label+'-final.json').data;
  assert.equal(final.events['9001'].totalPaid,String(n*payout));assert.equal(final.activeListingCount,String(baseListings));
  assert.equal(all.filter(p=>[actor,other].includes(JSON.parse(p)[0])).length,n,'Manual and automatic batches pay each position exactly once');
  for(const id of data.eventBetIds['9001']) assert.equal(final.betPositions[id].claimed,true);
  const repeat=execute(account,'continueAutoSettlement',{eventId:'9001'},false,label+'-repeat');
  assert.ok(repeat.ok);assert.deepEqual(payments(repeat.result.messages),[]);
  console.log(`PASS: ${method}/${state}/${token} with listed-event synchronization, ${trial.result.description.gas_usage} gas`);
}
const report={schema:2,checked_at:new Date().toISOString(),network_transactions:0,local_execution_count:executionCount,
  simulation:'Full-account TVM CLI execution, including rejection before acceptance, with default offline configuration, gas limit 1000000; payout fixtures are funded with synthetic native/token balances; DappConfig auto-refill and recipient execution are not simulated; fees are estimates, not mainnet prices',
  owner:'Deterministic synthetic signing key replaces only the local copy public key',
  snapshot:{code_version:base.codeVersion,code_hash:original.hash,event_count:Object.keys(base.events).length,position_count:Object.keys(base.betPositions).length,
    configured_auto_batch:BigInt(base.config['59']).toString(),abi_fields:Object.keys(base).length},
  candidate_code_hash:targetHash,upgrade:{version:after.data.codeVersion,...upgrade.result.description},
  rollback:{version:rolledData.data.codeVersion,code_hash:rolledData.hash,...rolled.result.description},guards,ownerReserveGuards,banPolicyGuards,manual,rows};
fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');
console.log(`PASS: upgrade, rollback, preserved business fields, ${banPolicyGuards.length} ban policy guards, ${ownerReserveGuards.length} owner reserve guards, ${guards.length} config guards, ${rows.reduce((n,c)=>n+c.results.length,0)} resource scenarios, ${manual.length} manual claims, ${executionCount} local executions. Artifacts: ${work}`);
