// Full-account TVM checks. Only local copies and a deterministic fixture key.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';

export function checkOwnerReserveProtection({work,run,probe,abi,old,upgraded,base,inspect,execute}) {
  const recipient='0:'+'5'.repeat(64),max=((1n<<128n)-1n).toString(),rows=[];
  const write=(name,value)=>{const file=path.join(work,name);fs.writeFileSync(file,JSON.stringify(value));return file;};
  const business=data=>Object.fromEntries(Object.entries(data).filter(([k])=>k!=='_timestamp'));
  const funds=(account,label)=>{
    const output=path.join(work,label+'-funds.json');run(probe,['funds',account,output]);
    return JSON.parse(fs.readFileSync(output));
  };
  const fixture=(source,label,extra={})=>{
    const account=path.join(work,label+'.boc');
    run(probe,['fixture',source,abi,write(label+'-data.json',{
      ...base,__fixture_native_balance:'1000000000000',
      __fixture_other_balances:{'1':max,'2':max,'3':max,'4':'987654321'},...extra,
    }),account]);return account;
  };
  const outgoing=result=>result.messages.filter(m=>m.Type==='internal message');
  const attempt=(...args)=>{
    try{return execute(...args);}catch(error){
      // Rejection before tvm.accept is a CLI error envelope, not a completed
      // transaction. Preserve that distinction; never turn other errors into
      // expected rejections. State and token balances are checked below.
      let envelope;try{envelope=JSON.parse(error.stdout);}catch{throw error;}
      if(error.status!==1||!Number.isInteger(envelope.Error?.exit_code)
        ||!envelope.Error.message?.startsWith('Contract did not accept message'))throw error;
      return {ok:false,result:{description:{exit_code:envelope.Error.exit_code,accepted:false},messages:[]}};
    }
  };
  const transfer=(token,amount='1',flags=1)=>({dest:recipient,value:'1',cc:{[token]:amount},bounce:false,flags,payload:'te6ccgEBAQEAAgAAAA=='});
  // Demonstrate the real old ABI paths, then exercise exactly those calls in
  // the new code. The fake balances deliberately include enough participants'
  // funds: these are not insufficient-balance tests.
  // SKIP_OLD_BASELINE=1: трата резерва владельцем уже закрыта в живом коде — старый код её не воспроизводит.
  for(const token of (process.env.SKIP_OLD_BASELINE?[]:[1,2,3]))for(const method of ['sendMessage','sendBatch']){
    const label=`reserve-old-${method}-${token}`,account=fixture(old,label);
    const input=method==='sendMessage'?transfer(token):{recipients:[recipient],tokenId:String(token),amountEach:'1'};
    const trial=attempt(account,method,input,true,label);
    assert.ok(trial.ok,`Old ${method}/${token} must reproduce the reserve-spending path`);
    assert.equal(outgoing(trial.result).length,1);
    assert.equal(BigInt(funds(account,label)[token]),BigInt(max)-1n);
    rows.push({method,token,baseline:true,exit_code:trial.result.description.exit_code});
  }
  const cases=[];
  for(const token of [1,2,3]){
    for(const amount of ['1','9007199254740993',max])cases.push(['sendMessage',transfer(token,amount)]);
    for(const flags of [0,2,32,64,128,160,255])cases.push(['sendMessage',transfer(token,'1',flags)]);
    cases.push(['sendBatch',{recipients:[recipient,recipient],tokenId:String(token),amountEach:'1'}]);
  }
  cases.push(['sendMessage',{...transfer(1),cc:{'1':'1','2':'1','3':'1','4':'1'}}]);
  // Even an empty currencies map/native transfer cannot use sweep flags.
  for(const flags of [1,128,160])cases.push(['sendMessage',{...transfer(1),cc:{},flags}]);
  for(const amount of ['0','1','9007199254740993',max])cases.push(['prefundNote',{dest:recipient,shellAmount:amount}]);
  for(const value of ['0','1','18446744073709551615'])cases.push(['exchangeToken',{value}]);
  for(const [index,[method,input]] of cases.entries()){
    const label=`reserve-blocked-${index}-${method}`,account=fixture(upgraded,label);
    const before=inspect(account,label+'-before.json').data,balance=funds(account,label+'-before');
    const trial=attempt(account,method,input,true,label);
    assert.equal(trial.ok,false);assert.equal(trial.result.description.exit_code,4050);
    assert.deepEqual(outgoing(trial.result),[]);
    assert.deepEqual(business(inspect(account,label+'-after.json').data),business(before));
    const after=funds(account,label+'-after');
    for(const token of [1,2,3,4])assert.equal(after[token],balance[token],`Blocked ${method} moved currency ${token}`);
    rows.push({method,input,blocked:true,exit_code:4050});
  }
  // The existing owner check remains in front of the disabled legacy paths.
  for(const method of ['sendMessage','sendBatch','prefundNote','exchangeToken']){
    const input=cases.find(c=>c[0]===method)[1],label=`reserve-nonowner-${method}`,account=fixture(upgraded,label);
    const trial=attempt(account,method,input,false,label);
    assert.equal(trial.ok,false);assert.equal(trial.result.description.exit_code,100);
    assert.deepEqual(outgoing(trial.result),[]);rows.push({method,nonowner:true,exit_code:100});
  }
  // Retain the funded fan-out: only the incoming amount can be distributed.
  // Each trial starts with separate protected reserves already on PM5.
  for(const token of [1,2,3])for(const scenario of ['exact','missing','short','extra','stray','foreign']){
    const label=`reserve-incoming-${token}-${scenario}`,account=fixture(upgraded,label,{
      __fixture_other_balances:{'1':'1000000','2':'2000000','3':'3000000','4':'4000000'},
    });
    const before=funds(account,label+'-before');
    const incoming=scenario==='missing'?{}:{[token]:scenario==='short'?'1':scenario==='extra'?'3':'2'};
    if(scenario==='stray')incoming[token===1?2:1]='1';
    const input={recipients:[recipient,recipient],tokenId:String(token),amountEach:'1',
      __fixture_sender:scenario==='foreign'?'0:'+'6'.repeat(64):base.revenueAddress,
      __fixture_other_balances:incoming};
    const trial=attempt(account,'distributeIncomingBatch',input,false,label);
    const expected=scenario==='exact';assert.equal(trial.ok,expected,`${label}: ${JSON.stringify(trial.result.description)}`);
    const messages=outgoing(trial.result),after=funds(account,label+'-after');
    if(expected){
      assert.equal(messages.length,2);
      for(const m of messages){assert.equal(m.Header.destination,recipient);assert.deepEqual(m.Header.value.other,{[token]:'1'});}
      for(const id of [1,2,3,4])assert.equal(after[id],before[id]);
    }else{
      assert.equal(messages.length,0);
      for(const id of [1,2,3,4])assert.ok(BigInt(after[id])>=BigInt(before[id]),'Rejected fan-out spent an existing reserve');
    }
    rows.push({method:'distributeIncomingBatch',token,scenario,ok:trial.ok,exit_code:trial.result.description.exit_code});
  }
  console.log(`PASS: ${rows.length} full-account owner reserve checks (old spending, guarded calls, funded fan-out)`);
  return rows;
}
