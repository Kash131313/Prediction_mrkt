// Full local ExchangeVault5 compute/action phases. No endpoints or project keys.
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';import assert from 'node:assert/strict';import {execFileSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const root=path.dirname(path.dirname(fileURLToPath(import.meta.url))),work=fs.mkdtempSync(path.join(os.tmpdir(),'astra-exchange-tvm-'));
const cli=process.env.ASTRA_TVM_CLI||path.join(os.homedir(),'.local/bin/tvm-cli-3'),probe=process.env.ASTRA_PM5_SNAPSHOT||path.join(root,'media-server/chain-push-watcher/target/debug/pm5_snapshot');
const candidate=process.argv[2]?path.resolve(process.argv[2]):path.join(work,'ExchangeVault5.tvc'),abi=candidate.replace(/\.tvc$/,'.abi.json');
const output=process.env.ASTRA_EXCHANGE_REPORT_DIR||'/tmp/astra-exchange-contract';fs.mkdirSync(output,{recursive:true});
const run=(command,args)=>execFileSync(command,args,{cwd:work,encoding:'utf8',timeout:120000,maxBuffer:16*1024*1024});
const write=(name,value)=>{const p=path.join(work,name);fs.writeFileSync(p,JSON.stringify(value));return p;};
if(!process.argv[2])run(path.join(root,'tools/sold'),['--tvm-version','gosh','--output-dir',work,path.join(root,'contracts/ExchangeVault5.sol')]);
const vault='0:8f9085e19acfa005925237dc8daa93fd786e7efb9e3588ded7869d76a8dacc94',wallet='0:'+'a'.repeat(64),keyFile=path.join(work,'key.json');run(probe,['key',keyFile]);const publicKey=JSON.parse(fs.readFileSync(keyFile)).public;
const inspect=(account,label)=>{const p=path.join(work,label);run(probe,['inspect',account,abi,p]);return JSON.parse(fs.readFileSync(p));};
let cases=0;const rows=[];
for(const from of [1,2,3])for(const to of [1,2,3])if(from!==to)for(const kind of ['success','rate_changed','paused','disabled','liquidity','minimum','maximum','incoming','unexpected']){
 const label=`${from}-${to}-${kind}`,num=10n**BigInt(to===3?6:9),den=10n**BigInt(from===3?6:9),pool=10000000000000n;
 const fields={_pubkey:'0x'+publicKey,_ownerPubkey:'0x'+publicKey,_timestamp:'0',_constructorFlag:true,predictionMarket:'0:'+'2'.repeat(64),revenueAddress:'0:'+'3'.repeat(64),paused:kind==='paused',totalExchanges:'0',vmshellRefillThreshold:'1',vmshellRefillAmount:'1',codeVersion:'2',pairConfigs:{[from*100+to]:{enabled:kind!=='disabled',rateNum:kind==='rate_changed'?(num/2n).toString():num.toString(),rateDen:den.toString(),minAmount:kind==='minimum'?(den+1n).toString():'1',maxAmount:kind==='maximum'?(den-1n).toString():'0'}},poolBalances:{1:pool.toString(),2:pool.toString(),3:pool.toString()},volumeInByToken:{},volumeOutByToken:{},__fixture_other_balances:{1:pool.toString(),2:pool.toString(),3:pool.toString()}};
 if(kind==='liquidity')fields.__fixture_other_balances[to]=(num-1n).toString();
 const account=path.join(work,label+'.boc');run(probe,['new-fixture',candidate,abi,write(label+'-fields.json',fields),vault,account]);const before=inspect(account,label+'-before.json');
 const funds={[from]:kind==='incoming'?(den-1n).toString():den.toString()};if(kind==='unexpected')funds[from===3?1:3]='1';
 const input={fromToken:String(from),toToken:String(to),amountIn:den.toString(),minAmountOut:num.toString(),recipient:wallet,__fixture_sender:wallet,__fixture_other_balances:funds,__fixture_bounce:true,__fixture_native_value:process.env.ASTRA_EXCHANGE_FORWARD_NANO||'30000000'};
 const message=path.join(work,label+'-message.boc'),trace=path.join(work,label+'-trace.log');run(probe,['message',account,abi,'exchange',write(label+'-input.json',input),message,'internal']);
 const result=JSON.parse(run(cli,['--url','http://127.0.0.1:9','--json','debug','message',message,'--boc','--addr',account,'--update','--decode_abi',abi,'-o',trace]));
 const after=inspect(account,label+'-after.json'),success=kind==='success';const expected=({rate_changed:129,paused:118,disabled:123,liquidity:150,minimum:125,maximum:126,incoming:127,unexpected:149})[kind]||0;
 assert.equal(result.description?.exit_code,expected,label);const business=s=>Object.fromEntries(Object.entries(s).filter(([k])=>k!=='_timestamp'));
 if(success){assert.match(fs.readFileSync(trace,'utf8'),/success=true, err_code=0/,label);assert.equal(after.totalExchanges,'1');assert.equal(after.poolBalances[from],(pool+den).toString());assert.equal(after.poolBalances[to],(pool-num).toString());assert.equal(after.volumeInByToken[from],den.toString());assert.equal(after.volumeOutByToken[to],num.toString());
  const payments=result.messages.filter(m=>m.Type==='internal message'&&Object.keys(m.Header.value.other||{}).length);assert.equal(payments.length,1);assert.equal(payments[0].Header.destination,wallet);assert.deepEqual(payments[0].Header.value.other,{[to]:num.toString()});assert.equal(payments[0].Header.bounce,'false');
  const event=result.messages.find(m=>m.BodyCall?.ExchangePerformed)?.BodyCall.ExchangePerformed;assert.deepEqual(event,{user:wallet,recipient:wallet,fromToken:String(from),toToken:String(to),amountIn:den.toString(),amountOut:num.toString()});
 }else{assert.deepEqual(business(after),business(before),label);const returns=result.messages.filter(m=>m.Type==='internal message'&&m.Header.bounced==='true');assert.equal(returns.length,1,label+' bounced refund');assert.deepEqual(returns[0].Header.value.other,funds,label+' preserves incoming currencies');}
 rows.push({from,to,kind,exit_code:expected});cases++;
}
fs.writeFileSync(path.join(output,'exchange-contract.json'),JSON.stringify({cases,network:'none',work,rows},null,2));console.log(`ExchangeVault5 full Account: ${cases} offline cases passed; artifacts ${work}`);
